// LØP · service worker: permite instalar la app y abrirla aunque la red vaya lenta.
// Siempre intenta la red primero para que veas la última versión.
const CACHE = "lop-v3";
const BASE = ["./", "index.html", "manifest.webmanifest", "js/config.js", "js/lop-datos.js", "js/login.css", "icons/icon-192.png", "icons/avatar.svg"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { const copia = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copia)); return r; }).catch(() => caches.match(e.request)));
});
