import { startTransition, useEffect, useRef, useState } from 'react'
import {
  DEFAULT_BASS_EQ_DB,
  DEFAULT_GAIN_DB,
  DEFAULT_VIRTUAL_BASS_DB,
} from '../lib/constants'
import { useGlobalSettings } from './useGlobalSettings'
import { useLivePreviewSync } from './useLivePreviewSync'
import { useReplacementAudio } from './useReplacementAudio'
import { isLikelyAppleMobileDevice } from '../lib/device-profile'
import { markImportStarted, reloadForPendingUpdate } from '../lib/app-update'
import { deliverFile, shouldShareFile } from '../lib/export-delivery'
import { browserMediaEngine } from '../lib/ffmpeg'
import { LivePreviewEngine } from '../lib/live-preview'
import { runWithScreenAwake } from '../lib/wake-lock'

import {
  assessBrowserPlaybackSupport,
  buildDerivedAnalysis,
  buildMediaSummary,
  getBlockingIssue,
  getFeedbackMessages,
  getImportNotice,
  getMobileRenderWarning,
  validateSelectedFile,
} from '../lib/validation'
import type {
  AudioAnalysis,
  BrowserPlaybackSupport,
  EngineStatus,
  MediaSummary,
  PreviewMode,
  ProcessingPhase,
  ValidationIssue,
} from '../types'

type ExportedFile = {
  file: File
  sourceFile: File
  settingsKey: string
}

export function useAudioLiftWorkflow() {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const requestIdRef = useRef(0)
  const livePreviewRef = useRef<LivePreviewEngine | null>(null)
  const selectedFileUrlRef = useRef<string | null>(null)

  if (!livePreviewRef.current) {
    livePreviewRef.current = new LivePreviewEngine()
  }

  const livePreview = livePreviewRef.current

  const [phase, setPhase] = useState<ProcessingPhase>('idle')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [selectedFileUrl, setSelectedFileUrl] = useState<string | null>(null)
  const [mediaSummary, setMediaSummary] = useState<MediaSummary | null>(null)
  const [baseAnalysis, setBaseAnalysis] = useState<AudioAnalysis | null>(null)
  const [playbackSupport, setPlaybackSupport] =
    useState<BrowserPlaybackSupport | null>(null)
  const [gainDb, setGainDb] = useState(DEFAULT_GAIN_DB)
  const [bassEqDb, setBassEqDb] = useState(DEFAULT_BASS_EQ_DB)
  const [virtualBassDb, setVirtualBassDb] = useState(DEFAULT_VIRTUAL_BASS_DB)
  const [engineStatus, setEngineStatus] = useState<EngineStatus>('not_ready')
  const [engineStatusMessage, setEngineStatusMessage] = useState<string | null>(
    null,
  )
  const [importWorkflowStatusMessage, setImportWorkflowStatusMessage] =
    useState<string | null>(null)
  const [previewMode, setPreviewMode] = useState<PreviewMode>('adjusted')
  const [blockingIssue, setBlockingIssue] = useState<ValidationIssue | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [exportedFile, setExportedFile] = useState<ExportedFile | null>(null)
  const isAppleMobileDevice = isLikelyAppleMobileDevice()

  const {
    globalSettings: {
      bassEqLowHz,
      bassEqHighHz,
      virtualBassCutoffHz,
      targetTruePeakDbtp,
      virtualBassDrive,
    },
    handleBassEqLowChange,
    handleBassEqHighChange,
    handleVirtualBassCutoffChange,
    handleTargetTruePeakChange,
    handleVirtualBassDriveChange,
    handleResetGlobalSettings,
  } = useGlobalSettings()

  useLivePreviewSync(livePreview, {
    gainDb,
    bassEqDb,
    bassEqLowHz,
    bassEqHighHz,
    virtualBassDb,
    virtualBassCutoffHz,
    virtualBassDrive,
    previewMode,
  })

  const replacementAudio = useReplacementAudio(
    livePreview,
    mediaSummary?.durationSeconds ?? 0,
  )

  useEffect(() => {
    return () => {
      revokeObjectUrl(selectedFileUrlRef.current)
      livePreview.destroy()
    }
  }, [livePreview])

  const derivedAnalysis = baseAnalysis
    ? buildDerivedAnalysis(baseAnalysis, gainDb, bassEqDb, virtualBassDb, targetTruePeakDbtp)
    : null
  const canAdjustVolume = Boolean(baseAnalysis && derivedAnalysis)
  const feedbackMessages = getFeedbackMessages(baseAnalysis, derivedAnalysis, targetTruePeakDbtp)
  const mobileRenderWarning = getMobileRenderWarning(
    mediaSummary,
    isAppleMobileDevice,
  )
  const importNotice = getImportNotice(
    selectedFile !== null,
    mediaSummary,
    isAppleMobileDevice,
  )
  const activeVideoSrc = selectedFileUrl
  const hasAudioAdjustments =
    gainDb !== DEFAULT_GAIN_DB ||
    bassEqDb !== DEFAULT_BASS_EQ_DB ||
    virtualBassDb !== DEFAULT_VIRTUAL_BASS_DB
  const exportSettings = {
    gainDb,
    bassEqDb,
    bassEqLowHz,
    bassEqHighHz,
    virtualBassDb,
    virtualBassCutoffHz,
    targetTruePeakDbtp,
    virtualBassDrive,
  }
  const exportSettingsKey = JSON.stringify(exportSettings)
  const isExportReady =
    exportedFile !== null &&
    exportedFile.sourceFile === selectedFile &&
    exportedFile.settingsKey === exportSettingsKey

  // Drop the rendered video as soon as it no longer matches the controls.
  useEffect(() => {
    if (exportedFile && !isExportReady) {
      setExportedFile(null)
    }
  }, [exportedFile, isExportReady])

  const replaceSelectedFileUrl = (nextUrl: string | null) => {
    if (selectedFileUrlRef.current && selectedFileUrlRef.current !== nextUrl) {
      revokeObjectUrl(selectedFileUrlRef.current)
    }

    selectedFileUrlRef.current = nextUrl
    setSelectedFileUrl(nextUrl)
  }

  const resetForNewSelection = () => {
    setMediaSummary(null)
    setBaseAnalysis(null)
    setPlaybackSupport(null)
    setBlockingIssue(null)
    setPhase('idle')
    setPreviewMode('original')
    setImportWorkflowStatusMessage(null)
    setGainDb(DEFAULT_GAIN_DB)
    setBassEqDb(DEFAULT_BASS_EQ_DB)
    setVirtualBassDb(DEFAULT_VIRTUAL_BASS_DB)
    setIsPlaying(false)
    replacementAudio.reset()
    livePreview.detach()
  }

  const handleGainChange = (value: number) => {
    if (value === gainDb) {
      return
    }

    setGainDb(value)
  }

  const handleBassEqChange = (value: number) => {
    if (value === bassEqDb) {
      return
    }

    setBassEqDb(value)
  }

  const handleVirtualBassChange = (value: number) => {
    if (value === virtualBassDb) {
      return
    }

    setVirtualBassDb(value)
  }



  // Opening the picker takes a few seconds: use them to download the engine.
  const handleImportStart = () => {
    markImportStarted()
    void browserMediaEngine.load().catch(() => undefined)
  }

  const handleFileSelection = async (file: File) => {
    markImportStarted()
    requestIdRef.current += 1
    const requestId = requestIdRef.current

    const localUrl = URL.createObjectURL(file)

    startTransition(() => {
      resetForNewSelection()
      setSelectedFile(file)
      replaceSelectedFileUrl(localUrl)
    })

    const basicIssue = validateSelectedFile(file)
    if (basicIssue) {
      setBlockingIssue(basicIssue)
      setPhase('blocked')
      return
    }

    try {
      const engineWasReady = browserMediaEngine.isLoaded()
      setEngineStatus(engineWasReady ? 'ready' : 'preparing')
      setEngineStatusMessage(
        engineWasReady ? null : 'Preparing local export engine...',
      )
      setImportWorkflowStatusMessage(
        engineWasReady ? 'Reading media details...' : 'Preparing local export engine...',
      )

      await browserMediaEngine.load((progress) => {
        if (requestId === requestIdRef.current) {
          setImportWorkflowStatusMessage(
            `Preparing local export engine... ${Math.round(progress * 100)}%`,
          )
        }
      })

      if (requestId !== requestIdRef.current) {
        return
      }

      setEngineStatus('ready')
      setEngineStatusMessage(null)
      setImportWorkflowStatusMessage('Reading media details...')

      const probeResult = await browserMediaEngine.probe(file)

      if (requestId !== requestIdRef.current) {
        return
      }

      const summary = buildMediaSummary(probeResult, file)
      const issue = getBlockingIssue(summary)

      startTransition(() => {
        setMediaSummary(summary)
        setBlockingIssue(issue)
      })

      if (issue) {
        setImportWorkflowStatusMessage(null)
        setPhase('blocked')
        return
      }

      setImportWorkflowStatusMessage('Checking browser playback...')
      const supportPromise = assessBrowserPlaybackSupport(summary)
      const analysisPromise = browserMediaEngine.analyze(file)

      const support = await supportPromise

      if (requestId !== requestIdRef.current) {
        return
      }

      startTransition(() => {
        setPlaybackSupport(support)
      })

      setImportWorkflowStatusMessage('Analyzing audio...')
      const exactAnalysis = await analysisPromise

      if (requestId !== requestIdRef.current) {
        return
      }

      startTransition(() => {
        setBaseAnalysis(exactAnalysis)
        setPhase('ready')
      })
      setImportWorkflowStatusMessage(null)
    } catch (error) {
      if (requestId !== requestIdRef.current) {
        return
      }

      if (!browserMediaEngine.isLoaded() && reloadForPendingUpdate()) {
        return
      }

      const message =
        error instanceof Error ? error.message : 'Unexpected error'

      setEngineStatus('failed')
      setEngineStatusMessage(
        'The local export engine needs a first successful online load before it can be reused offline.',
      )
      setImportWorkflowStatusMessage(null)
      setPhase('error')
      setBlockingIssue({
        code: 'analysis-failed',
        message,
        canRecover: true,
      })
    }
  }

  const handleExport = async () => {
    // The export does not support the replacement audio yet.
    if (!selectedFile || !derivedAnalysis || !replacementAudio.isIdle) {
      return
    }

    if (!hasAudioAdjustments) {
      await deliverFile(selectedFile)
      return
    }

    if (exportedFile && isExportReady) {
      await deliverFile(exportedFile.file)
      return
    }

    const requestId = requestIdRef.current
    setPhase('exporting')
    setBlockingIssue(null)

    try {
      const result = await runWithScreenAwake(() =>
        browserMediaEngine.exportAdjustedFile(selectedFile, exportSettings),
      )

      if (requestId !== requestIdRef.current) {
        return
      }

      const file = new File([result.blob], result.name, {
        type: result.blob.type,
      })

      if (shouldShareFile(file)) {
        // Sharing needs a fresh tap, so keep the file for the "Save Video" button.
        setExportedFile({
          file,
          sourceFile: selectedFile,
          settingsKey: exportSettingsKey,
        })
      } else {
        await deliverFile(file)
      }

      setPhase('ready')
    } catch (error) {
      if (requestId !== requestIdRef.current) {
        return
      }

      const message =
        error instanceof Error ? error.message : 'Error exporting file'

      setPhase('error')
      setBlockingIssue({
        code: 'export-failed',
        message,
        canRecover: true,
      })
    }
  }

  const handlePreviewModeChange = (mode: PreviewMode) => {
    if (mode === 'adjusted' && !selectedFileUrl) {
      return
    }

    setPreviewMode(mode)
  }

  const handleVideoLoadedMetadata = () => {
    const element = videoRef.current
    if (!element) {
      return
    }

    livePreview.attach(element)
    livePreview.setGainDb(gainDb)
    livePreview.setBassEqDb(bassEqDb)
    livePreview.setBassEqRange(bassEqLowHz, bassEqHighHz)
    livePreview.setVirtualBassDb(virtualBassDb)
    livePreview.setVirtualBassCutoffHz(virtualBassCutoffHz)
    livePreview.setVirtualBassDrive(virtualBassDrive)
    livePreview.setMode(previewMode)
  }

  const handlePlayPause = async () => {
    const element = videoRef.current
    if (!element) {
      return
    }

    if (element.paused || element.ended) {
      try {
        livePreview.resume()
        await element.play()
      } catch {
        // Playback can still be blocked until the browser accepts the gesture.
      }
      return
    }

    element.pause()
  }

  const handleSeekChange = (nextTime: number) => {
    const element = videoRef.current
    if (!element) {
      return
    }

    element.currentTime = nextTime
  }

  const handleVideoPlay = () => {
    setIsPlaying(true)
  }

  const handleVideoPause = () => {
    setIsPlaying(false)
  }

  const handleVideoEnded = () => {
    setIsPlaying(false)
  }

  return {
    activeVideoSrc,
    baseAnalysis,
    bassEqDb,
    bassEqHighHz,
    bassEqLowHz,
    blockingIssue,
    canAdjustVolume,
    derivedAnalysis,
    engineStatus,
    engineStatusMessage,
    feedbackMessages,
    gainDb,
    handleBassEqChange,
    handleBassEqHighChange,
    handleBassEqLowChange,
    handleExport,
    handleFileSelection,
    handleGainChange,
    handleImportStart,
    handlePlayPause,
    handlePreviewModeChange,
    handleResetGlobalSettings,
    handleSeekChange,
    handleVideoEnded,
    handleVideoLoadedMetadata,
    handleVideoPause,
    handleVideoPlay,
    handleVirtualBassChange,
    handleVirtualBassCutoffChange,
    importNotice,
    importWorkflowStatusMessage,
    isExportReady,
    isPlaying,
    mediaSummary,
    mobileRenderWarning,
    phase,
    playbackSupport,
    previewMode,
    replacementAudio,
    selectedFile,
    videoRef,
    virtualBassCutoffHz,
    virtualBassDb,
    targetTruePeakDbtp,
    virtualBassDrive,
    handleTargetTruePeakChange,
    handleVirtualBassDriveChange,
  }
}

function revokeObjectUrl(url: string | null) {
  if (!url) {
    return
  }

  URL.revokeObjectURL(url)
}

