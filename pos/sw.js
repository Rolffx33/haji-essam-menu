// Offline cache: the cashier keeps working without internet.
const VERSION = 'pos-v23';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/pos.css',
  'js/app.js', 'js/store.js', 'js/printer.js', 'js/receipt.js', 'js/data.js', 'js/icons.js', 'js/util.js',
  'fonts/plex-ar-400.woff2', 'fonts/plex-ar-500.woff2', 'fonts/plex-ar-600.woff2', 'fonts/plex-ar-700.woff2',
  'fonts/plex-la-400.woff2', 'fonts/plex-la-500.woff2', 'fonts/plex-la-600.woff2', 'fonts/plex-la-700.woff2',
  'fonts/ruqaa.ttf',
  'img/shish-kebab.webp', 'img/nus-kebab.webp', 'img/muhayyar-kebab.webp', 'img/nafar-kebab.webp',
  'img/nus-kilo-kebab.webp', 'img/kilo-kebab.webp', 'img/laban.webp',
  'img/scene-courtyard-480.webp', 'img/scene-terrace-480.webp', 'img/sadu-band.webp', 'img/sadu-band-h.webp', 'img/paper.webp', 'img/receipt-band.png',
  'img/icon-192.png', 'img/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// network first for the page and code (so updates arrive), cache first for fonts and images
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const asset = /\.(woff2|ttf|webp|png)$/.test(url.pathname);
  if (asset) {
    e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
  } else {
    // wait at most 3s for the network, then use the cached copy (slow or no internet)
    const net = fetch(e.request).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return r;
    });
    const cached = () => caches.match(e.request, { ignoreSearch: true });
    const timeout = new Promise((res) => setTimeout(res, 3000)).then(cached);
    e.respondWith(Promise.race([net.catch(cached), timeout]).then((r) => r || net));
  }
});
