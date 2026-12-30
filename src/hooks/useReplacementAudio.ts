import { useRef, useState } from 'react'
import { browserMediaEngine } from '../lib/ffmpeg'
import type { LivePreviewEngine } from '../lib/live-preview'
import { getReplacementAudioError } from '../lib/validation'

export type ReplacementAudioControls = ReturnType<typeof useReplacementAudio>

export function useReplacementAudio(
  livePreview: LivePreviewEngine,
  videoDurationSeconds: number,
) {
  const requestIdRef = useRef(0)
  const [name, setName] = useState<string | null>(null)
  const [isPreparing, setIsPreparing] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const reset = () => {
    requestIdRef.current += 1
    setName(null)
    setIsPreparing(false)
    setErrorMessage(null)
    livePreview.setReplacementAudio(null)
  }

  const handleSelection = async (source: File) => {
    const sizeError = getReplacementAudioError(source)

    if (sizeError) {
      setErrorMessage(sizeError)
      return
    }

    requestIdRef.current += 1
    const requestId = requestIdRef.current

    setIsPreparing(true)
    setErrorMessage(null)

    try {
      const file = await browserMediaEngine.prepareReplacementAudio(
        source,
        videoDurationSeconds,
      )

      if (requestId !== requestIdRef.current) {
        return
      }

      const buffer = await livePreview.decodeAudio(file)

      if (requestId !== requestIdRef.current) {
        return
      }

      livePreview.setReplacementAudio(buffer)
      setName(source.name)
    } catch (error) {
      if (requestId !== requestIdRef.current) {
        return
      }

      // The audio that was active keeps playing.
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not load the audio.',
      )
    } finally {
      if (requestId === requestIdRef.current) {
        setIsPreparing(false)
      }
    }
  }

  return {
    errorMessage,
    getSyncStats: () => livePreview.getSyncStats(),
    handleSelection,
    isIdle: name === null && !isPreparing,
    isPreparing,
    name,
    reset,
  }
}
