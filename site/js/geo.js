// Geo helpers: distance, bearing, formatting, and a single shared position watcher.
const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;

export function distance(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function bearing(a, b) {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const DIRS = ['צפונה', 'צפון‑מזרח', 'מזרחה', 'דרום‑מזרח', 'דרומה', 'דרום‑מערב', 'מערבה', 'צפון‑מערב'];
export const compass = (deg) => DIRS[Math.round(deg / 45) % 8];

export function formatDistance(m) {
  if (m < 1000) return `${Math.round(m / 10) * 10} מ׳`;
  return `${(m / 1000).toFixed(1)} ק״מ`;
}
export const walkMinutes = (m) => Math.max(1, Math.round(m / 80)); // ~4.8 km/h

/** One watcher for the whole app; subscribers get {lat,lng,accuracy}. */
class Locator {
  #subs = new Set();
  #id = null;
  last = null;

  get supported() { return 'geolocation' in navigator; }

  subscribe(fn) {
    this.#subs.add(fn);
    if (this.last) fn(this.last);
    this.#ensure();
    return () => { this.#subs.delete(fn); if (!this.#subs.size) this.stop(); };
  }

  #ensure() {
    if (this.#id !== null || !this.supported) return;
    this.#id = navigator.geolocation.watchPosition(
      (p) => {
        this.last = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
        this.#subs.forEach((fn) => fn(this.last));
      },
      (err) => this.#subs.forEach((fn) => fn(null, err)),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
  }

  stop() {
    if (this.#id !== null) navigator.geolocation.clearWatch(this.#id);
    this.#id = null;
  }
}
export const locator = new Locator();
