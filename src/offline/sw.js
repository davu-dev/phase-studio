// The build injects a closed list of paths and their integrity hashes.
// A new worker waits for all existing tabs to close before it can activate.
const scope = self.registration.scope
const prefix = 'phase-studio:' + scope + ':'
const version = prefix + studio.revision
const resources = new Map(Object.entries(studio.assets).map(([path, integrity]) =>
  [new URL(path, scope).href, integrity]))

self.addEventListener('install', event => {
  // addAll commits atomically. A broken response, integrity error or quota
  // failure rejects installation, leaving the active version undisturbed.
  event.waitUntil(caches.open(version).then(cache => cache.addAll(
    [...resources].map(([url, integrity]) => new Request(url, {
      integrity, cache: 'reload', credentials: 'omit', redirect: 'error', mode: 'same-origin',
    })),
  )))
})

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names => Promise.all(
    names.filter(name => name.startsWith(prefix) && name !== version).map(name => caches.delete(name)),
  )))
})

self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET' || request.headers.has('authorization') || request.headers.has('range')) return
  const url = request.url === scope ? new URL('index.html', scope).href : request.url
  if (!resources.has(url)) return
  event.respondWith(caches.open(version).then(cache => cache.match(url)).then(hit => hit ?? fetch(request)))
})
