// Service worker: app shell precache, offline map tiles, offline audio with Range support (iOS).
const VERSION = 'wg-shell-v2';
const AUDIO = 'wg-audio-v1';
const TILES = 'wg-map-v1';
const MAP_HOST = 'tiles.openfreemap.org';

const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/main.js', 'js/data.js', 'js/store.js', 'js/geo.js', 'js/player.js', 'js/mapview.js', 'js/views.js', 'js/walk.js', 'js/offline.js',
  'vendor/maplibre/maplibre-gl.js', 'vendor/maplibre/maplibre-gl.css',
  'vendor/fonts/rubik-hebrew-400-normal.woff2', 'vendor/fonts/rubik-hebrew-500-normal.woff2', 'vendor/fonts/rubik-hebrew-700-normal.woff2', 'vendor/fonts/rubik-hebrew-800-normal.woff2',
  'vendor/fonts/rubik-latin-400-normal.woff2', 'vendor/fonts/rubik-latin-500-normal.woff2', 'vendor/fonts/rubik-latin-700-normal.woff2', 'vendor/fonts/rubik-latin-800-normal.woff2',
  'vendor/fonts/rubik-latin-ext-400-normal.woff2', 'vendor/fonts/rubik-latin-ext-500-normal.woff2', 'vendor/fonts/rubik-latin-ext-700-normal.woff2', 'vendor/fonts/rubik-latin-ext-800-normal.woff2',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'data/places.json',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keep = new Set([VERSION, AUDIO, TILES]);
    for (const k of await caches.keys()) if (!keep.has(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);

  if (url.hostname === MAP_HOST) {
    e.respondWith(url.pathname.endsWith('.pbf') || url.pathname.endsWith('.png') ? tile(req) : mapJson(req));
    return;
  }
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/audio/')) { e.respondWith(audio(req)); return; }
  if (url.pathname.endsWith('/data/places.json')) { e.respondWith(networkFirst(req)); return; }
  if (req.method === 'GET') e.respondWith(staleWhileRevalidate(req));
});

async function tile(req) {
  const c = await caches.open(TILES);
  const hit = await c.match(req.url);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok) c.put(req.url, res.clone());
    return res;
  } catch {
    return new Response('', { status: 504 });
  }
}

/** Serves cached audio, honouring Range requests (Safari will not play without 206). */
async function audio(req) {
  const c = await caches.open(AUDIO);
  const hit = await c.match(req.url, { ignoreMethod: true });
  if (!hit) return fetch(req);
  if (req.method === 'HEAD') return new Response(null, { status: 200, headers: hit.headers });

  const range = req.headers.get('range');
  if (!range) return hit;
  const buf = await hit.arrayBuffer();
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  const size = buf.byteLength;
  let start = m && m[1] ? Number(m[1]) : 0;
  let end = m && m[2] ? Number(m[2]) : size - 1;
  if (m && !m[1] && m[2]) { start = size - Number(m[2]); end = size - 1; }
  end = Math.min(end, size - 1);
  return new Response(buf.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': hit.headers.get('Content-Type') || 'audio/mpeg',
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
    },
  });
}

/** Style / tilejson / glyph JSON: fresh when online, cached copy when offline. */
async function mapJson(req) {
  const c = await caches.open(TILES);
  try {
    const res = await fetch(req);
    if (res.ok) c.put(req.url, res.clone());
    return res;
  } catch {
    return (await c.match(req.url)) || new Response('', { status: 504 });
  }
}

async function networkFirst(req) {
  const c = await caches.open(VERSION);
  try {
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok) c.put(req, res.clone());
    return res;
  } catch {
    return (await c.match(req, { ignoreSearch: true })) || new Response('offline', { status: 503 });
  }
}

async function staleWhileRevalidate(req) {
  const c = await caches.open(VERSION);
  const hit = await c.match(req, { ignoreSearch: true });
  const net = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
  return hit || (await net) || new Response('offline', { status: 503 });
}
