// "Download the whole trip": caches audio + the vector map of the trip area so everything works offline.
import { store } from './store.js';
import { STYLE_URL } from './mapview.js';

export const CACHES = { audio: 'wg-audio-v1', tiles: 'wg-map-v1' };
const $ = (id) => document.getElementById(id);
const PAD = 0.01;            // ~1 km around the stops
const ZOOMS = [10, 11, 12, 13, 14]; // vector tiles stop at z14 and are over-zoomed after that
const GLYPH_RANGES = ['0-255', '256-511', '8192-8447'];

export async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  try { await navigator.serviceWorker.register('sw.js'); } catch (e) { console.warn('SW', e); }
}

function lng2x(lng, z) { return Math.floor(((lng + 180) / 360) * 2 ** z); }
function lat2y(lat, z) {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
}

/** Every URL the map needs for the trip area: style, tilejson, sprites, fonts and vector tiles. */
export async function mapUrls(guide) {
  const urls = new Set([STYLE_URL]);
  const style = await (await fetch(STYLE_URL)).json();

  if (style.sprite) {
    const sprites = Array.isArray(style.sprite) ? style.sprite.map((s) => s.url) : [style.sprite];
    for (const base of sprites) for (const ext of ['.json', '.png', '@2x.json', '@2x.png']) urls.add(base + ext);
  }

  const stacks = new Set();
  for (const layer of style.layers || []) {
    const f = layer.layout?.['text-font'];
    if (Array.isArray(f) && f.every((x) => typeof x === 'string')) stacks.add(f.join(','));
  }
  if (style.glyphs) {
    for (const stack of stacks) for (const range of GLYPH_RANGES) {
      urls.add(style.glyphs.replace('{fontstack}', encodeURIComponent(stack)).replace('{range}', range));
    }
  }

  for (const src of Object.values(style.sources || {})) {
    if (src.type !== 'vector') continue;
    let templates = src.tiles;
    if (src.url) { urls.add(src.url); templates = (await (await fetch(src.url)).json()).tiles; }
    for (const tpl of templates || []) {
      for (const d of guide.days) {
        const [[s, w], [n, e]] = guide.bounds(guide.ofDay(d.id));
        for (const z of ZOOMS) {
          for (let x = lng2x(w - PAD, z); x <= lng2x(e + PAD, z); x++) {
            for (let y = lat2y(n + PAD, z); y <= lat2y(s - PAD, z); y++) {
              urls.add(tpl.replace('{z}', z).replace('{x}', x).replace('{y}', y));
            }
          }
        }
      }
    }
  }
  return [...urls];
}

export class OfflinePanel {
  constructor(app) {
    this.app = app;
    this.modal = $('offline');
    $('btnOffline').addEventListener('click', () => this.open());
    $('btnOffClose').addEventListener('click', () => this.close());
    this.modal.addEventListener('click', (e) => { if (e.target === this.modal) this.close(); });
    $('btnDownload').addEventListener('click', () => this.download());
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.matchMedia('(display-mode: standalone)').matches;
    $('iosTip').hidden = !ios;
    this.#markButton();
  }

  async open() {
    this.modal.classList.add('open');
    this.modal.setAttribute('aria-hidden', 'false');
    await this.#stats();
  }
  close() { this.modal.classList.remove('open'); this.modal.setAttribute('aria-hidden', 'true'); }

  async #stats() {
    const audio = await caches.open(CACHES.audio);
    const rows = await Promise.all(this.app.guide.days.map(async (d) => {
      const places = this.app.guide.ofDay(d.id);
      const have = (await Promise.all(places.map((p) => audio.match(p.audio)))).filter(Boolean).length;
      return `<div class="off-row"><span>${d.label}</span><span class="${have === places.length ? 'ok' : ''}">${have}/${places.length} הקלטות</span></div>`;
    }));
    const t = store.offline().tilesAt;
    rows.push(`<div class="off-row"><span>מפה</span><span class="${t ? 'ok' : ''}">${t ? 'נשמרה' : 'לא נשמרה'}</span></div>`);
    $('offStats').innerHTML = rows.join('');
    if (navigator.storage?.estimate) {
      const { usage } = await navigator.storage.estimate();
      $('offMsg').textContent = `בשימוש בטלפון: ${(usage / 1e6).toFixed(0)}MB`;
    }
  }

  async download() {
    const btn = $('btnDownload');
    btn.disabled = true;
    $('offProg').hidden = false;
    navigator.storage?.persist?.().catch(() => {});

    const audioJobs = this.app.guide.places.map((p) => ({ url: p.audio, cache: CACHES.audio }));
    let mapList = [];
    try { mapList = await mapUrls(this.app.guide); } catch { /* no network for the style */ }
    const tileJobs = mapList.map((url) => ({ url, cache: CACHES.tiles }));
    const jobs = [...audioJobs, ...tileJobs];
    let done = 0, missingAudio = 0, failed = 0;

    const run = async ({ url, cache }) => {
      try {
        const c = await caches.open(cache);
        if (!(await c.match(url))) {
          const res = await fetch(url, { mode: cache === CACHES.tiles ? 'cors' : 'same-origin' });
          if (res.ok) await c.put(url, res);
          else if (cache === CACHES.audio) missingAudio++;
          else failed++;
        }
      } catch { failed++; }
      done++;
      $('offBar').style.width = `${(done / jobs.length) * 100}%`;
      $('offMsg').textContent = `מוריד… ${done}/${jobs.length}`;
    };
    // small worker pool: fast but polite to the tile server
    const queue = jobs.slice();
    await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) await run(queue.shift()); }));

    if (tileJobs.length && failed <= tileJobs.length * 0.05) store.setOffline('tilesAt', new Date().toISOString());
    btn.disabled = false;
    await this.#stats();
    const notes = [];
    if (missingAudio) notes.push(`${missingAudio} תחנות עוד בלי הקלטה, ושם תשמעו את קריינות הטלפון`);
    if (failed) notes.push(`${failed} פריטים לא ירדו. נסו שוב על Wi‑Fi`);
    $('offMsg').textContent = notes.length ? `הסתיים. ${notes.join('. ')}.` : 'הכול נשמר. אפשר לטייל בלי אינטרנט.';
    this.#markButton();
  }

  #markButton() { $('btnOffline').classList.toggle('ready', !!store.offline().tilesAt); }
}
