const DOWNLOAD_STALL_TIMEOUT_MS = 20_000

type EngineFile = {
  url: string
  mimeType: string
  onReceivedBytes?: (receivedBytes: number) => void
}

// Downloads every file or none: if one fails or stops receiving data, the
// others are cancelled so a retry never overlaps with leftover downloads.
export async function downloadEngineFiles(files: EngineFile[]) {
  const controller = new AbortController()

  try {
    return await Promise.all(files.map((file) => downloadFile(file, controller)))
  } catch (error) {
    controller.abort()
    throw error
  }
}

async function downloadFile(
  { url, mimeType, onReceivedBytes }: EngineFile,
  controller: AbortController,
) {
  let stallTimeoutId = 0

  const restartStallTimeout = () => {
    window.clearTimeout(stallTimeoutId)
    stallTimeoutId = window.setTimeout(
      () => controller.abort(),
      DOWNLOAD_STALL_TIMEOUT_MS,
    )
  }

  restartStallTimeout()

  try {
    const response = await fetch(url, { signal: controller.signal })

    if (!response.ok || !response.body) {
      throw new Error(`Could not download ${url} (${response.status}).`)
    }

    const reader = response.body.getReader()
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let receivedBytes = 0

    while (true) {
      const { done, value } = await reader.read()

      if (done) {
        break
      }

      restartStallTimeout()
      chunks.push(value)
      receivedBytes += value.byteLength
      onReceivedBytes?.(receivedBytes)
    }

    return new Blob(chunks, { type: mimeType })
  } finally {
    window.clearTimeout(stallTimeoutId)
  }
}
