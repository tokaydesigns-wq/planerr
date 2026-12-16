// Offline support: the app's own files are cached so Planerr opens without signal.
// Live data (weather, maps, photos) always goes to the network.
const CACHE = 'planerr-v63';
const SHELL = ['./', 'index.html', 'styles.css', 'config.js', 'js/core.js', 'js/services.js', 'js/closures.js', 'js/art.js', 'js/ui.js', 'js/ideas.js', 'js/weekend.js', 'js/chat.js', 'js/trails.js', 'js/photos.js', 'js/spend.js', 'js/share.js', 'js/welcome.js', 'js/wishlist.js', 'js/evening.js', 'js/leave.js', 'js/map.js', 'js/gas.js', 'js/badges.js', 'js/year.js', 'js/stars.js', 'js/tides.js', 'js/fires.js', 'js/golden.js', 'js/wildlife.js', 'js/bestday.js', 'js/avalanche.js', 'js/charge.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first for the app's files so updates show up right away; the cache covers offline.
// 'no-cache' makes the browser check with the server instead of reusing GitHub Pages' 10-minute copy.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request.url, { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
