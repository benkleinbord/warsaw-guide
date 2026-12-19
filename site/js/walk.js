// Walk mode: follows GPS, auto-plays a stop when you get within RADIUS metres of it.
import { store } from './store.js';
import { locator, distance, bearing, compass, formatDistance, walkMinutes } from './geo.js';

const RADIUS = 40;      // metres: "you have arrived"
const COUNTDOWN = 3;    // seconds before auto-play
const RING = 578;       // circumference of the progress ring (r=92)
const $ = (id) => document.getElementById(id);

export class WalkMode {
  #unsub = null; #wake = null; #timer = null; #triggered = new Set(); #target = null; #pos = null;

  constructor(app, player) {
    this.app = app;
    this.player = player;
    $('btnWalkExit').addEventListener('click', () => this.stop());
    $('wPlay').addEventListener('click', () => this.#onPlayTap());
    $('wSkip').addEventListener('click', () => this.#skip());
    player.addEventListener('change', (e) => { this.#paintPlayer(); if (e.detail.ended) this.#afterEnded(); });
    document.addEventListener('visibilitychange', () => { if (this.active && document.visibilityState === 'visible') this.#lockScreen(); });
  }

  get active() { return !!this.#unsub; }

  start() {
    if (!locator.supported) { this.app.toast('הדפדפן לא תומך ב‑GPS'); return; }
    this.player.unlock();             // must run inside the tap
    document.getElementById('app').classList.add('walking');
    $('walk').setAttribute('aria-hidden', 'false');
    this.#triggered = new Set(this.app.guide.places.filter((p) => store.isListened(p.id)).map((p) => p.id));
    this.#target = this.#nextUnheard();
    this.#render();
    this.#lockScreen();
    this.#unsub = locator.subscribe((pos, err) => this.#onPosition(pos, err));
  }

  stop() {
    this.#unsub?.(); this.#unsub = null;
    clearInterval(this.#timer); this.#timer = null;
    this.#wake?.release().catch(() => {}); this.#wake = null;
    document.getElementById('app').classList.remove('walking');
    $('walk').setAttribute('aria-hidden', 'true');
  }

  async #lockScreen() {
    try { this.#wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported / denied */ }
  }

  /** Only stops with a narration take part in walk mode. */
  #dayPlaces() { return this.app.guide.ofDay(this.app.day).filter((p) => p.script); }
  #nextUnheard(after = null) {
    const list = this.#dayPlaces();
    const start = after ? list.findIndex((p) => p.id === after.id) + 1 : 0;
    return list.slice(start).find((p) => !this.#triggered.has(p.id)) || list.find((p) => !this.#triggered.has(p.id)) || null;
  }

  #onPosition(pos, err) {
    if (err) {
      $('wDot').classList.remove('ok');
      $('wGps').textContent = err.code === 1 ? 'אין הרשאת מיקום. אשרו בהגדרות הדפדפן' : 'מחפש GPS…';
      return;
    }
    this.#pos = pos;
    this.app.map.setMe(pos);
    $('wDot').classList.add('ok');
    $('wGps').textContent = `GPS פעיל · דיוק ${Math.round(pos.accuracy)} מ׳`;

    if (this.#timer || this.player.playing) { this.#renderNext(); return; }

    // Arrived at any unheard stop of today (not only the planned next one)?
    const near = this.#dayPlaces()
      .filter((p) => !this.#triggered.has(p.id))
      .map((p) => ({ p, d: distance(pos, p) }))
      .sort((a, b) => a.d - b.d)[0];
    if (near && near.d <= Math.max(RADIUS, Math.min(pos.accuracy, 70))) {
      this.#target = near.p;
      this.#countdown(near.p);
    }
    this.#render();
  }

  #countdown(place) {
    this.#triggered.add(place.id);
    this.app.select(place.id, { openSheet: false });
    let left = COUNTDOWN;
    $('wKicker').textContent = 'הגעתם';
    $('wStatus').textContent = `ההקלטה מתחילה בעוד ${left}…`;
    if (navigator.vibrate) navigator.vibrate([120, 80, 120]);
    this.#timer = setInterval(() => {
      left -= 1;
      if (left > 0) { $('wStatus').textContent = `ההקלטה מתחילה בעוד ${left}…`; return; }
      clearInterval(this.#timer); this.#timer = null;
      this.player.load(place).then(() => this.player.play());
    }, 1000);
  }

  #onPlayTap() {
    if (this.#timer) { clearInterval(this.#timer); this.#timer = null; }
    const p = this.#target;
    if (!p) return;
    this.#triggered.add(p.id);
    if (this.player.place?.id === p.id) { this.player.toggle(); return; }
    this.app.select(p.id, { openSheet: false });
    this.player.load(p).then(() => this.player.play());
  }

  #skip() {
    if (this.#timer) { clearInterval(this.#timer); this.#timer = null; }
    if (this.#target) this.#triggered.add(this.#target.id);
    this.player.pause();
    this.#target = this.#nextUnheard(this.#target);
    this.#render();
  }

  #afterEnded() {
    if (!this.active) return;
    this.#target = this.#nextUnheard(this.player.place);
    this.#render();
  }

  #render() {
    const t = this.#target;
    const playingThis = t && this.player.place?.id === t.id;
    $('wName').textContent = t ? t.name : 'סיימתם את תחנות היום';
    if (!this.#timer) {
      $('wKicker').textContent = playingThis ? 'עכשיו מושמע' : (t ? 'התחנה הבאה שלכם' : 'כל הכבוד');
      $('wStatus').textContent = playingThis ? '' : (t ? 'ההקלטה תתחיל לבד כשתגיעו' : 'שמעתם את כל התחנות של היום');
    }
    this.#renderNext();
    this.#paintPlayer();
  }

  #renderNext() {
    const t = this.#target;
    const showing = t && this.#triggered.has(t.id) ? this.#nextUnheard(t) : t;
    const box = $('wNext');
    if (!showing) { box.hidden = true; return; }
    box.hidden = false;
    $('wNextName').textContent = showing.name;
    if (this.#pos) {
      const d = distance(this.#pos, showing);
      const b = bearing(this.#pos, showing);
      $('wNextDist').textContent = `${formatDistance(d)} · כ‑${walkMinutes(d)} דק׳ הליכה · ${compass(b)}`;
      $('wArrow').style.transform = `rotate(${b}deg)`;
    } else {
      $('wNextDist').textContent = 'ממתין למיקום…';
    }
  }

  #paintPlayer() {
    if (!this.active) return;
    const p = this.player;
    const mine = this.#target && p.place?.id === this.#target.id;
    $('walk').classList.toggle('playing', mine && p.playing);
    const frac = mine && p.duration ? p.time / p.duration : 0;
    $('wRing').style.strokeDashoffset = String(RING * (1 - frac));
    if (mine && p.playing) { $('wKicker').textContent = 'עכשיו מושמע'; $('wStatus').textContent = ''; }
  }
}
