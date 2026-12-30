import { FFmpeg, FFFSType } from '@ffmpeg/ffmpeg'
import {
  VIRTUAL_BASS_DELAY_MS,
  VIRTUAL_BASS_HARMONIC_HP_HZ,
  VIRTUAL_BASS_HARMONIC_LP_HZ,
} from './constants'
import { downloadEngineFiles } from './engine-download'
import { getFileExtension } from './validation'
import {
  mapDbToLinearGain,
  deriveBassEqCenterHz,
  deriveBassEqQ,
  mapVirtualBassDbToMixGain,
  VIRTUAL_BASS_FILTER_Q,
} from './virtual-bass'
import { parseProbeLogs } from './ffmpeg-parser'
import type { AudioAnalysis, ProbeResult, ProbeStream } from '../types'

// Compilation only: the download has its own stall detection, so slow networks
// are not cut off while data keeps arriving.
const ENGINE_START_TIMEOUT_MS = 30_000
// Decoded size of the default core. The CDN compresses it, so Content-Length
// cannot be compared with the bytes read from the response.
const ENGINE_WASM_BYTES = 32_232_419
const MAX_AUDIO_RENDER_PASSES = 4
const BROWSER_METADATA_TIMEOUT_MS = 5_000
const DEFAULT_FFMPEG_CORE_BASE_URL =
  'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm'
const FFMPEG_CORE_BASE_URL = normalizeBaseUrl(
  import.meta.env.VITE_FFMPEG_CORE_BASE_URL || DEFAULT_FFMPEG_CORE_BASE_URL,
)

type ProgressHandler = (progress: number) => void
type GeneratedBlob = {
  blob: Blob
  name: string
}
type BrowserMetadata = {
  durationSeconds: number | null
  width: number | null
  height: number | null
}
type ExportOptions = {
  gainDb: number
  bassEqDb: number
  bassEqLowHz: number
  bassEqHighHz: number
  virtualBassDb: number
  virtualBassCutoffHz: number
  targetTruePeakDbtp: number
  virtualBassDrive: number
}

class BrowserMediaEngine {
  private ffmpeg = new FFmpeg()
  private loadingPromise: Promise<void> | null = null
  private loadProgressListeners = new Set<ProgressHandler>()
  private filesNeedingMemoryInput = new WeakSet<File>()

  isLoaded() {
    return this.ffmpeg.loaded
  }

  async load(onProgress?: ProgressHandler) {
    if (this.ffmpeg.loaded) {
      return
    }

    if (onProgress) {
      this.loadProgressListeners.add(onProgress)
    }

    if (!this.loadingPromise) {
      this.loadingPromise = this.loadCore()
    }

    try {
      await this.loadingPromise
    } finally {
      if (onProgress) {
        this.loadProgressListeners.delete(onProgress)
      }
    }
  }

  private async loadCore() {
    const objectUrls: string[] = []

    try {
      const [coreFile, wasmFile] = await downloadEngineFiles([
        {
          url: `${FFMPEG_CORE_BASE_URL}/ffmpeg-core.js`,
          mimeType: 'text/javascript',
        },
        {
          url: `${FFMPEG_CORE_BASE_URL}/ffmpeg-core.wasm`,
          mimeType: 'application/wasm',
          onReceivedBytes: (receivedBytes) => {
            const progress = Math.min(receivedBytes / ENGINE_WASM_BYTES, 1)
            this.loadProgressListeners.forEach((listener) => listener(progress))
          },
        },
      ])
      const coreURL = URL.createObjectURL(coreFile)
      const wasmURL = URL.createObjectURL(wasmFile)
      objectUrls.push(coreURL, wasmURL)

      await this.startCore(coreURL, wasmURL)
      await this.ensureDir('/work')
    } catch (error) {
      this.ffmpeg.terminate()

      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new Error(
          'The local engine took too long to start. Check your connection and try again.',
        )
      }

      if (typeof error === 'string') {
        throw new Error(`Could not start the local engine: ${error}`)
      }

      if (error instanceof Error) {
        throw new Error(`Could not start the local engine: ${error.message}`)
      }

      throw new Error('Could not start the local engine.')
    } finally {
      objectUrls.forEach((url) => URL.revokeObjectURL(url))
      this.loadingPromise = null
    }
  }

  private async startCore(coreURL: string, wasmURL: string) {
    const controller = new AbortController()
    const timeoutId = window.setTimeout(
      () => controller.abort(),
      ENGINE_START_TIMEOUT_MS,
    )

    try {
      await this.ffmpeg.load({ coreURL, wasmURL }, { signal: controller.signal })
    } finally {
      window.clearTimeout(timeoutId)
    }
  }

  async probe(file: File) {
    await this.load()

    const browserMetadata = await readBrowserMetadata(file)

    const probe = await this.probeInput(file)
    return mergeBrowserMetadata(probe, browserMetadata, file)
  }

  // Probing is cheap, so it also decides how the file is read from then on. If
  // the mounted file is unreadable, later steps use an in-memory copy directly
  // instead of repeating a whole analysis or export.
  private async probeInput(file: File) {
    const task = (inputPath: string) => this.probeMountedInput(inputPath)

    try {
      return await this.withMountedInput(file, task)
    } catch (error) {
      if (this.filesNeedingMemoryInput.has(file)) {
        throw error
      }

      this.filesNeedingMemoryInput.add(file)
      return this.withMountedInput(file, task)
    }
  }

  async analyze(file: File) {
    await this.load()

    return this.withMountedInput(file, async (inputPath) => {
      return this.analyzeMountedInput(inputPath)
    })
  }

  // Turns any supported audio, or the audio of another video, into a WAV that
  // lasts exactly as long as the open video. Shorter audio ends in silence.
  async prepareReplacementAudio(file: File, durationSeconds: number) {
    await this.load()

    const probe = await this.probeInput(file)

    if (!probe.streams.some((stream) => stream.codec_type === 'audio')) {
      throw new Error('The selected file has no audio.')
    }

    return this.withMountedInput(file, async (inputPath) => {
      const outputPath = `/work/replacement-${crypto.randomUUID()}.wav`

      try {
        const exitCode = await this.ffmpeg.exec([
          '-i',
          inputPath,
          '-map',
          '0:a:0',
          '-af',
          // first_pts keeps the silence of tracks that start late. Without it the
          // audio would play early and the file would end up too short.
          `aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo,apad,atrim=end=${durationSeconds}`,
          '-c:a',
          'pcm_s16le',
          outputPath,
        ])

        if (exitCode !== 0) {
          throw new Error('Could not read the audio of the selected file.')
        }

        const bytes = await this.ffmpeg.readFile(outputPath)

        if (!(bytes instanceof Uint8Array)) {
          throw new Error('Could not read the audio of the selected file.')
        }

        return new File([bytes as Uint8Array<ArrayBuffer>], 'replacement.wav', {
          type: 'audio/wav',
        })
      } finally {
        await this.safeDeleteFile(outputPath)
      }
    })
  }

  async exportAdjustedFile(
    file: File,
    options: ExportOptions,
  ): Promise<GeneratedBlob> {
    await this.load()

    return this.withMountedInput(file, async (inputPath) => {
      const inputProbe = await this.probeMountedInput(inputPath)
      const videoStream = inputProbe.streams.find(
        (stream) => stream.codec_type === 'video',
      )
      const audioStream = inputProbe.streams.find(
        (stream) => stream.codec_type === 'audio',
      )
      const isDolbyVision = videoStream?.is_dolby_vision ?? false
      // FFmpeg only writes the Dolby Vision signalling into MP4 files. The video
      // itself is copied untouched into either container.
      const extension = isDolbyVision
        ? 'mp4'
        : getFileExtension(file.name) || 'mp4'
      const fileStem = file.name.replace(/\.[^.]+$/, '')
      const outputName = `${fileStem}-audio-lift.${extension}`
      const outputPath = `/work/output-${crypto.randomUUID()}.${extension}`
      const audioPath = `/work/audio-${crypto.randomUUID()}.m4a`

      try {
        await this.renderAudioWithinCeiling(
          inputPath,
          audioPath,
          audioStream,
          options,
        )

        const exitCode = await this.ffmpeg.exec(
          buildMuxArgs({
            inputPath,
            audioPath,
            outputPath,
            isDolbyVision,
            shouldForceHvc1:
              videoStream?.codec_name === 'hevc' ||
              videoStream?.codec_tag_string === 'hev1' ||
              videoStream?.codec_tag_string === 'hvc1',
          }),
        )

        if (exitCode !== 0) {
          throw new Error(
            'Cannot export with the original video codec in this version. Try another compatible file.',
          )
        }

        const bytes = await this.ffmpeg.readFile(outputPath)
        await this.safeDeleteFile(outputPath)

        if (!(bytes instanceof Uint8Array)) {
          throw new Error('The exported output could not be read correctly.')
        }

        // The worker transfers this buffer, so it is never shared memory.
        return {
          blob: new Blob([bytes as Uint8Array<ArrayBuffer>], {
            type: extension === 'mov' ? 'video/quicktime' : 'video/mp4',
          }),
          name: outputName,
        }
      } finally {
        await this.safeDeleteFile(audioPath)
        await this.safeDeleteFile(outputPath)
      }
    })
  }

  // AAC encoding can raise peaks above the limiter ceiling. Measure the encoded
  // audio and, if it is over the target, render it again with a lower ceiling.
  private async renderAudioWithinCeiling(
    inputPath: string,
    audioPath: string,
    audioStream: ProbeStream | undefined,
    options: ExportOptions,
  ) {
    let limiterCeilingDb = options.targetTruePeakDbtp

    for (let pass = 1; pass <= MAX_AUDIO_RENDER_PASSES; pass += 1) {
      const exitCode = await this.ffmpeg.exec(
        buildAudioArgs({
          ...options,
          inputPath,
          audioPath,
          limiterCeilingDb,
          audioBitrateArgs: getAudioBitrateArgs(audioStream),
          audioSampleRate: getAudioSampleRate(audioStream),
          audioChannels: audioStream?.channels ?? 2,
        }),
      )

      if (exitCode !== 0) {
        throw new Error('Could not process the audio with the current settings.')
      }

      if (pass === MAX_AUDIO_RENDER_PASSES) {
        return
      }

      const overshootDb =
        (await this.measureTruePeak(audioPath)) - options.targetTruePeakDbtp

      // The meter reports one decimal, so anything below half a step is on target.
      if (!(overshootDb > 0.05)) {
        return
      }

      limiterCeilingDb -= overshootDb + 0.1
    }
  }

  private async measureTruePeak(inputPath: string) {
    let truePeakDb = Number.NaN
    const handleLog = ({ message }: { message: string }) => {
      const match = message.match(/Peak:\s*(-?inf|-?[0-9.]+)\s*dBFS/)

      if (match) {
        truePeakDb = parseDecibels(match[1])
      }
    }

    this.ffmpeg.on('log', handleLog)

    try {
      await this.ffmpeg.exec([
        '-i',
        inputPath,
        '-af',
        'ebur128=peak=true:framelog=verbose',
        '-f',
        'null',
        '-',
      ])
    } finally {
      this.ffmpeg.off('log', handleLog)
    }

    return truePeakDb
  }

  private async withMountedInput<T>(
    file: File,
    task: (inputPath: string) => Promise<T>,
  ) {
    const inputName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')

    if (!this.filesNeedingMemoryInput.has(file)) {
      const mountDir = `/work/input-${crypto.randomUUID()}`

      if (await this.tryMountFile(file, inputName, mountDir)) {
        try {
          return await task(`${mountDir}/${inputName}`)
        } finally {
          await this.safeUnmount(mountDir)
          await this.safeDeleteDir(mountDir)
        }
      }

      this.filesNeedingMemoryInput.add(file)
    }

    const inputPath = `/work/input-${crypto.randomUUID()}-${inputName}`
    const bytes = new Uint8Array(await file.arrayBuffer())

    try {
      await this.ffmpeg.writeFile(inputPath, bytes)
      return await task(inputPath)
    } finally {
      await this.safeDeleteFile(inputPath)
    }
  }

  private async tryMountFile(file: File, inputName: string, mountDir: string) {
    try {
      await this.ensureDir(mountDir)
      return await this.ffmpeg.mount(
        FFFSType.WORKERFS,
        { blobs: [{ name: inputName, data: file }] },
        mountDir,
      )
    } catch {
      await this.safeDeleteDir(mountDir)
      return false
    }
  }

  private async ensureDir(path: string) {
    try {
      await this.ffmpeg.createDir(path)
    } catch {
      // no-op
    }
  }

  private async probeMountedInput(inputPath: string) {
    return this.probeFromFfmpegLogs(inputPath)
  }

  private async analyzeMountedInput(inputPath: string) {
    const jsonLines: string[] = []
    let collecting = false

    const handleLog = ({ message }: { message: string }) => {
      const cleaned = message.replace(/^\[[^\]]+\]\s*/, '').trim()

      if (!collecting && cleaned.startsWith('{')) {
        collecting = true
      }

      if (collecting) {
        jsonLines.push(cleaned)

        if (cleaned.endsWith('}')) {
          collecting = false
        }
      }
    }

    this.ffmpeg.on('log', handleLog)

    try {
      const exitCode = await this.ffmpeg.exec([
        '-i',
        inputPath,
        '-map',
        '0:a:0',
        '-af',
        'loudnorm=I=-16:TP=-1.0:LRA=11:print_format=json',
        '-f',
        'null',
        '-',
      ])

      if (exitCode !== 0) {
        throw new Error('Could not analyze the audio with exact precision.')
      }
    } finally {
      this.ffmpeg.off('log', handleLog)
    }

    const payload = JSON.parse(jsonLines.join('\n')) as {
      input_i: string
      input_tp: string
      input_lra: string
      input_thresh: string
    }

    return {
      integratedLufs: parseDecibels(payload.input_i),
      truePeakDbtp: parseDecibels(payload.input_tp),
      loudnessRange: Number.parseFloat(payload.input_lra),
      threshold: Number.parseFloat(payload.input_thresh),
    } satisfies AudioAnalysis
  }

  private async probeFromFfmpegLogs(inputPath: string) {
    const logLines: string[] = []
    const handleLog = ({ message }: { message: string }) => {
      logLines.push(message)
    }
    let execError: unknown = null

    this.ffmpeg.on('log', handleLog)

    try {
      await this.ffmpeg.exec(['-hide_banner', '-i', inputPath])
    } catch (error) {
      execError = error
    } finally {
      this.ffmpeg.off('log', handleLog)
    }

    const result = parseProbeLogs(logLines)

    if (result.streams.length > 0 || result.format.duration) {
      return result
    }

    if (execError instanceof Error) {
      throw new Error(`Could not read file metadata. ${execError.message}`)
    }

    throw new Error('Could not read file metadata.')
  }

  private async safeDeleteFile(path: string) {
    try {
      await this.ffmpeg.deleteFile(path)
    } catch {
      // no-op
    }
  }

  private async safeDeleteDir(path: string) {
    try {
      await this.ffmpeg.deleteDir(path)
    } catch {
      // no-op
    }
  }

  private async safeUnmount(path: string) {
    try {
      await this.ffmpeg.unmount(path)
    } catch {
      // no-op
    }
  }

}

export const browserMediaEngine = new BrowserMediaEngine()

function normalizeBaseUrl(value: string) {
  return value.replace(/\/+$/, '')
}

// FFmpeg reports digital silence as "-inf".
function parseDecibels(value: string) {
  return value === '-inf' ? -Infinity : Number.parseFloat(value)
}

function getAudioBitrateArgs(stream: ProbeStream | undefined) {
  const parsed = Number.parseInt(stream?.bit_rate ?? '', 10)

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return []
  }

  return ['-b:a', String(parsed)]
}

function getAudioSampleRate(stream: ProbeStream | undefined) {
  const parsed = Number.parseInt(stream?.sample_rate ?? '', 10)

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 48_000
  }

  return parsed
}

function buildMuxArgs(options: {
  inputPath: string
  audioPath: string
  outputPath: string
  isDolbyVision: boolean
  shouldForceHvc1: boolean
}) {
  return [
    '-i',
    options.inputPath,
    '-i',
    options.audioPath,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-map_metadata',
    '0',
    '-map_chapters',
    '0',
    '-c',
    'copy',
    ...(options.shouldForceHvc1 ? ['-tag:v', 'hvc1'] : []),
    ...(options.isDolbyVision ? ['-strict', 'unofficial'] : []),
    '-movflags',
    '+faststart',
    options.outputPath,
  ]
}

function buildAudioArgs(
  options: ExportOptions & {
    inputPath: string
    audioPath: string
    limiterCeilingDb: number
    audioBitrateArgs: string[]
    audioSampleRate: number
    audioChannels: number
  },
) {
  const centerHz = deriveBassEqCenterHz(options.bassEqLowHz, options.bassEqHighHz)
  const q = deriveBassEqQ(options.bassEqLowHz, options.bassEqHighHz)
  const oversampleRate = getOversampleRate(options.audioSampleRate)
  const limitLinear = mapDbToLinearGain(options.limiterCeilingDb)
  const bassEq = `equalizer=f=${centerHz.toFixed(2)}:width_type=q:width=${q.toFixed(4)}:g=${options.bassEqDb.toFixed(1)}`
  const masterChain = [
    `volume=${options.gainDb.toFixed(1)}dB`,
    `aresample=${oversampleRate}`,
    `alimiter=limit=${limitLinear.toFixed(6)}:level=false`,
    `aresample=${options.audioSampleRate}`,
  ]

  if (options.virtualBassDb <= 0) {
    return [
      '-i',
      options.inputPath,
      '-map',
      '0:a:0',
      '-af',
      [bassEq, ...masterChain].join(','),
      '-c:a',
      'aac',
      ...options.audioBitrateArgs,
      options.audioPath,
    ]
  }

  const mixGain = mapVirtualBassDbToMixGain(options.virtualBassDb)
  const monoFold = getMonoFoldFilter(options.audioChannels)
  const harmonicPan = options.audioChannels > 1 ? ',pan=stereo|c0=c0|c1=c0' : ''
  const harmonicHighpassHz = Math.max(
    options.virtualBassCutoffHz,
    VIRTUAL_BASS_HARMONIC_HP_HZ,
  )
  const filterQ = `width_type=q:width=${VIRTUAL_BASS_FILTER_Q.toFixed(4)}`
  // asoftclip's own oversampling lowers the level by about 5 dB and its drive is
  // limited to 3, so both are handled by separate filters.
  const softClip = [
    `aresample=${oversampleRate}`,
    `volume=${options.virtualBassDrive}:precision=float`,
    'asoftclip=type=tanh:param=1',
    `aresample=${options.audioSampleRate}`,
  ].join(',')
  // Same routing as the live preview: Bass EQ shapes only the dry signal and
  // the harmonics join it right before the master gain.
  const filterComplex = [
    '[0:a:0]asplit=2[dry][vb]',
    `[dry]${bassEq}[dryeq]`,
    `[vb]lowpass=f=${options.virtualBassCutoffHz}:${filterQ}${monoFold},${softClip},highpass=f=${harmonicHighpassHz}:${filterQ},lowpass=f=${VIRTUAL_BASS_HARMONIC_LP_HZ}:${filterQ},volume=${mixGain.toFixed(4)}${harmonicPan},adelay=delays=${VIRTUAL_BASS_DELAY_MS}:all=1[vbfx]`,
    '[dryeq][vbfx]amix=inputs=2:duration=first:normalize=0[mixed]',
    `[mixed]${masterChain.join(',')}[aout]`,
  ].join(';')

  return [
    '-i',
    options.inputPath,
    '-filter_complex',
    filterComplex,
    '-map',
    '[aout]',
    '-c:a',
    'aac',
    ...options.audioBitrateArgs,
    options.audioPath,
  ]
}

function getMonoFoldFilter(channels: number) {
  if (channels <= 1) {
    return ',pan=mono|c0=c0'
  }

  return ',pan=mono|c0=.5*c0+.5*c1'
}

function getOversampleRate(audioSampleRate: number) {
  if (audioSampleRate === 44_100) {
    return 176_400
  }

  if (audioSampleRate === 48_000) {
    return 192_000
  }

  return audioSampleRate * 4
}

function readBrowserMetadata(file: File) {
  const objectUrl = URL.createObjectURL(file)
  const video = document.createElement('video')

  video.preload = 'metadata'

  return new Promise<BrowserMetadata>((resolve, reject) => {
    let isSettled = false

    const cleanup = () => {
      window.clearTimeout(timeoutId)
      video.onloadedmetadata = null
      video.onerror = null
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(objectUrl)
    }

    const timeoutId = window.setTimeout(() => {
      if (isSettled) {
        return
      }

      isSettled = true
      cleanup()
      reject(
        new Error(
          'The browser took too long to read the video metadata. Try another file or re-export the video from your gallery/camera.',
        ),
      )
    }, BROWSER_METADATA_TIMEOUT_MS)

    video.onloadedmetadata = () => {
      if (isSettled) {
        return
      }

      isSettled = true
      const durationSeconds = Number.isFinite(video.duration) ? video.duration : null
      const width = video.videoWidth > 0 ? video.videoWidth : null
      const height = video.videoHeight > 0 ? video.videoHeight : null

      cleanup()
      resolve({ durationSeconds, width, height })
    }

    video.onerror = () => {
      if (isSettled) {
        return
      }

      isSettled = true
      cleanup()
      reject(
        new Error(
          'The browser could not read the video metadata. Try another compatible file or re-export it from your gallery/camera.',
        ),
      )
    }

    video.src = objectUrl
  })
}

function mergeBrowserMetadata(
  probe: ProbeResult,
  browserMetadata: BrowserMetadata,
  file: Pick<File, 'size'>,
): ProbeResult {
  const probeDuration = Number.parseFloat(probe.format.duration ?? '')

  if (
    Number.isFinite(probeDuration) &&
    browserMetadata.durationSeconds !== null &&
    Math.abs(probeDuration - browserMetadata.durationSeconds) >
      Math.max(2, browserMetadata.durationSeconds * 0.1)
  ) {
    throw new Error(
      'Could not confirm consistent video metadata. The file may have corrupted or non-standard metadata.',
    )
  }

  const duration =
    Number.isFinite(probeDuration) && probeDuration > 0
      ? probe.format.duration
      : browserMetadata.durationSeconds !== null
        ? String(browserMetadata.durationSeconds)
        : probe.format.duration

  const streams = mergeBrowserVideoStream(probe.streams, browserMetadata)

  return {
    streams,
    format: {
      ...probe.format,
      duration,
      size: probe.format.size ?? String(file.size),
    },
  }
}

function mergeBrowserVideoStream(
  streams: ProbeStream[],
  browserMetadata: BrowserMetadata,
) {
  const browserDuration =
    browserMetadata.durationSeconds !== null ? String(browserMetadata.durationSeconds) : undefined
  const videoStream = streams.find((stream) => stream.codec_type === 'video')

  if (!videoStream && (browserMetadata.width || browserMetadata.height)) {
    const nextIndex =
      streams.reduce((highest, stream) => Math.max(highest, stream.index), -1) + 1

    return [
      ...streams,
      {
        index: nextIndex,
        codec_type: 'video',
        width: browserMetadata.width ?? undefined,
        height: browserMetadata.height ?? undefined,
        duration: browserDuration,
      },
    ]
  }

  return streams.map((stream) => {
    if (stream.codec_type !== 'video') {
      return stream
    }

    return {
      ...stream,
      width: stream.width ?? browserMetadata.width ?? undefined,
      height: stream.height ?? browserMetadata.height ?? undefined,
      duration: stream.duration ?? browserDuration,
    }
  })
}

