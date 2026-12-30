import type { PreviewSyncStats } from '../types'

const SAMPLE_INTERVAL_MS = 100
// The clocks are not reliable right after starting.
const SETTLE_MS = 200
const SAMPLE_COUNT = 5
const MAX_OFFSET_SECONDS = 0.035
const MAX_START_LEAD_SECONDS = 0.3
const MAX_REALIGNMENTS_PER_START = 3
const FADE_SECONDS = 0.01

type NavigatorWithAudioSession = Navigator & {
  audioSession?: { type: string }
}

// An <audio> element would need less memory, but WebKit starts it up to 250 ms
// early or late, differently every time. A decoded buffer starts exactly on time.
class ReplacementAudioPlayer {
  readonly output: GainNode
  isRunning = false
  private context: AudioContext
  private buffer: AudioBuffer
  private source: AudioBufferSourceNode | null = null
  private sourceGain: GainNode | null = null
  private startOffset = 0
  private startedAt = 0

  constructor(context: AudioContext, buffer: AudioBuffer) {
    this.context = context
    this.buffer = buffer
    this.output = new GainNode(context, { gain: 1 })
    // Without a media element, iOS follows the silent switch and mutes the audio.
    setAudioSessionType('playback')
  }

  // Null while the context is not running, because its clock is stopped.
  getTime() {
    if (this.context.state !== 'running') {
      return null
    }

    return this.startOffset + this.context.currentTime - this.startedAt
  }

  start(time: number) {
    this.stop()

    const now = this.context.currentTime
    const source = this.context.createBufferSource()
    const sourceGain = new GainNode(this.context, { gain: 0 })
    source.buffer = this.buffer
    source.connect(sourceGain)
    sourceGain.connect(this.output)
    sourceGain.gain.setValueAtTime(0, now)
    sourceGain.gain.linearRampToValueAtTime(1, now + FADE_SECONDS)
    source.onended = () => sourceGain.disconnect()
    source.start(now, time)

    this.source = source
    this.sourceGain = sourceGain
    this.startOffset = time
    this.startedAt = now
    this.isRunning = true
  }

  stop() {
    this.isRunning = false

    if (!this.source || !this.sourceGain) {
      return
    }

    const now = this.context.currentTime
    this.sourceGain.gain.cancelScheduledValues(now)
    this.sourceGain.gain.setValueAtTime(1, now)
    this.sourceGain.gain.linearRampToValueAtTime(0, now + FADE_SECONDS)
    this.source.stop(now + FADE_SECONDS)
    this.source = null
    this.sourceGain = null
  }

  destroy() {
    this.stop()
    this.output.disconnect()
    setAudioSessionType('auto')
  }
}

// Plays the replacement audio next to the muted video. Once both are running they
// stay together, so only the offset from starting them has to be fixed. Changing
// the playback rate of the video is not an option: WebKit stalls it every time.
export class PreviewAudioSync {
  private video: HTMLVideoElement
  private context: AudioContext
  private player: ReplacementAudioPlayer
  private intervalId: number | null = null
  private startedAt = 0
  private samples: number[] = []
  // How far ahead the audio must start to match the video. Learned while playing.
  private startLeadSeconds = 0
  private realignmentsSinceStart = 0
  private driftSeconds: number | null = null
  private maxDriftSeconds = 0
  private realignments = 0

  constructor(
    video: HTMLVideoElement,
    context: AudioContext,
    buffer: AudioBuffer,
    destination: AudioNode,
  ) {
    this.video = video
    this.context = context
    this.player = new ReplacementAudioPlayer(context, buffer)
    this.player.output.connect(destination)

    video.muted = true
    video.addEventListener('playing', this.handleVideoRunning)
    video.addEventListener('seeked', this.handleVideoRunning)
    video.addEventListener('seeking', this.stopPlayer)
    video.addEventListener('waiting', this.stopPlayer)
    video.addEventListener('pause', this.stopPlayer)
    video.addEventListener('ended', this.stopPlayer)
    context.addEventListener('statechange', this.handleContextStateChange)
  }

  getStats(): PreviewSyncStats {
    return {
      driftMs: this.driftSeconds === null ? null : this.driftSeconds * 1000,
      maxDriftMs: this.maxDriftSeconds * 1000,
      outputLatencyMs: (this.context.outputLatency || 0) * 1000,
      realignments: this.realignments,
    }
  }

  destroy() {
    const { video } = this

    video.removeEventListener('playing', this.handleVideoRunning)
    video.removeEventListener('seeked', this.handleVideoRunning)
    video.removeEventListener('seeking', this.stopPlayer)
    video.removeEventListener('waiting', this.stopPlayer)
    video.removeEventListener('pause', this.stopPlayer)
    video.removeEventListener('ended', this.stopPlayer)
    this.context.removeEventListener('statechange', this.handleContextStateChange)
    this.stopPlayer()
    this.player.destroy()
    video.muted = false
  }

  private startPlayer() {
    this.player.start(
      Math.max(0, this.video.currentTime + this.startLeadSeconds),
    )
    this.startedAt = performance.now()
    this.samples = []
    this.driftSeconds = null

    if (this.intervalId === null) {
      this.intervalId = window.setInterval(this.measureDrift, SAMPLE_INTERVAL_MS)
    }
  }

  private stopPlayer = () => {
    this.player.stop()

    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId)
      this.intervalId = null
    }
  }

  private handleVideoRunning = () => {
    const { video } = this

    if (!video.paused && !video.ended && !video.seeking && !this.player.isRunning) {
      this.realignmentsSinceStart = 0
      this.startPlayer()
    }
  }

  private handleContextStateChange = () => {
    if (this.context.state !== 'running' && this.player.isRunning) {
      this.video.pause()
    }
  }

  private measureDrift = () => {
    const { video, player } = this
    const audioTime = player.getTime()

    if (
      !player.isRunning ||
      audioTime === null ||
      video.paused ||
      video.seeking ||
      performance.now() - this.startedAt < SETTLE_MS
    ) {
      return
    }

    this.samples.push(audioTime - video.currentTime)

    if (this.samples.length < SAMPLE_COUNT) {
      return
    }

    // A single late reading is not a drift, so use the median.
    this.samples.sort((a, b) => a - b)
    const drift = this.samples[Math.floor(SAMPLE_COUNT / 2)]
    this.samples = []
    this.driftSeconds = drift
    this.maxDriftSeconds = Math.max(this.maxDriftSeconds, Math.abs(drift))

    if (
      Math.abs(drift) <= MAX_OFFSET_SECONDS ||
      this.realignmentsSinceStart >= MAX_REALIGNMENTS_PER_START
    ) {
      return
    }

    this.startLeadSeconds = Math.min(
      Math.max(this.startLeadSeconds - drift, -MAX_START_LEAD_SECONDS),
      MAX_START_LEAD_SECONDS,
    )
    this.realignmentsSinceStart += 1
    this.realignments += 1
    this.startPlayer()
  }
}

function setAudioSessionType(type: 'auto' | 'playback') {
  const { audioSession } = navigator as NavigatorWithAudioSession

  if (audioSession) {
    audioSession.type = type
  }
}
