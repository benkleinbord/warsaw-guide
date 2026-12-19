// Audio player with two engines behind one interface:
//   FileEngine  – the recorded MP3 (preferred)
//   SpeechEngine – the phone's own Hebrew voice, used when the MP3 is missing
// The UI only talks to Player and listens to its 'change' events.
import { store } from './store.js';
import { durationOf } from './data.js';

class FileEngine {
  #pending = 0; #ready = false; #fallbackDuration = 0;
  constructor(audio) { this.audio = audio; this.kind = 'file'; }

  /** Checks the file exists (network or offline cache) without waiting for metadata,
   *  because iOS only loads metadata after a user gesture. */
  async load(src, startAt, fallbackDuration) {
    const ok = await fetch(src, { method: 'HEAD' }).then((r) => r.ok).catch(() => false);
    if (!ok) throw new Error('audio unavailable');
    const a = this.audio;
    this.#ready = false; this.#pending = startAt || 0; this.#fallbackDuration = fallbackDuration;
    a.preload = 'metadata';
    a.src = src;
    a.addEventListener('loadedmetadata', () => {
      this.#ready = true;
      if (this.#pending && this.#pending < a.duration - 5) a.currentTime = this.#pending;
    }, { once: true });
  }
  play() { return this.audio.play(); }
  pause() { this.audio.pause(); }
  seek(sec) { if (this.#ready) this.audio.currentTime = sec; else this.#pending = sec; }
  set rate(r) { this.audio.playbackRate = r; this.audio.defaultPlaybackRate = r; }
  get time() { return this.#ready ? this.audio.currentTime : this.#pending; }
  get duration() { const d = this.audio.duration; return Number.isFinite(d) && d > 0 ? d : this.#fallbackDuration; }
  get playing() { return !this.audio.paused && !this.audio.ended; }
  unload() { this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); }
}

/** Reads the script paragraph by paragraph; time is estimated from characters. */
class SpeechEngine {
  kind = 'speech';
  #paras = []; #starts = []; #total = 0; #i = 0; #playing = false; #rate = 1; #t0 = 0; #onTick; #onEnd;
  static CPS = 14; // Hebrew characters per second at rate 1 (rough)

  static get available() { return 'speechSynthesis' in window; }

  constructor(onTick, onEnd) { this.#onTick = onTick; this.#onEnd = onEnd; }

  async load(script, startAt = 0) {
    this.#paras = script.split(/\n\n+/);
    let acc = 0;
    this.#starts = this.#paras.map((p) => { const s = acc; acc += p.length / SpeechEngine.CPS; return s; });
    this.#total = acc;
    this.#i = Math.max(0, this.#starts.findLastIndex((s) => s <= startAt));
  }
  #voice() {
    const vs = speechSynthesis.getVoices();
    return vs.find((v) => v.lang?.toLowerCase().startsWith('he')) || vs.find((v) => v.lang?.toLowerCase().startsWith('iw')) || null;
  }
  #speak() {
    speechSynthesis.cancel();
    if (this.#i >= this.#paras.length) { this.#playing = false; this.#onEnd(); return; }
    const u = new SpeechSynthesisUtterance(this.#paras[this.#i]);
    u.lang = 'he-IL'; u.rate = this.#rate;
    const v = this.#voice(); if (v) u.voice = v;
    u.onend = () => { if (!this.#playing) return; this.#i += 1; this.#speak(); };
    this.#t0 = performance.now();
    speechSynthesis.speak(u);
  }
  play() {
    this.#playing = true; this.#speak();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.#onTick(), 500);
    return Promise.resolve();
  }
  pause() { this.#playing = false; speechSynthesis.cancel(); clearInterval(this.timer); }
  seek(sec) { this.#i = Math.max(0, this.#starts.findLastIndex((s) => s <= sec)); if (this.#playing) this.#speak(); }
  set rate(r) { this.#rate = r; if (this.#playing) this.#speak(); }
  get paragraph() { return this.#i; }
  get time() {
    const base = this.#starts[this.#i] ?? this.#total;
    const len = (this.#paras[this.#i]?.length || 0) / SpeechEngine.CPS;
    const extra = this.#playing ? Math.min(len, ((performance.now() - this.#t0) / 1000) * this.#rate) : 0;
    return base + extra;
  }
  get duration() { return this.#total; }
  get playing() { return this.#playing; }
  unload() { this.pause(); }
}

export class Player extends EventTarget {
  static RATES = [1, 1.25, 1.5, 0.85];
  place = null; engine = null; #saveTick = 0; #token = 0;

  constructor() {
    super();
    this.audio = new Audio();
    this.file = new FileEngine(this.audio);
    this.speech = new SpeechEngine(() => this.#tick(), () => this.#ended());
    ['timeupdate', 'play', 'pause', 'durationchange'].forEach((e) => this.audio.addEventListener(e, () => this.#tick()));
    this.audio.addEventListener('ended', () => this.#ended());
    this.#mediaSession();
  }

  get rate() { return store.rate; }
  get playing() { return !!this.engine?.playing; }
  get time() { return this.engine?.time || 0; }
  get duration() { return this.engine?.duration || 0; }
  get mode() { return this.engine?.kind; }
  get paragraph() { return this.engine?.kind === 'speech' ? this.engine.paragraph : null; }

  /** Prepare a place. Falls back to the phone's voice if the MP3 can't be loaded. */
  async load(place) {
    if (this.place?.id === place.id && this.engine) return;
    this.stop();
    this.place = place;
    const token = ++this.#token;
    const startAt = store.position(place.id);
    let engine;
    try {
      if (!place.audio) throw new Error('no recording');
      await this.file.load(place.audio, startAt, durationOf(place));
      engine = this.file;
    } catch {
      if (place.script?.trim() && SpeechEngine.available) {
        engine = this.speech;
        await this.speech.load(place.script, startAt);
      } else {
        engine = null; // nothing to play for this stop (e.g. a café)
      }
    }
    if (token !== this.#token) return; // a newer load() won
    this.engine = engine;
    if (engine) engine.rate = this.rate;
    this.#updateMetadata();
    this.#emit();
  }

  async play() {
    if (!this.engine) return;
    try { await this.engine.play(); } catch (e) { this.#emit({ error: e }); }
    this.#emit();
  }
  /** Call from a tap: lets later automatic playback (walk mode) start on iOS. */
  unlock() {
    if (!this.engine) {
      const a = this.audio;
      a.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
      a.play().then(() => a.pause()).catch(() => {});
    }
    if (SpeechEngine.available) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); }
  }
  pause() { this.engine?.pause(); this.#save(); this.#emit(); }
  toggle() { return this.playing ? this.pause() : this.play(); }
  seek(sec) { this.engine?.seek(sec); this.#emit(); }
  cycleRate() {
    const i = Player.RATES.indexOf(this.rate);
    store.rate = Player.RATES[(i + 1) % Player.RATES.length];
    if (this.engine) this.engine.rate = store.rate;
    this.#emit();
  }
  stop() {
    if (this.engine) { this.#save(); this.engine.unload(); }
    this.engine = null;
  }

  #tick() {
    const d = this.duration;
    if (this.place && d && this.time / d > 0.9) store.markListened(this.place.id);
    if (++this.#saveTick % 10 === 0) this.#save();
    this.#emit();
  }
  #ended() {
    if (this.place) { store.markListened(this.place.id); store.savePosition(this.place.id, 0); }
    this.#emit({ ended: true });
  }
  #save() { if (this.place && this.engine) store.savePosition(this.place.id, this.time); }
  #emit(detail = {}) { this.dispatchEvent(new CustomEvent('change', { detail })); }

  #mediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    ms.setActionHandler('play', () => this.play());
    ms.setActionHandler('pause', () => this.pause());
    ms.setActionHandler('seekbackward', () => this.seek(Math.max(0, this.time - 15)));
    ms.setActionHandler('seekforward', () => this.seek(this.time + 15));
  }
  #updateMetadata() {
    if (!('mediaSession' in navigator) || !this.place) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: this.place.name, artist: 'ורשה · מדריך קולי', album: this.place.localName,
      artwork: [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }],
    });
  }
  /** Lets the app wire lock-screen next/previous to its own navigation. */
  onTrackSkip(prev, next) {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.setActionHandler('previoustrack', prev);
    navigator.mediaSession.setActionHandler('nexttrack', next);
  }
}
