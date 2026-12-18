// App composition root: wires data, map, list, sheet, player, walk mode and offline.
import { loadGuide } from './data.js';
import { store } from './store.js';
import { locator, distance } from './geo.js';
import { Player } from './player.js';
import { MapView } from './mapview.js';
import { DayChips, ListView, Sheet } from './views.js';
import { WalkMode } from './walk.js';
import { OfflinePanel, registerSW } from './offline.js';

const $ = (id) => document.getElementById(id);

class App {
  view = 'map'; day = null; activeId = null; me = null; #toastT = 0;

  async init() {
    this.guide = await loadGuide();
    this.root = $('app');
    this.player = new Player();
    this.map = new MapView($('map'), this.guide, { onSelect: (id) => this.select(id) });
    this.chips = new DayChips(this.guide, (d) => this.setDay(d));
    this.list = new ListView(this.guide, (id) => this.select(id));
    this.sheet = new Sheet(this, this.player);
    this.walk = new WalkMode(this, this.player);
    this.offline = new OfflinePanel(this);

    this.player.onTrackSkip(() => this.step(-1), () => this.step(1));
    this.player.addEventListener('change', (e) => { if (e.detail.ended) this.#refreshMarks(); });

    $('btnView').addEventListener('click', () => this.setView(this.view === 'map' ? 'list' : 'map'));
    $('btnLocate').addEventListener('click', () => this.locate());
    $('btnWalk').addEventListener('click', () => this.walk.start());
    window.addEventListener('hashchange', () => this.#fromHash());

    const fromHash = this.guide.get(decodeURIComponent(location.hash.slice(1)));
    this.setDay(fromHash?.day || store.day || this.guide.defaultDay(), { fit: !fromHash });
    if (fromHash) this.select(fromHash.id);
    registerSW();
  }

  setDay(dayId, { fit = true } = {}) {
    if (!this.guide.day(dayId)) dayId = this.guide.days[0].id;
    this.day = dayId;
    store.day = dayId;
    this.chips.set(dayId);
    this.map.showDay(dayId, { fit });
    if (this.activeId && this.guide.get(this.activeId)?.day === dayId) this.map.setActive(this.activeId);
    this.list.render(dayId, this.activeId, this.me);
  }

  setView(v) {
    this.view = v;
    this.root.classList.toggle('view-list', v === 'list');
    $('btnView').setAttribute('aria-label', v === 'list' ? 'תצוגת מפה' : 'תצוגת רשימה');
    if (v === 'map') requestAnimationFrame(() => this.map.invalidate());
    else this.list.render(this.day, this.activeId, this.me);
  }

  async select(id, { openSheet = true } = {}) {
    const p = this.guide.get(id);
    if (!p) return;
    if (p.day !== this.day) this.setDay(p.day, { fit: false });
    this.activeId = id;
    history.replaceState(null, '', `#${encodeURIComponent(id)}`);
    if (openSheet) this.sheet.show(p);
    this.map.focus(p, openSheet ? this.sheet.height : 0);
    this.list.render(this.day, id, this.me);
    this.loaded = false;
    await this.player.load(p);
    this.loaded = true;
    this.sheet.update();
  }

  step(dir) {
    const n = this.activeId && this.guide.neighbour(this.activeId, dir);
    if (!n) return;
    const wasPlaying = this.player.playing;
    this.select(n.id).then(() => { if (wasPlaying) this.player.play(); });
  }

  closeSheet() {
    this.sheet.hide();
    history.replaceState(null, '', location.pathname + location.search);
  }

  locate() {
    if (!locator.supported) { this.toast('הדפדפן לא תומך במיקום'); return; }
    $('btnLocate').classList.add('on');
    let first = true;
    this.#unsubLoc?.();
    this.#unsubLoc = locator.subscribe((pos, err) => {
      if (err) { this.toast(err.code === 1 ? 'צריך לאשר גישה למיקום' : 'לא הצלחתי למצוא מיקום'); $('btnLocate').classList.remove('on'); return; }
      this.me = pos;
      this.map.setMe(pos);
      if (this.view === 'list') this.list.render(this.day, this.activeId, pos);
      if (first) {
        first = false;
        const nearest = this.guide.places.map((p) => ({ p, d: distance(pos, p) })).sort((a, b) => a.d - b.d)[0];
        if (nearest && nearest.d < 3000) {
          this.toast(`הכי קרוב אליכם: ${nearest.p.name}`);
          if (nearest.p.day !== this.day) this.setDay(nearest.p.day, { fit: false });
        }
        this.map.panToMe(pos);
      }
    });
  }
  #unsubLoc = null;

  async share() {
    const p = this.guide.get(this.activeId);
    if (!p) return;
    const url = `${location.origin}${location.pathname}#${encodeURIComponent(p.id)}`;
    const text = `${p.name} · מדריך קולי ורשה`;
    if (navigator.share) { try { await navigator.share({ title: text, text, url }); return; } catch { /* cancelled */ } }
    window.open(`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`, '_blank', 'noopener');
  }

  toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(this.#toastT);
    this.#toastT = setTimeout(() => t.classList.remove('show'), 3200);
  }

  #fromHash() {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id && id !== this.activeId && this.guide.get(id)) this.select(id);
  }
  #refreshMarks() { this.map.setActive(this.activeId); this.list.render(this.day, this.activeId, this.me); }
}

new App().init().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML('beforeend', '<p style="position:fixed;inset:auto 16px 16px;background:#fff;padding:12px;border-radius:12px;z-index:9999">לא הצלחתי לטעון את המדריך. בדקו חיבור ונסו לרענן.</p>');
});
