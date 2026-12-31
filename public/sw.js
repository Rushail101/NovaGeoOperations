// Keeps the app itself on the device, so it opens without internet. The plant's data is kept separately (src/offline.js).
// VERSION and FILES are filled in when the app is built (vite.config.js).
const VERSION = '__VERSION__', FILES = __FILES__, APP = 'app-' + VERSION, FONTS = 'fonts'
self.addEventListener('install', (e) => e.waitUntil((async () => { await (await caches.open(APP)).addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))); await self.skipWaiting() })()))
self.addEventListener('activate', (e) => e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== APP && k !== FONTS) await caches.delete(k); await self.clients.claim() })()))
const page = async (req) => {
  const kept = () => caches.match('/index.html')
  try {
    const r = await Promise.race([fetch(req), new Promise((ok) => setTimeout(ok, 4000))])
    if (r && r.status < 500) return r
  } catch {}
  return (await kept()) || fetch(req)
}
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url); if (r.method !== 'GET') return
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) return e.respondWith((async () => { const c = await caches.open(FONTS), k = await c.match(r); if (k) return k; const n = await fetch(r); if (n.ok || n.type === 'opaque') c.put(r, n.clone()); return n })())
  if (u.origin !== location.origin) return
  if (r.mode === 'navigate') return e.respondWith(page(r))
  e.respondWith(caches.match(r, { ignoreSearch: true }).then((k) => k || fetch(r)))
})
