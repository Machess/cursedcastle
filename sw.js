/* The offline helper: serves the installed version of the game from the browser cache ('cc-live', filled by
   js/updater.js), so the game starts without internet and always as one whole version. Anything not in the cache
   comes from the web as usual. version.json (the news), this file, and the updater's own downloads (?__cc=)
   always go to the web. */
const LIVE = 'cc-live';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url), scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  if (url.searchParams.has('__cc') || /\/(version\.json|sw\.js)$/.test(url.pathname)) return;
  const path = req.mode === 'navigate' || url.pathname === scope.pathname ? scope.pathname + 'index.html' : url.pathname;
  e.respondWith(caches.open(LIVE).then((c) => c.match(url.origin + path)).then((hit) => hit || fetch(req)).catch(() => fetch(req)));
});
