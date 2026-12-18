// Small, failure-tolerant wrapper around localStorage (per-device state only).
const KEY = 'wg.v1';

function read() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function write(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode / full */ }
}

const state = Object.assign({ listened: [], positions: {}, rate: 1, day: null, offline: {} }, read());

export const store = {
  get day() { return state.day; },
  set day(v) { state.day = v; write(state); },

  get rate() { return state.rate; },
  set rate(v) { state.rate = v; write(state); },

  isListened(id) { return state.listened.includes(id); },
  markListened(id) {
    if (!state.listened.includes(id)) { state.listened.push(id); write(state); }
  },

  position(id) { return state.positions[id] || 0; },
  savePosition(id, sec) {
    state.positions[id] = Math.max(0, Math.floor(sec));
    write(state);
  },

  offline() { return state.offline; },
  setOffline(key, value) { state.offline[key] = value; write(state); },
};
