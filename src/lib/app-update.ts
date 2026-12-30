let isImportStarted = false
let isUpdatePending = false

export function markImportStarted() {
  isImportStarted = true
}

// A new version must never discard an imported video or a running export. Once
// the user starts importing, the update waits for the next app launch.
export function handleAppUpdateReady() {
  isUpdatePending = true

  if (!isImportStarted) {
    window.location.reload()
  }
}

// The update removes the previous version's cached files. If the engine cannot
// start because of that, loading the new version is the only way forward.
export function reloadForPendingUpdate() {
  if (isUpdatePending) {
    window.location.reload()
  }

  return isUpdatePending
}
