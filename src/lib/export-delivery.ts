import { isLikelyAppleMobileDevice } from './device-profile'

const DOWNLOAD_URL_LIFETIME_MS = 5_000

// Installed iOS web apps have no download manager: a download link replaces the
// app with the system file viewer. The share sheet offers "Save Video" instead.
export function shouldShareFile(file: File) {
  return (
    isLikelyAppleMobileDevice() &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  )
}

// Must be called directly from a tap: browsers reject share() otherwise.
export async function deliverFile(file: File) {
  if (!shouldShareFile(file)) {
    downloadFile(file)
    return
  }

  try {
    await navigator.share({ files: [file] })
  } catch (error) {
    const errorName = error instanceof DOMException ? error.name : ''

    // The user closed the sheet, or it is already open.
    if (errorName === 'AbortError' || errorName === 'InvalidStateError') {
      return
    }

    downloadFile(file)
  }
}

function downloadFile(file: File) {
  const url = URL.createObjectURL(file)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = file.name
  anchor.style.display = 'none'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS)
}
