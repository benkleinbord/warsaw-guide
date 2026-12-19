// DOM views: day chips, list (timeline), bottom sheet with player.
import { store } from './store.js';
import { fmtTime, durationOf, kindNote } from './data.js';
import { distance, formatDistance } from './geo.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class DayChips {
  constructor(guide, onPick) {
    this.el = $('days');
    this.el.innerHTML = guide.days.map((d) => `<button class="chip" data-day="${esc(d.id)}" aria-pressed="false">${esc(d.label)}</button>`).join('');
    this.el.addEventListener('click', (e) => { const b = e.target.closest('[data-day]'); if (b) onPick(b.dataset.day); });
  }
  set(dayId) {
    this.el.querySelectorAll('.chip').forEach((b) => {
      const on = b.dataset.day === dayId;
      b.setAttribute('aria-pressed', String(on));
      if (on) b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    });
  }
}

export class ListView {
  constructor(guide, onSelect) {
    this.guide = guide;
    this.el = $('list');
    this.el.addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) onSelect(b.dataset.id); });
  }
  render(dayId, activeId, me) {
    const day = this.guide.day(dayId);
    const places = this.guide.ofDay(dayId);
    const total = places.reduce((s, p) => s + durationOf(p), 0);
    const done = places.filter((p) => store.isListened(p.id)).length;
    this.el.innerHTML = `
      <div class="list-head">
        <h2>${esc(day.title || day.label)}</h2>
        <div class="meta">${places.length} תחנות · ${Math.round(total / 60)} דק׳ האזנה · שמעתם ${done}</div>
      </div>
      ${places.map((p) => {
        const cls = ['stop', p.id === activeId && 'active', store.isListened(p.id) && 'done'].filter(Boolean).join(' ');
        const dist = me ? `<span class="stop-dist">${formatDistance(distance(me, p))}</span>` : '';
        return `<button class="${cls}" data-id="${esc(p.id)}">
          <span class="rail"><span class="num">${store.isListened(p.id) ? '✓' : p.order}</span><span class="ln"></span></span>
          <span class="stop-body"><span><span class="stop-name">${esc(p.name)}</span><br>
          <span class="stop-meta"><bdi dir="ltr">${esc(p.localName || '')}</bdi>${p.script ? ` · ${fmtTime(durationOf(p))}` : ` · <span class="tag ${esc(p.category)}">${esc(kindNote(p))}</span>`}</span></span>${dist}</span>
        </button>`;
      }).join('')}`;
  }
}

export class Sheet {
  constructor(app, player) {
    this.app = app;
    this.player = player;
    this.root = document.getElementById('app');
    this.el = $('sheet');
    this.seek = $('pSeek');
    this.dragging = false;

    $('pPlay').addEventListener('click', () => player.toggle());
    $('pSpeed').addEventListener('click', () => player.cycleRate());
    $('btnClose').addEventListener('click', () => app.closeSheet());
    $('sheetHandle').addEventListener('click', () => app.closeSheet());
    $('btnPrev').addEventListener('click', () => app.step(-1));
    $('btnNext').addEventListener('click', () => app.step(1));
    $('btnShare').addEventListener('click', () => app.share());

    this.seek.addEventListener('input', () => { this.dragging = true; this.#paintSeek(); $('pCur').textContent = fmtTime(this.#seekSec()); });
    this.seek.addEventListener('change', () => { player.seek(this.#seekSec()); this.dragging = false; });
    player.addEventListener('change', () => this.update());
    this.#swipeToClose();
  }

  get height() { return this.el.getBoundingClientRect().height; }

  show(place) {
    $('sBadge').textContent = place.order;
    $('sName').textContent = place.name;
    $('sSub').innerHTML = `<bdi dir="ltr">${esc(place.localName || '')}</bdi>${place.script ? ` · ${fmtTime(durationOf(place))} דק׳ האזנה` : ''}`;
    $('sSummary').textContent = place.summary;
    $('player').dataset.note = place.script ? 'אין עדיין הקלטה לתחנה הזו' : `${kindNote(place)} · אין הקלטה, רק הסיכום`;
    this.el.querySelector('.script').hidden = !place.script;
    $('sScript').innerHTML = place.script.split(/\n\n+/).map((t, i) => `<p data-i="${i}">${esc(t)}</p>`).join('');
    $('btnNav').href = `https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lng}&travelmode=walking`;
    $('btnPrev').disabled = !this.app.guide.neighbour(place.id, -1);
    $('btnNext').disabled = !this.app.guide.neighbour(place.id, 1);
    this.el.querySelector('.sheet-scroll').scrollTop = 0;
    this.el.setAttribute('aria-hidden', 'false');
    this.root.classList.add('sheet-open');
    this.update();
  }
  hide() { this.root.classList.remove('sheet-open'); this.el.setAttribute('aria-hidden', 'true'); }

  update() {
    const p = this.player;
    $('player').classList.toggle('playing', p.playing);
    $('player').classList.toggle('empty', !!p.place && !p.engine && p.place.id === this.app.activeId && this.app.loaded);
    $('pPlay').setAttribute('aria-label', p.playing ? 'השהה' : 'נגן');
    $('pSpeed').textContent = `${p.rate}×`;
    $('pMode').textContent = p.mode === 'speech' ? 'קריינות הטלפון' : '';
    if (!this.dragging) {
      const d = p.duration || 0;
      this.seek.value = d ? Math.round((p.time / d) * 1000) : 0;
      $('pCur').textContent = fmtTime(p.time);
      $('pDur').textContent = d ? fmtTime(d) : '--:--';
      this.#paintSeek();
    }
    const para = p.paragraph;
    this.el.querySelectorAll('#sScript p').forEach((el) => el.classList.toggle('now', para !== null && Number(el.dataset.i) === para));
  }

  #seekSec() { return (this.seek.value / 1000) * (this.player.duration || 0); }
  #paintSeek() { this.seek.style.setProperty('--p', `${this.seek.value / 10}%`); }

  #swipeToClose() {
    let y0 = null;
    const handle = this.el.querySelector('.sheet-head');
    const start = (e) => { y0 = e.touches[0].clientY; };
    const end = (e) => { if (y0 !== null && e.changedTouches[0].clientY - y0 > 70) this.app.closeSheet(); y0 = null; };
    [$('sheetHandle'), handle].forEach((el) => { el.addEventListener('touchstart', start, { passive: true }); el.addEventListener('touchend', end); });
  }
}
