/* global L */
// Leaflet map: numbered pins per day, dashed route, user position.
import { store } from './store.js';

export const TILE_URL = 'https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
export const TILE_ZOOMS = [13, 14, 15, 16, 17];

export class MapView {
  #markers = new Map(); #route = null; #me = null; #meCircle = null;

  constructor(el, guide, { onSelect }) {
    this.guide = guide;
    this.onSelect = onSelect;
    this.map = L.map(el, { zoomControl: false, attributionControl: true, tap: true })
      .setView([52.247, 21.012], 15);
    L.tileLayer(TILE_URL, {
      maxZoom: 19, minZoom: 11, detectRetina: false,
      attribution: '© OpenStreetMap · © CARTO',
    }).addTo(this.map);
    this.map.attributionControl.setPrefix(false);
  }

  showDay(dayId, { fit = true } = {}) {
    this.#markers.forEach((m) => m.remove());
    this.#markers.clear();
    this.#route?.remove();

    const places = this.guide.ofDay(dayId);
    this.#route = L.polyline(places.map((p) => [p.lat, p.lng]), {
      color: '#c8102e', weight: 3, dashArray: '6 8', opacity: 0.8, interactive: false,
    }).addTo(this.map);

    places.forEach((p) => {
      const m = L.marker([p.lat, p.lng], { icon: this.#icon(p, false), title: p.name, keyboard: true, riseOnHover: true })
        .on('click', () => this.onSelect(p.id))
        .addTo(this.map);
      this.#markers.set(p.id, m);
    });
    if (fit && places.length) this.map.fitBounds(this.guide.bounds(places), { padding: [60, 40], maxZoom: 16 });
  }

  setActive(id) {
    this.#markers.forEach((m, pid) => {
      const p = this.guide.get(pid);
      m.setIcon(this.#icon(p, pid === id));
      m.setZIndexOffset(pid === id ? 1000 : 0);
    });
  }

  refresh() { this.setActive(this.activeId); }

  focus(place, sheetHeight = 0) {
    this.activeId = place.id;
    this.setActive(place.id);
    const z = Math.max(this.map.getZoom(), 16);
    const pt = this.map.project([place.lat, place.lng], z).add([0, sheetHeight / 2]);
    this.map.flyTo(this.map.unproject(pt, z), z, { duration: 0.5 });
  }

  setMe(pos) {
    if (!pos) return;
    const ll = [pos.lat, pos.lng];
    if (!this.#me) {
      this.#meCircle = L.circle(ll, { radius: pos.accuracy, color: '#2563eb', weight: 0, fillOpacity: 0.08, interactive: false }).addTo(this.map);
      this.#me = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [18, 18] }), interactive: false, zIndexOffset: 2000 }).addTo(this.map);
    } else {
      this.#me.setLatLng(ll);
      this.#meCircle.setLatLng(ll).setRadius(pos.accuracy);
    }
  }

  panToMe(pos) { this.map.flyTo([pos.lat, pos.lng], Math.max(this.map.getZoom(), 16), { duration: 0.5 }); }
  invalidate() { this.map.invalidateSize(); }

  #icon(p, active) {
    const cls = ['pin', active && 'active', !active && store.isListened(p.id) && 'done'].filter(Boolean).join(' ');
    const size = active ? 40 : 30;
    return L.divIcon({ className: '', html: `<div class="${cls}">${p.order}</div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
  }
}
