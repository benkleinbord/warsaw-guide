/* global maplibregl */
// Vector map (MapLibre + OpenFreeMap, no API key): numbered pins per day, dashed route, user position.
import { store } from './store.js';

export const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
export const MAP_HOST = 'tiles.openfreemap.org';

export class MapView {
  #markers = new Map(); #me = null; #ready; #routeCoords = [];

  constructor(el, guide, { onSelect }) {
    this.guide = guide;
    this.onSelect = onSelect;
    this.map = new maplibregl.Map({
      container: el,
      style: STYLE_URL,
      center: [21.012, 52.247],
      zoom: 14.5,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    this.map.touchZoomRotate.disableRotation();
    this.#ready = new Promise((resolve) => this.map.on('load', resolve));
    this.#ready.then(() => {
      this.#tint();
      this.map.addSource('route', { type: 'geojson', data: this.#line([]) });
      this.map.addLayer({
        id: 'route', type: 'line', source: 'route',
        paint: { 'line-color': '#c8102e', 'line-width': 3, 'line-opacity': 0.8, 'line-dasharray': [2, 2] },
      });
      this.map.getSource('route').setData(this.#line(this.#routeCoords));
    });
  }

  showDay(dayId, { fit = true } = {}) {
    this.#markers.forEach(({ marker }) => marker.remove());
    this.#markers.clear();

    const places = this.guide.ofDay(dayId);
    this.#routeCoords = places.map((p) => [p.lng, p.lat]);
    this.map.getSource('route')?.setData(this.#line(this.#routeCoords));

    places.forEach((p) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'pin-btn';
      el.setAttribute('aria-label', `${p.order}. ${p.name}`);
      el.addEventListener('click', (e) => { e.stopPropagation(); this.onSelect(p.id); });
      const m = new maplibregl.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(this.map);
      this.#markers.set(p.id, { marker: m, el, place: p });
    });
    this.setActive(this.activeId);
    if (fit && places.length) {
      const [[s, w], [n, e]] = this.guide.bounds(places);
      this.map.fitBounds([[w, s], [e, n]], { padding: { top: 80, bottom: 90, left: 40, right: 40 }, maxZoom: 16, duration: 0 });
    }
  }

  setActive(id) {
    this.activeId = id;
    this.#markers.forEach(({ el, place }, pid) => {
      const active = pid === id;
      const kind = !place.script && ['food', 'market', 'concert'].includes(place.category) ? (place.category === 'market' ? 'market' : 'food') : '';
      el.innerHTML = `<span class="${['pin', kind, active && 'active', !active && place.script && store.isListened(pid) && 'done'].filter(Boolean).join(' ')}">${place.order}</span>`;
      el.style.zIndex = active ? '10' : '1';
    });
  }

  focus(place, sheetHeight = 0) {
    this.setActive(place.id);
    this.map.easeTo({
      center: [place.lng, place.lat],
      zoom: Math.max(this.map.getZoom(), 16),
      offset: [0, -sheetHeight / 2],
      duration: 500,
    });
  }

  setMe(pos) {
    if (!pos) return;
    if (!this.#me) {
      const el = document.createElement('div');
      el.className = 'me';
      this.#me = new maplibregl.Marker({ element: el }).setLngLat([pos.lng, pos.lat]).addTo(this.map);
    } else {
      this.#me.setLngLat([pos.lng, pos.lat]);
    }
  }

  panToMe(pos) { this.map.easeTo({ center: [pos.lng, pos.lat], zoom: Math.max(this.map.getZoom(), 16), duration: 500 }); }
  invalidate() { this.map.resize(); }

  /** A touch more colour than the stock style: deeper water, greener parks. Fails silently if a layer is renamed. */
  #tint() {
    const set = (id, prop, val) => { try { if (this.map.getLayer(id)) this.map.setPaintProperty(id, prop, val); } catch { /* style changed */ } };
    set('water', 'fill-color', '#7cc4ec');
    set('waterway', 'line-color', '#7cc4ec');
    set('park', 'fill-color', '#b9e3a5');
    set('landcover_wood', 'fill-color', '#a6d98f');
    set('landuse_park', 'fill-color', '#b9e3a5');
  }

  #line(coords) {
    return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } };
  }
}
