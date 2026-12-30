// Keeps the screen on while a task runs. iOS suspends the page when the phone
// locks, which would interrupt an export.
export async function runWithScreenAwake<T>(task: () => Promise<T>) {
  let sentinel: WakeLockSentinel | null = null
  let isFinished = false

  const requestLock = async () => {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') {
      return
    }

    try {
      const nextSentinel = await navigator.wakeLock.request('screen')

      if (isFinished) {
        await nextSentinel.release()
        return
      }

      sentinel = nextSentinel
    } catch {
      // Low Power Mode or older iOS versions can deny it. The task still runs.
    }
  }

  // The browser drops the lock whenever the page is hidden.
  const handleVisibilityChange = () => {
    void requestLock()
  }

  document.addEventListener('visibilitychange', handleVisibilityChange)
  void requestLock()

  try {
    return await task()
  } finally {
    isFinished = true
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    void (sentinel as WakeLockSentinel | null)?.release().catch(() => undefined)
  }
}
