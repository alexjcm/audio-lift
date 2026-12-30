import { useEffect, useRef } from 'react'
import type { ReplacementAudioControls } from '../hooks/useReplacementAudio'
import { formatFileNameMiddle } from '../lib/formatters'
import { cn, compactPanelClass } from '../lib/ui'
import type { PreviewSyncStats } from '../types'

const STATS_INTERVAL_MS = 250

// iOS can treat "audio/*" as video, so the audio extensions are listed as well.
const REPLACEMENT_AUDIO_ACCEPT =
  'audio/*,video/*,.mp3,.m4a,.aac,.wav,.flac,.opus,.ogg,.aif,.aiff,.caf,.mp4,.mov'

const buttonClass =
  'btn-technical min-h-10 px-2.5 py-1.5 text-[0.58rem] tracking-[0.06em] disabled:cursor-not-allowed disabled:opacity-40'

type ReplacementAudioPanelProps = {
  replacementAudio: ReplacementAudioControls
}

export function ReplacementAudioPanel({
  replacementAudio,
}: ReplacementAudioPanelProps) {
  const { errorMessage, isPreparing, name } = replacementAudio

  return (
    <section className={cn(compactPanelClass, 'grid gap-2')}>
      <div className="flex items-center justify-between gap-2">
        <span
          className="min-w-0 truncate font-mono text-[0.62rem] text-ozone-text-muted"
          title={name ?? undefined}
        >
          Audio:{' '}
          <span className="text-ozone-accent/90">
            {name ? formatFileNameMiddle(name, 10, 8) : 'Original'}
          </span>
        </span>

        <div className="flex shrink-0 gap-1.5">
          {name ? (
            <button
              type="button"
              className={buttonClass}
              disabled={isPreparing}
              onClick={replacementAudio.reset}
            >
              Restore Original
            </button>
          ) : null}

          <div className="relative">
            <div className={cn(buttonClass, isPreparing && 'opacity-40')}>
              {isPreparing ? 'Preparing...' : 'Replace Audio'}
            </div>
            <input
              type="file"
              accept={REPLACEMENT_AUDIO_ACCEPT}
              aria-label="Replace audio"
              disabled={isPreparing}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''

                if (file) {
                  void replacementAudio.handleSelection(file)
                }
              }}
              className="absolute inset-0 z-10 w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
            />
          </div>
        </div>
      </div>

      {errorMessage ? (
        <p role="alert" className="text-[0.72rem] leading-snug text-ozone-warning">
          {errorMessage}
        </p>
      ) : null}

      {name ? (
        <>
          <SyncReadout getSyncStats={replacementAudio.getSyncStats} />

          <p className="text-[0.72rem] leading-snug text-ozone-text-muted">
            Preview test only. Restore the original audio to export.
          </p>
        </>
      ) : null}
    </section>
  )
}

function SyncReadout({
  getSyncStats,
}: {
  getSyncStats: () => PreviewSyncStats | null
}) {
  const outputRef = useRef<HTMLParagraphElement | null>(null)

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      const stats = getSyncStats()

      if (outputRef.current) {
        outputRef.current.textContent = stats ? formatSyncStats(stats) : ''
      }
    }, STATS_INTERVAL_MS)

    return () => window.clearInterval(intervalId)
  }, [getSyncStats])

  return (
    <p
      ref={outputRef}
      data-testid="sync-readout"
      className="min-h-4 font-mono text-[0.62rem] text-ozone-text"
    />
  )
}

function formatSyncStats(stats: PreviewSyncStats) {
  const drift = stats.driftMs === null ? '--' : Math.round(stats.driftMs)

  return [
    `Drift ${drift} ms`,
    `Max ${Math.round(stats.maxDriftMs)} ms`,
    `Fixes ${stats.realignments}`,
    `Latency ${Math.round(stats.outputLatencyMs)} ms`,
  ].join(' · ')
}
