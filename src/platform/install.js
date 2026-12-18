let status = 'Preparing offline access…'
const listeners = new Set()

export function subscribeOffline(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const offlineStatus = () => status

function publish(next) {
  status = next
  for (const listener of listeners) listener()
}

// Boot the editor independently. Never take over a playing tab, reload it
// or ask a waiting version to activate while another client may be dirty.
export async function registerStudioWorker() {
  if (!navigator.serviceWorker) return publish('Offline access unavailable in this browser')
  try {
    const registration = await navigator.serviceWorker.register('./sw.js', {
      scope: './', updateViaCache: 'none',
    })
    function report() {
      if (registration.active?.state === 'activated') {
        publish(registration.waiting ? 'Update ready. Save and close all Phase tabs to update.' : 'Ready offline')
      } else if (!registration.installing && !registration.waiting && !registration.active) {
        publish('Offline setup failed. Reopen Phase online to try again.')
      }
    }
    function watch() {
      registration.installing?.addEventListener('statechange', report)
      report()
    }
    registration.addEventListener('updatefound', watch)
    watch()
    navigator.serviceWorker.ready.then(report)
  } catch {
    publish('Offline setup unavailable. Reopen Phase online to try again.')
  }
}
