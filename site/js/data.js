// Loads places.json and exposes read-only queries over it.
export async function loadGuide(url = 'data/places.json') {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`places.json: ${res.status}`);
  return new Guide(await res.json());
}

export class Guide {
  constructor(raw) {
    this.title = raw.title;
    this.days = raw.days;
    this.places = raw.places.slice().sort((a, b) => (a.day + String(a.order).padStart(3, '0')).localeCompare(b.day + String(b.order).padStart(3, '0')));
    this.byId = new Map(this.places.map((p) => [p.id, p]));
  }
  get(id) { return this.byId.get(id); }
  ofDay(dayId) { return this.places.filter((p) => p.day === dayId); }
  day(dayId) { return this.days.find((d) => d.id === dayId); }

  neighbour(id, step) {
    const p = this.get(id);
    const list = this.ofDay(p.day);
    const i = list.findIndex((x) => x.id === id);
    return list[i + step] || null;
  }

  /** Default day: today's if it is a trip day, otherwise the first one. */
  defaultDay(today = new Date()) {
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    return (this.days.find((d) => d.id === iso) || this.days[0]).id;
  }

  bounds(places = this.places) {
    const lats = places.map((p) => p.lat), lngs = places.map((p) => p.lng);
    return [[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]];
  }
}

/** Label for stops that have no narration (food, markets, concerts). */
export const KIND_NOTE = { food: 'עצירת טעימות', market: 'שוק חג המולד', concert: 'קונצרט' };
export const kindNote = (p) => KIND_NOTE[p.category] || 'תחנה בלי הקלטה';

export function fmtTime(sec) {
  if (!Number.isFinite(sec)) return '--:--';
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Duration label: real file length if known, otherwise estimated from word count. */
export function durationOf(place) {
  if (place.duration) return place.duration;
  return Math.round((place.script || '').length / 14); // same estimate the phone-voice fallback uses
}
