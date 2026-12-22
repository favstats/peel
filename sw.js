// Lets Peel open without a connection. Online, everything comes fresh from the site; the saved copy is only for when that fails.
const COPY = 'peel';
const FILES = [
  './', 'css/app.css', 'manifest.webmanifest',
  'fonts/bagel-fat-one-latin-400-normal.woff2', 'fonts/onest-latin-wght-normal.woff2',
  'img/happy.png', 'img/wink.png', 'img/shocked.png', 'img/icon-192.png', 'img/icon-512.png', 'img/icon-maskable.png', 'img/icon-apple.png',
  'js/accessories.js', 'js/adjust.js', 'js/app.js', 'js/artwork.js', 'js/backdrop.js', 'js/bend.js', 'js/colour.js', 'js/compositor.js', 'js/craft.js', 'js/curves.js', 'js/document.js',
  'js/drag.js', 'js/dress.js', 'js/effects.js', 'js/gif.js', 'js/gradient.js', 'js/hands.js', 'js/icc.js', 'js/lettering.js', 'js/live.js', 'js/lut.js', 'js/marks.js', 'js/motion.js', 'js/order.js', 'js/party.js',
  'js/picture.js', 'js/raster.js', 'js/sample.js', 'js/paper.js', 'js/puppet.js', 'js/save.js', 'js/shape.js', 'js/shapes.js', 'js/specks.js', 'js/steps.js', 'js/sticker.js', 'js/targets.js',
  'js/video.js', 'js/webm.js', 'js/webp.js', 'js/worker.js', 'js/zip.js',
  'vendor/ag-psd.js',
];

/** Saves all files or none, so the copy never mixes two versions. */
const saveCopy = async () => (await caches.open(COPY)).addAll(FILES.map(f => new Request(f, { cache: 'no-cache' })));

addEventListener('install', event => { skipWaiting(); event.waitUntil(saveCopy()); });
addEventListener('activate', event => event.waitUntil(clients.claim()));
addEventListener('message', event => { if (event.data === 'refresh') event.waitUntil(saveCopy().catch(() => {})); }); // offline: keep the old copy

addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith((async () => {
    try { return await fetch(request, { cache: 'no-cache' }); } catch (error) {
      const saved = await caches.match(request.mode === 'navigate' ? './' : request, { ignoreSearch: true });
      if (saved) return saved;
      throw error;
    }
  })());
});
