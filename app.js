/* =====================================================================
   Apple DJ — free, local, AI-assisted personal radio DJ
   No backend. No Apple developer credentials. Everything stored locally.
   ===================================================================== */
(() => {
'use strict';

/* ------------------------------------------------------------------ utils */
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rnd = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { const x = a.slice(); for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; };
const keyOf = t => ((t.title || '') + '|' + (t.artist || '')).toLowerCase().replace(/\s+/g, ' ').trim();
const yearOf = v => { const y = parseInt(String(v || '').slice(0, 4), 10); return y > 1900 && y < 2100 ? y : null; };
const dayKey = ts => { const d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const fmtK = n => n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace('.0', '') + 'k' : String(n);

const audio = document.getElementById('audio');

/* ------------------------------------------------------------------ toast */
function toast(msg, opts = {}) {
  const root = $('#toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast' + (opts.kind ? ' ' + opts.kind : '');
  el.textContent = msg;
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => {
    el.classList.remove('in');
    setTimeout(() => el.remove(), 300);
  }, opts.ms || 2800);
}

/* ------------------------------------------------------------------ modal */
function openModal(html, { onMount } = {}) {
  const root = $('#modal-root');
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `<div class="modal-sheet" role="dialog" aria-modal="true">${html}</div>`;
  root.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('in'));

  const onKey = e => { if (e.key === 'Escape') close(); };
  function close() {
    wrap.classList.remove('in');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => wrap.remove(), 280);
  }
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', e => {
    if (e.target === wrap || (e.target.closest && e.target.closest('[data-close]'))) close();
  });
  const sheet = wrap.querySelector('.modal-sheet');
  if (onMount) onMount(sheet, close);
  return { sheet, close };
}

const sheetHead = title =>
  `<div class="sheet-head"><h2>${esc(title)}</h2>
   <button class="icon-btn" data-close aria-label="Close"><svg class="icon"><use href="#i-x"/></svg></button></div>`;

function confirmModal(title, body, confirmLabel, onConfirm) {
  openModal(
    `${sheetHead(title)}
     <div class="modal-body"><p>${body}</p></div>
     <div class="sheet-actions">
       <button class="btn ghost" data-close>Cancel</button>
       <button class="btn primary" id="cfmYes">${esc(confirmLabel)}</button>
     </div>`,
    { onMount(sheet, close) { sheet.querySelector('#cfmYes').addEventListener('click', () => { close(); onConfirm(); }); } }
  );
}

/* ------------------------------------------------------------------ settings */
const SETTINGS_KEY = 'appledj.settings.v1';
const DEFAULT_SETTINGS = {
  accent: '#fa2d48',
  bg: 0.9,
  reduceMotion: false,
  djOn: true,
  personality: 'warm',
  voice: '',
  commentary: 'every',
  rate: 1,
  pitch: 1,
  volume: 1,
  speakBefore: true,
  autoplay: false,
  discovery: 55,
  genres: []
};
let settings = { ...DEFAULT_SETTINGS };

function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    settings = { ...DEFAULT_SETTINGS, ...raw };
    if (!Array.isArray(settings.genres)) settings.genres = [];
  } catch (e) { settings = { ...DEFAULT_SETTINGS }; }
}
function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
}

function hexToRgb(hex) {
  let h = String(hex || '').replace('#', '').trim();
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) h = 'fa2d48';
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}

function applyAppearance() {
  const { r, g, b } = hexToRgb(settings.accent);
  const root = document.documentElement.style;
  root.setProperty('--accent', '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join(''));
  root.setProperty('--accent-soft', `rgba(${r},${g},${b},0.16)`);
  root.setProperty('--accent-line', `rgba(${r},${g},${b},0.42)`);
  root.setProperty('--accent-glow', `rgba(${r},${g},${b},0.5)`);
  root.setProperty('--bg-intensity', String(settings.bg));
  document.documentElement.dataset.reduceMotion = settings.reduceMotion ? 'true' : 'false';
}

/* ------------------------------------------------------------------ storage */
const DB_NAME = 'appledj';
const DB_VER = 1;
const LS_TRACKS = 'appledj.tracks.v1';
const LS_EVENTS = 'appledj.events.v1';

const Store = {
  mode: 'idb',
  db: null,

  async init() {
    try {
      this.db = await new Promise((res, rej) => {
        const req = indexedDB.open(DB_NAME, DB_VER);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains('tracks')) d.createObjectStore('tracks', { keyPath: 'id' });
          if (!d.objectStoreNames.contains('events')) {
            const s = d.createObjectStore('events', { keyPath: 'id', autoIncrement: true });
            s.createIndex('ts', 'ts');
          }
        };
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error || new Error('idb'));
        req.onblocked = () => rej(new Error('blocked'));
      });
      this.mode = 'idb';
    } catch (e) {
      console.warn('IndexedDB unavailable — falling back to localStorage.', e);
      this.mode = 'ls';
    }
  },

  _ls(k) { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { return []; } },
  _lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('Local storage is full.', { kind: 'error' }); } },

  async getTracks() {
    if (this.mode === 'idb') return await txAll(this.db, 'tracks');
    return this._ls(LS_TRACKS);
  },
  async putTracks(list) {
    if (!list || !list.length) return;
    if (this.mode === 'idb') return txPutMany(this.db, 'tracks', list);
    const cur = this._ls(LS_TRACKS);
    const map = new Map(cur.map(t => [t.id, t]));
    list.forEach(t => map.set(t.id, t));
    this._lsSet(LS_TRACKS, [...map.values()]);
  },
  async deleteTrack(id) {
    if (this.mode === 'idb') return txReq(this.db, 'tracks', 'readwrite', s => s.delete(id));
    this._lsSet(LS_TRACKS, this._ls(LS_TRACKS).filter(t => t.id !== id));
  },
  async clearTracks() {
    if (this.mode === 'idb') return txReq(this.db, 'tracks', 'readwrite', s => s.clear());
    this._lsSet(LS_TRACKS, []);
  },
  async getEvents() {
    if (this.mode === 'idb') return await txAll(this.db, 'events');
    return this._ls(LS_EVENTS);
  },
  async addEvent(e) {
    if (this.mode === 'idb') return txReq(this.db, 'events', 'readwrite', s => s.add(e));
    const a = this._ls(LS_EVENTS);
    a.push(e);
    this._lsSet(LS_EVENTS, a.slice(-6000));
  },
  async clearEvents() {
    if (this.mode === 'idb') return txReq(this.db, 'events', 'readwrite', s => s.clear());
    this._lsSet(LS_EVENTS, []);
  }
};

function txAll(db, store) {
  return new Promise((res, rej) => {
    const t = db.transaction(store, 'readonly');
    const r = t.objectStore(store).getAll();
    r.onsuccess = () => res(r.result || []);
    r.onerror = () => rej(r.error);
  });
}
function txReq(db, store, mode, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    fn(t.objectStore(store));
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
function txPutMany(db, store, list) {
  return new Promise((res, rej) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    list.forEach(x => s.put(x));
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}

/* ------------------------------------------------------------------ state */
const state = {
  tracks: [],
  events: [],
  remotePool: [],
  queue: [],
  mode: 'mydj',
  mood: null,
  genre: null,
  filter: 'all',
  sort: 'added',
  search: '',
  libLimit: 40,
  discovery: { kind: 'similar', results: [] },
  audioTrackId: null,
  commentCount: 0,
  lastCommentary: '',
  playing: false
};
let profile = null;

/* ------------------------------------------------------------------ constants */
const MODES = [
  { id: 'mydj',      label: 'My DJ',          icon: 'heart',    desc: 'Learns from your library' },
  { id: 'discovery', label: 'Discovery',      icon: 'sparkles', desc: 'Finds artists you don’t know yet' },
  { id: 'deepcuts',  label: 'Deep Cuts',      icon: 'music',    desc: 'Lesser-known songs from artists you love' },
  { id: 'nostalgia', label: 'Nostalgia',      icon: 'wave',     desc: 'Older music from your taste' },
  { id: 'mood',      label: 'Mood Mix',       icon: 'compass',  desc: 'Music for the moment' },
  { id: 'genre',     label: 'Genre Explorer', icon: 'library',  desc: 'New genres, gently introduced' },
  { id: 'surprise',  label: 'Surprise Me',    icon: 'shuffle',  desc: 'A left-field personalised pick' }
];

const MOODS = [
  { id: 'energetic',  label: 'Energetic',  terms: 'upbeat dance pop',        genres: ['Dance','Pop','Electronic','Hip-Hop/Rap','Rock'] },
  { id: 'chill',      label: 'Chill',      terms: 'chill indie',             genres: ['Alternative','Indie Rock','R&B/Soul','Ambient','Downtempo'] },
  { id: 'focus',      label: 'Focus',      terms: 'instrumental ambient',    genres: ['Ambient','Electronic','Classical','Instrumental'] },
  { id: 'melancholy', label: 'Melancholy', terms: 'melancholy indie folk',   genres: ['Alternative','Indie Rock','Singer/Songwriter','Folk'] },
  { id: 'romantic',   label: 'Romantic',   terms: 'romantic soul',           genres: ['R&B/Soul','Soul','Pop','Jazz'] },
  { id: 'party',      label: 'Party',      terms: 'party hits',              genres: ['Dance','Hip-Hop/Rap','Pop','Electronic'] },
  { id: 'latenight',  label: 'Late night', terms: 'late night r&b',          genres: ['R&B/Soul','Electronic','Hip-Hop/Rap','Downtempo'] },
  { id: 'workout',    label: 'Workout',    terms: 'workout energy',          genres: ['Hip-Hop/Rap','Rock','Electronic','Dance'] }
];

const GENRE_TERMS = [
  { label: 'Jazz', term: 'jazz' },
  { label: 'Classical', term: 'classical piano' },
  { label: 'Soul', term: 'soul' },
  { label: 'Electronic', term: 'electronic' },
  { label: 'Hip-Hop', term: 'hip hop' },
  { label: 'Indie', term: 'indie' },
  { label: 'Folk', term: 'folk acoustic' },
  { label: 'Metal', term: 'metal' },
  { label: 'Afrobeat', term: 'afrobeat' },
  { label: 'Bossa Nova', term: 'bossa nova' },
  { label: 'Ambient', term: 'ambient' },
  { label: 'Punk', term: 'punk' },
  { label: 'Country', term: 'country' },
  { label: 'Reggae', term: 'reggae' },
  { label: 'Funk', term: 'funk' },
  { label: 'Blues', term: 'blues' }
];

const STARTER_SEEDS = [
  ['Blinding Lights', 'The Weeknd'],
  ['Dreams', 'Fleetwood Mac'],
  ['Redbone', 'Childish Gambino'],
  ['Alright', 'Kendrick Lamar'],
  ['Sunflower', 'Post Malone'],
  ['Motion Sickness', 'Phoebe Bridgers'],
  ['Everlong', 'Foo Fighters'],
  ['Nights', 'Frank Ocean'],
  ['Time', 'Pink Floyd'],
  ['bad guy', 'Billie Eilish'],
  ['Electric Feel', 'MGMT'],
  ['Paper Planes', 'M.I.A.'],
  ['Tadow', 'Masego'],
  ['Seigfried', 'Frank Ocean']
];

const PERSONALITY_LINES = {
  warm: {
    open: ['Here’s something I picked for you.', 'This one felt right.', 'I’ve been saving this one.', 'Let’s stay close to your sound.'],
    close: ['Enjoy.', 'Let it play.', 'Hope this lands.', 'Take your time with it.'],
  },
  hype: {
    open: ['Alright, let’s go.', 'Next up, no filler.', 'Turn this one up.', 'Keep it moving.'],
    close: ['Here we go.', 'Don’t skip this one.', 'Let’s run it.', 'Energy stays high.'],
  },
  chill: {
    open: ['Easy now.', 'Take it down a notch.', 'Settle in for this one.', 'Low and slow.'],
    close: ['No rush.', 'Just let it ride.', 'Breathe.', 'Stay here a while.'],
  },
  cerebral: {
    open: ['Here’s a considered pick.', 'A thread worth pulling.', 'Something with a little depth.', 'A deliberate turn here.'],
    close: ['Listen for the details.', 'Worth a second listen.', 'Filed under: good.', 'Notice the production.'],
  },
  minimal: {
    open: [''], close: ['']
  }
};

/* ------------------------------------------------------------------ profile */
function buildProfile() {
  const artist = {}, genre = {}, years = [];
  state.tracks.forEach(t => {
    let w = 0.6;
    if (t.liked) w += 2.2;
    if (t.disliked) w -= 3;
    w += Math.min(t.plays || 0, 8) * 0.55;
    w += Math.min(t.opens || 0, 5) * 0.2;
    w -= Math.min(t.skips || 0, 5) * 0.5;
    if (w > 0.05) {
      if (t.artist) artist[t.artist] = (artist[t.artist] || 0) + w;
      if (t.genre) genre[t.genre] = (genre[t.genre] || 0) + w;
    }
    if (t.year) years.push(t.year);
  });
  const norm = o => {
    const vals = Object.values(o);
    const max = vals.length ? Math.max(...vals) : 1;
    const out = {};
    for (const k in o) out[k] = o[k] / (max || 1);
    return out;
  };
  const artistN = norm(artist), genreN = norm(genre);
  const avgYear = years.length ? Math.round(years.reduce((a, b) => a + b, 0) / years.length) : null;
  const topArtists = Object.entries(artistN).sort((a, b) => b[1] - a[1]);
  const topGenres = Object.entries(genreN).sort((a, b) => b[1] - a[1]);
  profile = { artist: artistN, genre: genreN, avgYear, topArtists, topGenres };
  return profile;
}

function isKnown(track) {
  if (!track) return false;
  if (state.tracks.some(t => t.id === track.id)) return true;
  const k = keyOf(track);
  return state.tracks.some(t => keyOf(t) === k);
}

function findTrack(id) {
  return state.tracks.find(t => t.id === id) || state.remotePool.find(t => t.id === id) || null;
}

/* ------------------------------------------------------------------ scoring */
function moodBoost(track) {
  if (!state.mood) return 0;
  const m = MOODS.find(x => x.id === state.mood);
  if (!m) return 0;
  let s = 0;
  if (track.genre && m.genres.includes(track.genre)) s += 1;
  if (track.genre && m.genres.some(g => String(track.genre).toLowerCase().includes(g.toLowerCase()))) s += 0.4;
  return s;
}

function scoreTrack(track, mode) {
  if (!profile) buildProfile();
  const p = profile;
  const aA = p.artist[track.artist] || 0;
  const gA = p.genre[track.genre] || 0;
  const disc = clamp(settings.discovery / 100, 0, 1);
  const plays = track.plays || 0;

  let score = 0.5 + aA * 2.4 + gA * 1.1;
  if (settings.genres.includes(track.genre)) score += 0.55;
  if (track.liked) score += 0.9;
  if (track.disliked) score -= 6;
  score -= Math.min(plays, 10) * 0.12 * (1 - disc);
  if (!track.played) score += disc * 0.9;

  switch (mode) {
    case 'mydj':
      score += aA * 1.2 + gA * 0.4;
      score -= plays * 0.05;
      if (track.liked) score += 0.6;
      break;
    case 'discovery':
      score += (1 - aA) * 2.0 - Math.max(0, aA - 0.55) * 3.0;
      score -= plays * 0.7;
      if (!track.played) score += 0.8;
      break;
    case 'deepcuts':
      score += aA * 2.0 - Math.max(0, plays - 1) * 1.1;
      if (plays === 0) score += 0.4;
      break;
    case 'nostalgia': {
      const y = track.year || 1990;
      score += clamp((2020 - y) / 30, 0, 1) * 2.0;
      if (y > 2016) score -= 1.3;
      break;
    }
    case 'mood':
      score += moodBoost(track) * 2.2;
      break;
    case 'genre': {
      const topTwo = p.topGenres.slice(0, 2).map(x => x[0]);
      if (track.genre && topTwo.includes(track.genre)) score -= 1.4; else score += 0.8;
      if (state.genre && track.genre === state.genre) score += 1.6;
      break;
    }
    case 'surprise':
      score = 1 + Math.random() * 3 + aA * 0.8 + gA * 0.5;
      break;
  }
  if (state.mode === 'mood' && state.mood) score += moodBoost(track) * 1.2;
  score += Math.random() * 0.5;
  return score;
}

function pickTrack(mode, usedIds, extraPool) {
  let pool = state.tracks.filter(t => !t.disliked || state.tracks.length < 3);
  if (extraPool && extraPool.length) {
    const known = new Set(state.tracks.map(keyOf));
    pool = pool.concat(extraPool.filter(t => !known.has(keyOf(t))));
  }
  pool = pool.filter(t => !usedIds.has(t.id));
  if (!pool.length) return null;

  const scored = pool.map(t => ({ t, s: scoreTrack(t, mode) })).sort((a, b) => b.s - a.s);
  const top = scored.slice(0, Math.min(10, scored.length));
  const min = Math.min(...top.map(x => x.s));
  const weights = top.map(x => Math.pow(Math.max(0.05, x.s - min + 0.25), 1.6));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < top.length; i++) {
    r -= weights[i];
    if (r <= 0) return top[i].t;
  }
  return top[0].t;
}

function reasonFor(track, mode, prevGenre) {
  const inLib = state.tracks.some(t => t.id === track.id) ||
                state.tracks.some(t => keyOf(t) === keyOf(track));
  const p = profile || buildProfile();
  const aA = p.artist[track.artist] || 0;
  const shift = (prevGenre && track.genre && track.genre !== prevGenre) ? `into ${track.genre}` : null;

  if (!inLib) return { kind: 'discovery', text: 'New to your library', shift };
  switch (mode) {
    case 'deepcuts':  return { kind: 'deep', text: `Deep cut · ${track.artist}`, shift };
    case 'nostalgia': return { kind: 'nostalgia', text: track.year ? `From ${track.year}` : 'Older favourite', shift };
    case 'genre':     return { kind: 'genre', text: track.genre ? `${track.genre} detour` : 'Genre detour', shift };
    case 'mood':      return { kind: 'mood', text: state.mood ? `${MOODS.find(m => m.id === state.mood)?.label || ''} mood` : 'Mood mix', shift };
    case 'surprise':  return { kind: 'surprise', text: 'Left-field pick', shift };
    case 'discovery': return aA < 0.4
      ? { kind: 'discovery', text: 'New artist for you', shift }
      : { kind: 'familiar', text: 'A step sideways', shift };
    default:
      return { kind: 'familiar', text: track.liked ? 'You liked this' : (aA > 0.6 ? `More ${track.artist}` : 'On your wavelength'), shift };
  }
}

function whyText(item) {
  if (!item) return '';
  const t = item.track, r = item.reason || {};
  const plays = t.plays || 0;
  switch (r.kind) {
    case 'discovery': return `New territory — ${t.genre || 'no genre tag'}${t.year ? ', ' + t.year : ''}.`;
    case 'deep':      return `You know ${t.artist}; this one is further down the track list.`;
    case 'nostalgia': return `${t.year || 'Older'} — pulled from your softer spot for older records.`;
    case 'genre':     return `A deliberate detour to widen your genre map.`;
    case 'mood':      return `Matched to the ${state.mood ? MOODS.find(m => m.id === state.mood)?.label.toLowerCase() : ''} mood you picked.`;
    case 'surprise':  return `No plan here, just a personalised roll of the dice.`;
    case 'picked':    return `You chose this one.`;
    case 'familiar':
      return plays > 0
        ? `You’ve played ${t.artist} ${plays} time${plays === 1 ? '' : 's'}, so this sits close to your taste.`
        : `Sits close to artists you keep coming back to.`;
    default:          return `Because ${t.artist} fits your profile.`;
  }
}

/* ------------------------------------------------------------------ queue */
function buildQueue(count = 9) {
  buildProfile();
  const used = new Set();
  const q = [];
  const remote = (state.mode === 'discovery' || state.mode === 'surprise' || state.mode === 'genre')
    ? state.remotePool : [];
  let prevGenre = null;
  for (let i = 0; i < count; i++) {
    const t = pickTrack(state.mode, used, remote);
    if (!t) break;
    used.add(t.id);
    q.push({ track: t, reason: reasonFor(t, state.mode, prevGenre) });
    prevGenre = t.genre || prevGenre;
  }
  return q;
}

function refillQueue(target = 9) {
  if (!state.queue.length) { state.queue = buildQueue(target); return; }
  const used = new Set(state.queue.map(q => q.track.id));
  const remote = (state.mode === 'discovery' || state.mode === 'surprise' || state.mode === 'genre')
    ? state.remotePool : [];
  let prevGenre = state.queue[state.queue.length - 1].track.genre;
  while (state.queue.length < target) {
    const t = pickTrack(state.mode, used, remote);
    if (!t) break;
    used.add(t.id);
    state.queue.push({ track: t, reason: reasonFor(t, state.mode, prevGenre) });
    prevGenre = t.genre || prevGenre;
  }
}

function initQueue() {
  state.queue = buildQueue(9);
}

/* ------------------------------------------------------------------ speech */
let voices = [];
let speaking = false;

function loadVoices() {
  try {
    voices = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
  } catch (e) { voices = []; }
  renderVoiceSelect();
}
function voiceSupported() {
  return 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function';
}
/* Pick the most natural-sounding voice available when the user hasn't chosen one.
   Browsers expose many robotic legacy voices; these name fragments usually mark better ones. */
const PREFERRED_VOICE_HINTS = ['natural', 'premium', 'enhanced', 'neural', 'google uk english', 'samantha', 'daniel', 'karen', 'serena', 'google us english'];
function bestVoice() {
  const english = voices.filter(v => /^en/i.test(v.lang));
  const pool = english.length ? english : voices;
  for (const hint of PREFERRED_VOICE_HINTS) {
    const hit = pool.find(v => v.name.toLowerCase().includes(hint));
    if (hit) return hit;
  }
  return pool.find(v => v.default) || pool[0] || null;
}

/* Lower the music while the presenter talks, then restore it. */
const DUCKED_VOLUME = 0.25;
let duckedFrom = null;
function duckMusic(on) {
  try {
    if (on) {
      if (duckedFrom === null) duckedFrom = audio.volume;
      audio.volume = DUCKED_VOLUME;
    } else if (duckedFrom !== null) {
      audio.volume = duckedFrom;
      duckedFrom = null;
    }
  } catch (e) {}
}

function speak(text, { onend, onstart } = {}) {
  if (!voiceSupported() || !text) return false;
  try {
    /* Cancel anything still queued, but only if the synth is actually busy. */
    if (window.speechSynthesis.speaking || window.speechSynthesis.pending) window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const chosen = voices.find(x => x.voiceURI === settings.voice) || bestVoice();
    if (chosen) { u.voice = chosen; u.lang = chosen.lang; }
    u.rate = clamp(settings.rate, 0.5, 2);
    u.pitch = clamp(settings.pitch, 0.5, 2);
    u.volume = clamp(settings.volume, 0, 1);

    /* finish() runs once the speech has really ended or failed.
       An utterance cut off by a newer one ('interrupted'/'canceled') must NOT
       fire onend, or the follow-up action (e.g. starting the music) runs twice. */
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      speaking = false;
      orbTalking(false);
      duckMusic(false);
      if (onend) onend();
    };
    u.onstart = () => { speaking = true; orbTalking(true); duckMusic(true); if (onstart) onstart(); };
    u.onend = finish;
    u.onerror = (e) => {
      const benign = e && (e.error === 'interrupted' || e.error === 'canceled');
      if (benign) {
        if (!speechSynthesis.speaking) { speaking = false; orbTalking(false); duckMusic(false); }
        finished = true; /* superseded, so don't run the follow-up */
        return;
      }
      finish();
    };
    /* Short delay: Chrome drops or garbles an utterance queued straight after cancel(). */
    setTimeout(() => {
      try { window.speechSynthesis.speak(u); } catch (e) { finish(); }
    }, 45);
    return true;
  } catch (e) { return false; }
}
function orbTalking(on) {
  const orb = $('#orbArt');
  if (!orb) return;
  orb.classList.toggle('talking', !!on && !settings.reduceMotion);
}

/* ------------------------------------------------------------------ DJ script */
function djScript(item) {
  if (!item) return '';
  const t = item.track;
  const r = item.reason || {};
  const L = PERSONALITY_LINES[settings.personality] || PERSONALITY_LINES.warm;

  if (settings.personality === 'minimal') return `${t.title} — ${t.artist}.`;

  const bits = [];
  const open = rnd(L.open);
  if (open) bits.push(open);

  switch (r.kind) {
    case 'discovery':
      bits.push(`Meet ${t.artist}${t.genre ? ', ' + t.genre : ''}${t.year ? ', from ' + t.year : ''}.`);
      break;
    case 'deep':
      bits.push(`A deep cut from ${t.artist}: ${t.title}.`);
      break;
    case 'nostalgia':
      bits.push(`Taking it back to ${t.year || 'the old days'} with ${t.artist}.`);
      break;
    case 'genre':
      bits.push(`Switching lanes into ${t.genre || 'something new'} — ${t.artist}, ${t.title}.`);
      break;
    case 'mood':
      bits.push(`This is ${t.artist} — ${t.title}${state.mood ? ', for a ' + (MOODS.find(m => m.id === state.mood)?.label || '').toLowerCase() + ' mood' : ''}.`);
      break;
    case 'surprise':
      bits.push(`No plan here — just ${t.artist} with ${t.title}.`);
      break;
    case 'picked':
      bits.push(`You called this one: ${t.title} by ${t.artist}.`);
      break;
    default:
      bits.push(`${t.artist} — ${t.title}.`);
  }
  if (r.shift) bits.push(`That’s a shift ${r.shift}.`);
  if (r.kind === 'familiar' && t.liked) bits.push('You liked this one before.');
  const close = rnd(L.close);
  if (close) bits.push(close);
  return bits.join(' ');
}

function commentaryDue() {
  if (!settings.djOn || settings.commentary === 'off') return false;
  if (settings.commentary === 'every') return true;
  if (settings.commentary === 'two') return state.commentCount % 2 === 0;
  return Math.random() < 0.4;
}

function setCommentary(text) {
  state.lastCommentary = text;
  const el = $('#commentaryText');
  if (el) el.textContent = text;
  const time = $('#commentaryTime');
  if (time) {
    const d = new Date();
    time.textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
}

function audioIdle() {
  return !audio.src || audio.paused || audio.ended;
}

function narrate(item, { then, force = false } = {}) {
  if (!item) { if (then) then(); return; }
  const text = djScript(item);
  setCommentary(text);
  state.commentCount++;

  const canSpeak = settings.djOn && (force || commentaryDue()) && audioIdle() && voiceSupported();
  if (!canSpeak) {
    /* Music is playing, or speech is off — text only. */
    if (then) then();
    return;
  }

  /* `then` (usually "start the music") must run exactly once, and must never
     wait forever on the voice. Watchdog timers cover speech that never starts
     or never reports it ended. A newer narration cancels this one. */
  const seq = ++narrationSeq;
  let proceeded = false;
  let guard = null;
  const proceed = () => {
    if (proceeded || seq !== narrationSeq) return;
    proceeded = true;
    clearTimeout(guard);
    if (then) then();
  };
  guard = setTimeout(proceed, 4000);

  const started = speak(text, {
    onstart: () => { clearTimeout(guard); guard = setTimeout(proceed, 30000); },
    onend: proceed
  });
  if (!started) proceed();
}
let narrationSeq = 0;

/* ------------------------------------------------------------------ audio */
let audioUnlocked = false;
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQAAAAA=';

/* Browsers (notably iPhone Safari) only let an audio element start later from
   code if it was first started from a tap. Start the real player on silence
   during the tap. We don't restore or clear its source afterwards: the preview
   that follows replaces the source itself, so nothing gets cut off. */
function isSilentClip() {
  return !!audio.src && audio.src.startsWith('data:audio/wav');
}

function unlockAudio() {
  if (audioUnlocked) return;
  audioUnlocked = true;
  try {
    audio.src = SILENT;
    const p = audio.play();
    /* Only retry if the browser refused outright; an AbortError just means the
       next preview replaced the silent clip, which is expected. */
    if (p && p.catch) p.catch(err => { if (err && err.name === 'NotAllowedError') audioUnlocked = false; });
  } catch (e) { audioUnlocked = false; }
}

/* Speak the intro first when the setting asks for it and the presenter is free,
   otherwise start the music straight away. The intro never runs over playing music. */
function playWithIntro(item) {
  const t = item.track;
  if (settings.djOn && settings.speakBefore && commentaryDue() && audioIdle() && voiceSupported()) {
    narrate(item, { then: () => startPreview(t) });
  } else {
    startPreview(t);
    narrate(item);
  }
}

function startPreview(track) {
  if (!track) return;
  if (!track.previewUrl) {
    toast('No 30-second preview for this track. Use “Open in Apple Music”.', { kind: 'error' });
    return;
  }
  state.audioTrackId = track.id;
  try {
    audio.src = track.previewUrl;
    audio.currentTime = 0;
    audio.volume = 1;
    const p = audio.play();
    if (p && p.catch) {
      p.catch(() => {
        setPlaying(false);
        toast('Playback was blocked — tap play once more.', { kind: 'error' });
      });
    }
  } catch (e) {
    toast('Could not play the preview.', { kind: 'error' });
  }
}

function stopAudio() {
  try { audio.pause(); audio.currentTime = 0; } catch (e) {}
}

function setPlaying(on) {
  state.playing = !!on;
  const btn = $('#btnPlay');
  if (btn) {
    btn.innerHTML = `<svg class="icon solid"><use href="#${on ? 'i-pause' : 'i-play'}"/></svg>`;
    btn.setAttribute('aria-label', on ? 'Pause preview' : 'Play preview');
  }
  const orb = $('#orbArt');
  if (orb) orb.classList.toggle('playing', !!on);
  const badge = $('#nowBadge');
  if (badge) badge.textContent = on ? 'PLAYING' : 'UP NEXT';
}

/* ------------------------------------------------------------------ events */
async function record(type, track, extra = {}) {
  const e = {
    ts: Date.now(),
    type,
    trackId: track ? track.id : null,
    artist: track ? track.artist : null,
    title: track ? track.title : null,
    ...extra
  };
  state.events.push(e);
  if (state.events.length > 6000) state.events.splice(0, state.events.length - 6000);
  Store.addEvent(e).catch(() => {});
}

async function updateTrack(id, patch) {
  const i = state.tracks.findIndex(t => t.id === id);
  if (i < 0) return null;
  const t = { ...state.tracks[i], ...patch };
  state.tracks[i] = t;
  await Store.putTracks([t]);
  return t;
}

/* ------------------------------------------------------------------ add tracks */
async function addTrack(data, { liked = false, source = 'manual', silent = false } = {}) {
  const t = {
    id: data.id || uid(),
    title: data.title || 'Untitled',
    artist: data.artist || 'Unknown artist',
    album: data.album || '',
    genre: data.genre || '',
    year: data.year || null,
    duration: data.duration || null,
    artwork: data.artwork || '',
    previewUrl: data.previewUrl || '',
    appleUrl: data.appleUrl || '',
    source,
    addedAt: Date.now(),
    plays: 0,
    opens: 0,
    skips: 0,
    played: false,
    liked: !!liked,
    disliked: false
  };

  const dup = state.tracks.find(x => x.id === t.id) || state.tracks.find(x => keyOf(x) === keyOf(t));
  if (dup) {
    if (liked && !dup.liked) { dup.liked = true; await Store.putTracks([dup]); }
    if (!silent) toast('Already in your library.');
    return dup;
  }

  state.tracks.push(t);
  await Store.putTracks([t]);
  if (!silent) toast('Added: ' + t.title);
  return t;
}

async function addTracks(list, opts = {}) {
  let n = 0;
  for (const item of list) {
    if (!item || !item.title) continue;
    const before = state.tracks.length;
    await addTrack(item, { ...opts, silent: true });
    if (state.tracks.length > before) n++;
  }
  if (!opts.silent) toast(n ? `Added ${n} song${n === 1 ? '' : 's'}.` : 'Nothing new to add.');
  return n;
}

/* ------------------------------------------------------------------ remote APIs */
let itunesLast = 0, mbLast = 0;
async function itunesGate() {
  const gap = 1400;
  const wait = Math.max(0, itunesLast + gap - Date.now());
  itunesLast = Date.now() + wait;
  if (wait) await sleep(wait);
}
async function mbGate() {
  const gap = 1150;
  const wait = Math.max(0, mbLast + gap - Date.now());
  mbLast = Date.now() + wait;
  if (wait) await sleep(wait);
}

function jsonp(url, timeout = 9000) {
  return new Promise((res, rej) => {
    const cb = '__adjcb' + Math.random().toString(36).slice(2);
    const script = document.createElement('script');
    let done = false;
    const cleanup = () => {
      clearTimeout(timer);
      try { delete window[cb]; } catch (e) { window[cb] = undefined; }
      script.remove();
    };
    const timer = setTimeout(() => { if (!done) { done = true; cleanup(); rej(new Error('timeout')); } }, timeout);
    window[cb] = data => { if (done) return; done = true; cleanup(); res(data); };
    script.onerror = () => { if (done) return; done = true; cleanup(); rej(new Error('network')); };
    script.src = url + (url.includes('?') ? '&' : '?') + 'callback=' + cb;
    document.head.appendChild(script);
  });
}

async function fetchJSON(url, timeout = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

function mapItunes(r) {
  if (!r || r.wrapperType !== 'track' || r.kind !== 'song') return null;
  return {
    id: 'it' + r.trackId,
    title: r.trackName || 'Untitled',
    artist: r.artistName || 'Unknown artist',
    album: r.collectionName || '',
    genre: r.primaryGenreName || '',
    year: yearOf(r.releaseDate),
    duration: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : null,
    artwork: (r.artworkUrl100 || '').replace(/\/\d+x\d+bb/, '/600x600bb'),
    previewUrl: r.previewUrl || '',
    appleUrl: r.trackViewUrl || '',
    source: 'itunes'
  };
}

async function itunesSearch(term, { limit = 20, entity = 'song', attribute = '' } = {}) {
  await itunesGate();
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=${entity}&limit=${limit}${attribute ? '&attribute=' + attribute : ''}`;
  const data = await jsonp(url);
  return (data.results || []).map(mapItunes).filter(Boolean);
}

async function itunesLookup(id, entity = 'song') {
  await itunesGate();
  const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(id)}&entity=${entity}&limit=100`;
  const data = await jsonp(url);
  return (data.results || []).map(mapItunes).filter(Boolean);
}

function dedupeTracks(list) {
  const seen = new Set();
  const out = [];
  list.forEach(t => {
    const k = t.id + '|' + keyOf(t);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(t);
  });
  return out;
}

async function mbArtistTags(name) {
  await mbGate();
  const q = `artist:"${String(name).replace(/"/g, '')}"`;
  const d = await fetchJSON(`https://musicbrainz.org/ws/2/artist/?query=${encodeURIComponent(q)}&fmt=json&limit=1`);
  const a = d.artists && d.artists[0];
  if (!a) return null;
  await mbGate();
  const r = await fetchJSON(`https://musicbrainz.org/ws/2/artist/${a.id}?inc=tags&fmt=json`);
  const tags = (r.tags || []).sort((x, y) => (y.count || 0) - (x.count || 0)).map(t => t.name).slice(0, 3);
  return { name: a.name, tags };
}

async function mbArtistsByTag(tag, limit, exclude) {
  await mbGate();
  const d = await fetchJSON(`https://musicbrainz.org/ws/2/artist/?query=${encodeURIComponent('tag:"' + tag + '"')}&fmt=json&limit=25`);
  const names = (d.artists || []).map(a => a.name).filter(n => n && n.toLowerCase() !== String(exclude || '').toLowerCase());
  return shuffle([...new Set(names)]).slice(0, limit);
}

/* ------------------------------------------------------------------ rendering: chrome */
function greetingText() {
  const h = new Date().getHours();
  if (h < 5) return 'Still up?';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  if (h < 22) return 'Good evening';
  return 'Good night';
}

function modeLabel(id) {
  return (MODES.find(m => m.id === id) || MODES[0]).label;
}

function modeHint(id) {
  switch (id) {
    case 'mydj': return 'Familiar favourites, learned from everything you import.';
    case 'discovery': return 'Artists outside your library that match your genre and era.';
    case 'deepcuts': return 'Tracks from artists you know, further down the track list.';
    case 'nostalgia': return 'Weighted toward older records in your taste range.';
    case 'mood': return 'Pick a mood — recommendations lean that way.';
    case 'genre': return 'Pick a genre to explore. Your usual genres are down-weighted.';
    case 'surprise': return 'Personalised randomness, with the odd curveball.';
    default: return '';
  }
}

function renderModes() {
  const strip = $('#modeStrip');
  strip.innerHTML = MODES.map(m => `
    <button class="mode-btn ${state.mode === m.id ? 'active' : ''}" data-mode="${m.id}" role="tab" aria-selected="${state.mode === m.id}">
      <svg class="icon"><use href="#i-${m.icon}"/></svg>${esc(m.label)}
    </button>`).join('');
}

function renderModeExtras() {
  const box = $('#modeExtras');
  if (state.mode === 'mood') {
    box.innerHTML = `
      <div class="mode-hint">${esc(modeHint('mood'))}</div>
      <div class="mode-chips">
        ${MOODS.map(m => `<button class="chip selectable ${state.mood === m.id ? 'active' : ''}" data-mood="${m.id}">${esc(m.label)}</button>`).join('')}
      </div>`;
  } else if (state.mode === 'genre') {
    box.innerHTML = `
      <div class="mode-hint">${esc(modeHint('genre'))}</div>
      <div class="mode-chips">
        ${GENRE_TERMS.map(g => `<button class="chip selectable ${state.genre === g.label ? 'active' : ''}" data-genre="${esc(g.label)}">${esc(g.label)}</button>`).join('')}
      </div>`;
  } else {
    box.innerHTML = `<div class="mode-hint">${esc(modeHint(state.mode))}</div>`;
  }
}

function renderChips() {
  const t = $('#chipTracks');
  if (t) t.textContent = state.tracks.length + (state.tracks.length === 1 ? ' track' : ' tracks');
  const m = $('#chipMode');
  if (m) m.textContent = modeLabel(state.mode);
  const g = $('#greeting');
  if (g) g.textContent = greetingText();
  const s = $('#djStatus');
  if (s) s.textContent = state.tracks.length
    ? `${modeLabel(state.mode)} · ${state.tracks.length} songs in rotation`
    : 'Your personal music curator';
  const empty = $('#emptyCard');
  if (empty) empty.hidden = state.tracks.length > 0;
  const card = $('#nowCard');
  if (card) card.style.display = state.tracks.length ? '' : 'none';
}

/* ------------------------------------------------------------------ rendering: now */
function setArt(img, fallback, url) {
  if (!img || !fallback) return;
  if (url) {
    img.src = url;
    img.hidden = false;
    fallback.hidden = true;
    img.alt = '';
  } else {
    img.hidden = true;
    img.removeAttribute('src');
    fallback.hidden = false;
  }
}

function renderNow() {
  const item = state.queue[0];
  const orb = $('#orbArt');

  if (!item) {
    setArt($('#nowArt'), $('#nowArtFallback'), '');
    $('#nowKicker').textContent = 'Up next';
    $('#nowTitle').textContent = state.tracks.length ? 'Your DJ is digging…' : 'Nothing queued yet';
    $('#nowArtist').textContent = state.tracks.length ? 'Tap refresh to build a set' : 'Add music to begin';
    $('#nowWhy').textContent = '';
    $('#btnPlay').disabled = true;
    $('#btnOpenApple').disabled = true;
    $('#btnLike').disabled = true;
    $('#btnDislike').disabled = true;
    $('#btnLike').setAttribute('aria-pressed', 'false');
    $('#progressFill').style.width = '0%';
    $('#previewLabel').textContent = '30-sec preview';
    if (orb) { orb.style.backgroundImage = ''; orb.classList.remove('has-art'); }
    return;
  }

  const t = item.track;
  setArt($('#nowArt'), $('#nowArtFallback'), t.artwork);
  $('#nowKicker').textContent = state.playing ? 'Now playing' : 'Up next';
  $('#nowTitle').textContent = t.title;
  $('#nowArtist').textContent = [t.artist, t.album, t.genre, t.year].filter(Boolean).join(' · ');
  $('#nowWhy').textContent = whyText(item);
  $('#btnPlay').disabled = !t.previewUrl;
  $('#btnOpenApple').disabled = false;
  $('#btnLike').disabled = false;
  $('#btnDislike').disabled = false;
  $('#btnLike').setAttribute('aria-pressed', String(!!t.liked));
  $('#btnDislike').classList.toggle('disliked', !!t.disliked);
  $('#previewLabel').textContent = t.previewUrl ? '30-sec preview' : 'No preview — opens in Apple Music';

  if (orb) {
    if (t.artwork) {
      orb.style.backgroundImage = `url("${t.artwork.replace(/"/g, '%22')}")`;
      orb.classList.add('has-art');
    } else {
      orb.style.backgroundImage = '';
      orb.classList.remove('has-art');
    }
  }
  setPlaying(state.playing);
}

function renderQueue() {
  const list = $('#queueList');
  if (!list) return;
  const upNext = state.queue.slice(1, 7);
  if (!upNext.length) {
    list.innerHTML = state.tracks.length
      ? '<div class="empty-line">That’s the end of the set — tap Refresh for more.</div>'
      : '';
    return;
  }
  list.innerHTML = upNext.map(item => rowHTML(item.track, { badge: item.reason ? item.reason.text : '' })).join('');
}

/* ------------------------------------------------------------------ rendering: rows */
function rowHTML(t, { badge = '', remote = false, index = null } = {}) {
  const art = t.artwork
    ? `<img src="${esc(t.artwork)}" alt="" loading="lazy" decoding="async">`
    : `<svg class="icon"><use href="#i-music"/></svg>`;
  const sub = [t.artist || 'Unknown artist', t.year, t.genre].filter(Boolean).join(' · ');
  const liked = t.liked ? '<span class="mini-tag liked">Liked</span>' : '';
  const discovered = remote ? '<span class="mini-tag">New</span>' : '';
  const tags = (liked || discovered) ? `<div class="row-tags">${liked}${discovered}</div>` : '';

  return `<div class="row" data-id="${esc(t.id)}" ${remote ? 'data-remote="1"' : ''}>
    <div class="row-art">${art}${badge ? `<span class="row-badge">${esc(badge)}</span>` : ''}</div>
    <div class="row-main">
      <div class="row-title">${esc(t.title || 'Untitled')}</div>
      <div class="row-sub">${esc(sub)}</div>
      ${tags}
    </div>
    <div class="row-actions">
      <button class="mini-btn" data-act="play" aria-label="Play preview" ${t.previewUrl ? '' : 'disabled'}>
        <svg class="icon"><use href="#i-play"/></svg>
      </button>
      <button class="mini-btn" data-act="open" aria-label="Open in Apple Music">
        <svg class="icon"><use href="#i-linkout"/></svg>
      </button>
      ${remote
        ? `<button class="mini-btn add" data-act="add" aria-label="Add to library"><svg class="icon"><use href="#i-plus"/></svg></button>`
        : `<button class="mini-btn ${t.liked ? 'on' : ''}" data-act="like" aria-label="Like"><svg class="icon"><use href="#i-heart"/></svg></button>`}
      <button class="mini-btn" data-act="more" aria-label="More options"><svg class="icon"><use href="#i-more"/></svg></button>
    </div>
  </div>`;
}

/* ------------------------------------------------------------------ rendering: library */
function filteredLibrary() {
  let list = state.tracks.slice();
  if (state.filter === 'liked') list = list.filter(t => t.liked);
  if (state.filter === 'played') list = list.filter(t => t.played);
  if (state.filter === 'unplayed') list = list.filter(t => !t.played);

  const q = state.search.trim().toLowerCase();
  if (q) {
    list = list.filter(t => `${t.title} ${t.artist} ${t.album} ${t.genre}`.toLowerCase().includes(q));
  }

  const cmp = {
    added: (a, b) => (b.addedAt || 0) - (a.addedAt || 0),
    title: (a, b) => String(a.title).localeCompare(String(b.title)),
    artist: (a, b) => String(a.artist).localeCompare(String(b.artist)),
    plays: (a, b) => (b.plays || 0) - (a.plays || 0),
    year: (a, b) => (b.year || 0) - (a.year || 0)
  }[state.sort] || ((a, b) => 0);
  list.sort(cmp);
  return list;
}

function renderLibrary() {
  const list = filteredLibrary();
  const box = $('#libraryList');
  const count = $('#libCount');
  if (count) count.textContent = `${list.length} song${list.length === 1 ? '' : 's'}`;

  if (!list.length) {
    box.innerHTML = state.tracks.length
      ? '<div class="empty-line">No songs match this filter.</div>'
      : '<div class="empty-line">Your library is empty. Use Import or Add manually.</div>';
    $('#btnShowMore').hidden = true;
    return;
  }

  const slice = list.slice(0, state.libLimit);
  box.innerHTML = slice.map(t => rowHTML(t)).join('');
  $('#btnShowMore').hidden = list.length <= state.libLimit;
}

/* ------------------------------------------------------------------ rendering: stats */
function renderStats() {
  const tracks = state.tracks;
  const ev = state.events;
  const plays = ev.filter(e => e.type === 'play').length;
  const opens = ev.filter(e => e.type === 'open').length;
  const skips = ev.filter(e => e.type === 'skip').length;
  const likes = tracks.filter(t => t.liked).length;
  const artists = new Set(tracks.map(t => t.artist)).size;
  const explored = new Set(tracks.filter(t => t.played).map(t => t.artist)).size;
  const discoveries = tracks.filter(t => t.source === 'discovery').length;
  const sessions = ev.filter(e => e.type === 'session').length;

  $('#statGrid').innerHTML = [
    { v: plays, l: 'Previews played', s: 'in-app 30s clips' },
    { v: opens, l: 'Opened in Apple Music', s: 'counted separately' },
    { v: likes, l: 'Liked', s: `${tracks.length} in library` },
    { v: skips, l: 'Skipped', s: 'recommendations passed' },
    { v: artists, l: 'Artists', s: `${explored} explored` },
    { v: discoveries, l: 'Discoveries', s: `${sessions} session${sessions === 1 ? '' : 's'}` }
  ].map(x => `
    <div class="stat-card">
      <b>${fmtK(x.v)}</b>
      <span>${esc(x.l)}</span>
      <small>${esc(x.s)}</small>
    </div>`).join('');

  /* bar chart — last 14 days */
  const days = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = 13; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86400000);
    days.push({ d, key: dayKey(d.getTime()), n: 0 });
  }
  const map = new Map(days.map(x => [x.key, x]));
  ev.forEach(e => {
    if (e.type !== 'play' && e.type !== 'open') return;
    const k = dayKey(e.ts);
    if (map.has(k)) map.get(k).n++;
  });
  const max = Math.max(1, ...days.map(d => d.n));
  $('#barChart').innerHTML = days.map(d => `
    <div class="bar-col" title="${d.n} event${d.n === 1 ? '' : 's'} on ${d.key}">
      <div class="bar" style="height:${Math.max(3, (d.n / max) * 100)}%">${d.n ? `<span>${d.n}</span>` : ''}</div>
      <em>${d.d.getDate()}</em>
    </div>`).join('');
  $('#barTotal').textContent = `${days.reduce((a, b) => a + b.n, 0)} events`;

  /* donut */
  const counts = {};
  tracks.forEach(t => {
    const g = t.genre || 'Untagged';
    counts[g] = (counts[g] || 0) + 1;
  });
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const total = Object.values(counts).reduce((a, b) => a + b, 0) || 1;
  const palette = ['var(--accent)', '#6b8cff', '#ffb454', '#4dd4ac', '#c86bff'];
  let acc = 0;
  const stops = [];
  entries.forEach(([g, n], i) => {
    const pct = (n / total) * 100;
    stops.push(`${palette[i]} ${acc}% ${acc + pct}%`);
    acc += pct;
  });
  if (acc < 100) stops.push(`rgba(255,255,255,.08) ${acc}% 100%`);
  $('#genreDonut').style.background = entries.length
    ? `conic-gradient(${stops.join(',')})`
    : 'rgba(255,255,255,.07)';
  $('#donutTotal').textContent = total;
  $('#genreLegend').innerHTML = entries.length
    ? entries.map(([g, n], i) => `
        <div class="legend-item">
          <span class="dot" style="background:${palette[i]}"></span>${esc(g)}
          <b>${Math.round((n / total) * 100)}%</b>
        </div>`).join('')
    : '<div class="muted">No genres yet — import some music.</div>';

  /* top artists */
  buildProfile();
  const top = (profile.topArtists || []).slice(0, 6);
  $('#topArtists').innerHTML = top.length
    ? top.map(([name, score]) => `
        <div class="artist-bar">
          <div class="ab-head">${esc(name)}<span>${Math.round(score * 100)}</span></div>
          <div class="ab-track"><div class="ab-fill" style="width:${Math.max(4, score * 100)}%"></div></div>
        </div>`).join('')
    : '<div class="muted">No artists yet.</div>';

  /* profile text */
  let text;
  if (!tracks.length) {
    text = 'Import a playlist or load the starter mix and your music profile will build itself here.';
  } else {
    const g1 = profile.topGenres[0] ? profile.topGenres[0][0] : null;
    const g2 = profile.topGenres[1] ? profile.topGenres[1][0] : null;
    const a1 = profile.topArtists[0] ? profile.topArtists[0][0] : null;
    const a2 = profile.topArtists[1] ? profile.topArtists[1][0] : null;
    const unexplored = tracks.filter(t => !t.played).length;
    const pctUnexplored = Math.round((unexplored / tracks.length) * 100);
    const parts = [];
    if (g1) parts.push(`Your library leans toward ${g1}${g2 ? ' with a healthy side of ' + g2 : ''}.`);
    if (a1) parts.push(`${a1}${a2 ? ' and ' + a2 : ''} show up most in your signals.`);
    if (profile.avgYear) parts.push(`The average release year you keep is ${profile.avgYear}.`);
    parts.push(`${pctUnexplored}% of your library is still unexplored, which gives the DJ room to dig.`);
    text = parts.join(' ');
  }
  $('#profileText').textContent = text;
}

/* ------------------------------------------------------------------ rendering: settings */
const ACCENT_PRESETS = ['#fa2d48', '#ff375f', '#ff9f0a', '#30d158', '#0a84ff', '#bf5af2', '#64d2ff', '#ffd60a'];

function renderAccentSwatches() {
  const box = $('#accentSwatches');
  if (!box) return;
  box.innerHTML = ACCENT_PRESETS.map(c => `
    <button class="swatch ${settings.accent.toLowerCase() === c.toLowerCase() ? 'active' : ''}"
      data-accent="${c}" style="background:${c}" aria-label="Accent ${c}"></button>`).join('');
}

function renderVoiceSelect() {
  const sel = $('#setVoice');
  if (!sel) return;
  if (!voiceSupported()) {
    sel.innerHTML = '<option value="">Speech not available in this browser</option>';
    sel.disabled = true;
    return;
  }
  sel.disabled = false;
  const list = voices.slice().sort((a, b) => {
    const ae = /^en/i.test(a.lang) ? 0 : 1;
    const be = /^en/i.test(b.lang) ? 0 : 1;
    return ae - be || a.name.localeCompare(b.name);
  });
  sel.innerHTML = '<option value="">Best available (auto)</option>' +
    list.map(v => `<option value="${esc(v.voiceURI)}" ${settings.voice === v.voiceURI ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang)})</option>`).join('');
}

function renderGenreChips() {
  const box = $('#genreChips');
  if (!box) return;
  const pool = new Set(GENRE_TERMS.map(g => g.label));
  state.tracks.forEach(t => { if (t.genre) pool.add(t.genre); });
  box.innerHTML = [...pool].slice(0, 24).map(g => `
    <button class="chip selectable ${settings.genres.includes(g) ? 'active' : ''}" data-pref="${esc(g)}">${esc(g)}</button>`).join('');
}

function renderSettingsValues() {
  $('#setAccent').value = /^#[0-9a-f]{6}$/i.test(settings.accent) ? settings.accent : '#fa2d48';
  $('#setBg').value = settings.bg; $('#outBg').textContent = Math.round(settings.bg * 100) + '%';
  $('#setReduceMotion').checked = settings.reduceMotion;
  $('#setDjOn').checked = settings.djOn;
  $('#setPersonality').value = settings.personality;
  $('#setCommentary').value = settings.commentary;
  $('#setRate').value = settings.rate; $('#outRate').textContent = settings.rate.toFixed(2) + '×';
  $('#setPitch').value = settings.pitch; $('#outPitch').textContent = settings.pitch.toFixed(2);
  $('#setVolume').value = settings.volume; $('#outVolume').textContent = Math.round(settings.volume * 100) + '%';
  $('#setSpeakBefore').checked = settings.speakBefore;
  $('#setAutoplay').checked = settings.autoplay;
  $('#setDiscovery').value = settings.discovery; $('#outDiscovery').textContent = settings.discovery + '%';
  renderAccentSwatches();
  renderGenreChips();
  renderVoiceSelect();
}

/* ------------------------------------------------------------------ views */
const VIEWS = ['home', 'discover', 'library', 'stats', 'settings'];

function go(view) {
  if (!VIEWS.includes(view)) view = 'home';
  $$('.view').forEach(v => v.classList.toggle('active', v.dataset.view === view));
  $$('.tab').forEach(t => {
    const on = t.dataset.nav === view;
    t.classList.toggle('active', on);
    if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  if (view === 'library') renderLibrary();
  if (view === 'stats') renderStats();
  if (view === 'settings') renderSettingsValues();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ------------------------------------------------------------------ playback control */
function playNow(track) {
  if (!track) return;
  unlockAudio();
  const idx = state.queue.findIndex(q => q.track.id === track.id);
  const item = { track, reason: { kind: 'picked', text: 'Your pick' } };
  if (idx > 0) {
    state.queue.splice(idx, 1);
    state.queue.unshift(item);
  } else if (idx < 0) {
    state.queue.unshift(item);
  }
  const current = state.queue[0];
  renderAll();
  playWithIntro(current);
}

function onPlayClick() {
  unlockAudio();
  const item = state.queue[0];
  if (!item) { toast('Nothing queued yet.'); return; }
  const t = item.track;

  if (!t.previewUrl) {
    openAppleMusic(t);
    return;
  }
  if (!audio.paused) {
    audio.pause();
    return;
  }
  if (state.audioTrackId === t.id && audio.currentTime > 0.2 && !audio.ended) {
    const p = audio.play();
    if (p && p.catch) p.catch(() => toast('Tap play again to resume.', { kind: 'error' }));
    return;
  }
  playWithIntro(item);
}

function advance({ skipped = false, autoplayNext = false } = {}) {
  stopAudio();
  setPlaying(false);
  const cur = state.queue.shift();
  if (cur && skipped) {
    record('skip', cur.track);
    if (state.tracks.some(t => t.id === cur.track.id)) {
      updateTrack(cur.track.id, { skips: (cur.track.skips || 0) + 1 }).catch(() => {});
    }
    toast('Skipped · DJ is re-tuning');
  }
  state.audioTrackId = null;
  refillQueue();
  renderAll();
  if (autoplayNext) {
    const item = state.queue[0];
    if (item) narrate(item, { then: () => startPreview(item.track) });
  }
}

function openAppleMusic(track) {
  if (!track) return;
  const url = track.appleUrl || ('https://music.apple.com/us/search?term=' +
    encodeURIComponent(`${track.title} ${track.artist}`.trim()));

  /* count only what we can honestly count */
  record('open', track);
  if (state.tracks.some(t => t.id === track.id)) {
    updateTrack(track.id, { opens: (track.opens || 0) + 1, lastOpened: Date.now() }).catch(() => {});
  }
  const w = window.open(url, '_blank', 'noopener');
  if (!w) toast('Allow pop-ups, or long-press the link to open Apple Music.');
  toast('Opened in Apple Music. Playback there isn’t tracked by this app.');
}

/* ------------------------------------------------------------------ audio events */
function bindAudio() {
  audio.addEventListener('play', () => {
    setPlaying(true);
    const item = state.queue[0];
    if (item && state.audioTrackId === item.track.id) {
      const t = item.track;
      record('play', t);
      if (state.tracks.some(x => x.id === t.id)) {
        updateTrack(t.id, {
          plays: (t.plays || 0) + 1,
          played: true,
          lastPlayed: Date.now()
        }).catch(() => {});
        const live = state.tracks.find(x => x.id === t.id);
        if (live) { item.track = live; }
      }
      renderNow();
    }
  });
  audio.addEventListener('pause', () => setPlaying(false));
  audio.addEventListener('timeupdate', () => {
    const fill = $('#progressFill');
    if (!fill) return;
    const d = audio.duration;
    if (d && isFinite(d)) fill.style.width = clamp((audio.currentTime / d) * 100, 0, 100) + '%';
  });
  audio.addEventListener('ended', () => {
    /* The zero-length silent unlock clip also reports 'ended'; it must not skip a track. */
    if (isSilentClip()) return;
    setPlaying(false);
    $('#progressFill').style.width = '0%';
    const item = state.queue[0];
    if (item) record('complete', item.track);
    const autoplay = settings.autoplay;
    advance({ skipped: false, autoplayNext: autoplay });
  });
  audio.addEventListener('error', () => {
    if (state.audioTrackId) toast('Preview failed to load.', { kind: 'error' });
    setPlaying(false);
  });
}

/* ------------------------------------------------------------------ apple link parsing */
function parseAppleUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  let u;
  try { u = new URL(s); } catch (e) { return null; }
  if (!/(^|\.)music\.apple\.com$/i.test(u.hostname)) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  const kind = parts[1] || 'song';
  const id = parts[3] || parts[2] || '';
  const songId = u.searchParams.get('i') || '';
  const slug = parts[2] || '';
  return { kind, id, songId, slug };
}

async function importAppleLink(raw) {
  const parsed = parseAppleUrl(raw);
  if (!parsed) { toast('That doesn’t look like an Apple Music link.', { kind: 'error' }); return false; }

  const targetId = parsed.songId || parsed.id;

  if (parsed.kind === 'playlist' || /^pl\./.test(parsed.id)) {
    openModal(`${sheetHead('Playlists can’t be read directly')}
      <div class="modal-body">
        <p>Apple Music playlists can only be read with a paid Apple Developer token and MusicKit, which Apple DJ deliberately doesn’t use.</p>
        <p>Export the playlist to <b>CSV</b> or <b>JSON</b> from a playlist tool, then use <b>Import → Paste</b>. That works entirely offline.</p>
      </div>
      <div class="sheet-actions">
        <button class="btn ghost" data-close>Close</button>
        <button class="btn primary" id="plImport">Open importer</button>
      </div>`, {
      onMount(sheet, close) {
        sheet.querySelector('#plImport').addEventListener('click', () => { close(); openImportModal('paste'); });
      }
    });
    return false;
  }

  toast('Resolving Apple Music link…');
  try {
    const results = targetId ? await itunesLookup(targetId, parsed.kind === 'album' ? 'song' : 'song') : [];
    if (results.length) {
      const added = await addTracks(results, { source: 'import' });
      afterImport(added);
      toast(`Imported ${results.length} track${results.length === 1 ? '' : 's'}.`);
      return true;
    }
  } catch (e) { /* fall through */ }

  /* fallback: search by slug words */
  const term = String(parsed.slug || '').replace(/-/g, ' ').trim();
  if (term.length > 2) {
    try {
      const res = await itunesSearch(term, { limit: 8 });
      if (res.length) {
        const best = res[0];
        await addTrack(best, { source: 'import' });
        afterImport(1);
        toast(`Added closest match: ${best.title}.`);
        return true;
      }
    } catch (e) {}
  }
  toast('Couldn’t resolve that link. Try CSV/JSON import instead.', { kind: 'error' });
  return false;
}

function afterImport(n) {
  if (!n) return;
  seedGenres();
  buildProfile();
  initQueue();
  renderAll();
  if ($('#view-library').classList.contains('active')) renderLibrary();
}

/* ------------------------------------------------------------------ import parsers */
function parseCSV(text) {
  const rows = [];
  let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += c;
    } else {
      if (c === '"') inQ = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n') { row.push(cur); cur = ''; rows.push(row); row = []; }
      else if (c !== '\r') cur += c;
    }
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ''));
}

const HEADER_MAP = {
  title: ['title', 'name', 'song', 'track', 'trackname', 'songname'],
  artist: ['artist', 'artists', 'artistname', 'band'],
  album: ['album', 'albumname', 'collection'],
  genre: ['genre', 'primarygenre'],
  year: ['year', 'releaseyear', 'releasedate'],
  previewUrl: ['preview', 'previewurl', 'preview_url'],
  appleUrl: ['url', 'appleurl', 'link', 'trackviewurl']
};

function rowsToTracks(rows) {
  if (!rows.length) return [];
  const head = rows[0].map(h => String(h).trim().toLowerCase());
  const idx = {};
  for (const field in HEADER_MAP) {
    idx[field] = head.findIndex(h => HEADER_MAP[field].includes(h));
  }
  const hasHeader = idx.title >= 0 || idx.artist >= 0;
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const get = (r, f) => (idx[f] >= 0 ? String(r[idx[f]] ?? '').trim() : '');

  return dataRows.map(r => {
    if (hasHeader) {
      return {
        title: get(r, 'title'),
        artist: get(r, 'artist'),
        album: get(r, 'album'),
        genre: get(r, 'genre'),
        year: yearOf(get(r, 'year')),
        previewUrl: get(r, 'previewUrl'),
        appleUrl: get(r, 'appleUrl')
      };
    }
    return { title: String(r[0] || '').trim(), artist: String(r[1] || '').trim(), album: String(r[2] || '').trim() };
  }).filter(t => t.title);
}

function normaliseJSON(obj) {
  const out = [];
  const push = o => {
    if (!o || typeof o !== 'object') return;
    const title = o.title || o.trackName || o.name || o.song || '';
    const artist = o.artist || o.artistName || o.artists || o.band || '';
    if (!title) return;
    out.push({
      title: String(title),
      artist: String(artist || ''),
      album: String(o.album || o.collectionName || o.collection || ''),
      genre: String(o.genre || o.primaryGenreName || ''),
      year: yearOf(o.year || o.releaseDate || o.releaseYear),
      artwork: o.artwork || o.artworkUrl100 || '',
      previewUrl: o.previewUrl || o.preview || '',
      appleUrl: o.appleUrl || o.trackViewUrl || o.url || ''
    });
  };
  if (Array.isArray(obj)) obj.forEach(push);
  else if (obj && Array.isArray(obj.tracks)) obj.tracks.forEach(push);
  else if (obj && obj.tracks && typeof obj.tracks === 'object') Object.values(obj.tracks).forEach(push);
  return out;
}

async function importText(raw) {
  const text = String(raw || '').trim();
  if (!text) { toast('Nothing to import.', { kind: 'error' }); return; }

  /* 1. Apple Music links one per line */
  const lines = text.split(/\s*\n\s*/).filter(Boolean);
  if (lines.length && lines.every(l => parseAppleUrl(l))) {
    let n = 0;
    for (const line of lines) {
      try { if (await importAppleLink(line)) n++; } catch (e) {}
    }
    if (!n) toast('No links resolved.', { kind: 'error' });
    return;
  }

  /* 2. Single Apple link */
  if (parseAppleUrl(text)) { await importAppleLink(text); return; }

  /* 3. JSON */
  const looksJSON = /^[\[{]/.test(text);
  if (looksJSON) {
    try {
      const obj = JSON.parse(text);
      /* full backup? */
      if (obj && obj.app === 'apple-dj') { await importBackup(obj); return; }
      const list = normaliseJSON(obj);
      if (!list.length) { toast('No songs found in that JSON.', { kind: 'error' }); return; }
      const n = await addTracks(list, { source: 'import', silent: true });
      seedGenres(); buildProfile(); initQueue(); renderAll();
      toast(`Imported ${n} song${n === 1 ? '' : 's'}.`);
      return;
    } catch (e) {
      toast('That JSON couldn’t be parsed.', { kind: 'error' });
      return;
    }
  }

  /* 4. CSV */
  const rows = parseCSV(text);
  const list = rowsToTracks(rows);
  if (!list.length) { toast('No songs found in that text.', { kind: 'error' }); return; }
  const n = await addTracks(list, { source: 'import', silent: true });
  await enrichMissing(list);
  seedGenres(); buildProfile(); initQueue(); renderAll();
  toast(`Imported ${n} song${n === 1 ? '' : 's'}.`);
}

async function enrichMissing(list) {
  if (!navigator.onLine) return;
  const need = state.tracks.filter(t => list.some(l => keyOf(l) === keyOf(t)) && !t.previewUrl).slice(0, 8);
  for (const t of need) {
    try {
      const res = await itunesSearch(`${t.title} ${t.artist}`, { limit: 3 });
      const hit = res[0];
      if (hit) {
        const merged = {
          ...t,
          artwork: t.artwork || hit.artwork,
          previewUrl: t.previewUrl || hit.previewUrl,
          appleUrl: t.appleUrl || hit.appleUrl,
          genre: t.genre || hit.genre,
          year: t.year || hit.year,
          album: t.album || hit.album
        };
        const i = state.tracks.findIndex(x => x.id === t.id);
        if (i >= 0) state.tracks[i] = merged;
        await Store.putTracks([merged]);
      }
    } catch (e) { break; }
  }
  renderAll();
}

function seedGenres() {
  if (settings.genres.length) return;
  buildProfile();
  const top = (profile.topGenres || []).slice(0, 3).map(x => x[0]).filter(Boolean);
  if (top.length) {
    settings.genres = top;
    saveSettings();
    renderGenreChips();
  }
}

/* ------------------------------------------------------------------ backup */
function exportBackup() {
  const data = {
    app: 'apple-dj',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings,
    tracks: state.tracks,
    events: state.events
  };
  const json = JSON.stringify(data, null, 2);

  openModal(`${sheetHead('Export backup')}
    <div class="modal-body">
      <p>${state.tracks.length} songs · ${state.events.length} listening events · your settings.</p>
      <p>Keep this file somewhere safe. It restores everything — including your taste profile.</p>
    </div>
    <div class="sheet-actions">
      <button class="btn ghost" id="expCopy">Copy JSON</button>
      <button class="btn primary" id="expFile">Download file</button>
    </div>`, {
    onMount(sheet, close) {
      sheet.querySelector('#expCopy').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(json);
          toast('Backup copied to clipboard.');
        } catch (e) {
          toast('Clipboard blocked — use “Download file”.', { kind: 'error' });
        }
        close();
      });
      sheet.querySelector('#expFile').addEventListener('click', () => {
        try {
          const blob = new Blob([json], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `apple-dj-backup-${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
          toast('Backup exported.');
        } catch (e) {
          toast('Could not download. Use “Copy JSON”.', { kind: 'error' });
        }
        close();
      });
    }
  });
}

async function importBackup(obj) {
  if (!obj || obj.app !== 'apple-dj') { toast('Not an Apple DJ backup.', { kind: 'error' }); return; }

  const tracks = Array.isArray(obj.tracks) ? obj.tracks : [];
  const events = Array.isArray(obj.events) ? obj.events : [];

  let added = 0;
  for (const t of tracks) {
    if (!t || !t.title) continue;
    if (state.tracks.some(x => x.id === t.id) || state.tracks.some(x => keyOf(x) === keyOf(t))) continue;
    const track = {
      id: t.id || uid(),
      title: t.title,
      artist: t.artist || 'Unknown artist',
      album: t.album || '',
      genre: t.genre || '',
      year: t.year || null,
      duration: t.duration || null,
      artwork: t.artwork || '',
      previewUrl: t.previewUrl || '',
      appleUrl: t.appleUrl || '',
      source: t.source || 'import',
      addedAt: t.addedAt || Date.now(),
      plays: t.plays || 0,
      opens: t.opens || 0,
      skips: t.skips || 0,
      played: !!t.played,
      liked: !!t.liked,
      disliked: !!t.disliked
    };
    state.tracks.push(track);
    added++;
  }
  await Store.putTracks(state.tracks.slice(-added || state.tracks.length));

  for (const e of events.slice(-2000)) {
    if (!e || typeof e.ts !== 'number' || !e.type) continue;
    const copy = { ts: e.ts, type: e.type, trackId: e.trackId || null, artist: e.artist || null, title: e.title || null };
    state.events.push(copy);
    Store.addEvent(copy).catch(() => {});
  }

  if (obj.settings && typeof obj.settings === 'object') {
    settings = { ...settings, ...obj.settings };
    if (!Array.isArray(settings.genres)) settings.genres = [];
    saveSettings();
    applyAppearance();
    renderSettingsValues();
  }

  seedGenres();
  buildProfile();
  initQueue();
  renderAll();
  renderStats();
  toast(`Backup merged — ${added} new song${added === 1 ? '' : 's'}.`);
}

/* ------------------------------------------------------------------ discover */
function topArtistNames() {
  buildProfile();
  const fromProfile = (profile.topArtists || []).map(x => x[0]);
  const fromLibrary = state.tracks.map(t => t.artist);
  return [...new Set([...fromProfile, ...fromLibrary])].filter(Boolean).slice(0, 12);
}

function renderDiscoverOptions(kind) {
  const box = $('#discoverOptions');
  const labels = {
    similar: 'Similar artists',
    genre: 'New genre',
    mood: 'Mood mix',
    random: 'Surprise me'
  };
  $('#discoverPanelTitle').textContent = labels[kind] || 'Discover';

  if (kind === 'similar') {
    const artists = topArtistNames();
    box.innerHTML = artists.length
      ? `<select class="select" id="optSimilar" aria-label="Artist to branch from">
           ${artists.map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('')}
         </select>
         <button class="btn primary small" id="btnDiscoverRun">Scan</button>`
      : `<p class="hint">Import some music first — the DJ branches out from artists you already have.</p>`;
  } else if (kind === 'genre') {
    box.innerHTML = `
      <select class="select" id="optGenre" aria-label="Genre to explore">
        ${GENRE_TERMS.map(g => `<option value="${esc(g.term)}" data-label="${esc(g.label)}">${esc(g.label)}</option>`).join('')}
      </select>
      <button class="btn primary small" id="btnDiscoverRun">Scan</button>`;
  } else if (kind === 'mood') {
    box.innerHTML = `
      <select class="select" id="optMood" aria-label="Mood">
        ${MOODS.map(m => `<option value="${m.id}">${esc(m.label)}</option>`).join('')}
      </select>
      <button class="btn primary small" id="btnDiscoverRun">Scan</button>`;
  } else {
    box.innerHTML = `
      <select class="select" id="optRandom" aria-label="Search style">
        <option value="taste">From my taste</option>
        <option value="wide">Wide open</option>
      </select>
      <button class="btn primary small" id="btnDiscoverRun">Scan</button>`;
  }

  const run = $('#btnDiscoverRun');
  if (run) run.addEventListener('click', () => runDiscover(kind));
}

async function runDiscover(kind) {
  const results = $('#discoverResults');
  const args = {
    artist: ($('#optSimilar') || {}).value || '',
    genre: ($('#optGenre') || {}).value || '',
    genreLabel: (($('#optGenre') || {}).selectedOptions && $('#optGenre').selectedOptions[0]) ? $('#optGenre').selectedOptions[0].dataset.label : '',
    mood: ($('#optMood') || {}).value || '',
    mode: ($('#optRandom') || {}).value || 'taste'
  };

  results.innerHTML = '<div class="loading-row"><span class="spinner"></span>Searching open catalogues…</div>';
  $('#discoverCount').textContent = '';

  if (!navigator.onLine) {
    results.innerHTML = '<div class="empty-line">You’re offline. Discovery needs a connection — your library still works.</div>';
    return;
  }

  try {
    let list = [];
    if (kind === 'similar') list = await discoverSimilar(args.artist);
    else if (kind === 'genre') list = await discoverByTerm(args.genre, 'genre');
    else if (kind === 'mood') {
      const m = MOODS.find(x => x.id === args.mood) || MOODS[0];
      list = await discoverByTerm(m.terms, 'mood');
    } else list = await discoverRandom(args.mode);

    list = dedupeTracks(list).filter(t => !isKnown(t)).slice(0, 16);
    state.remotePool = dedupeTracks([...list, ...state.remotePool]).slice(0, 60);
    renderDiscoverResults(list, kind);

    if (list.length) {
      record('discovery_scan', null, { kind, count: list.length });
      $('#discoverCount').textContent = `${list.length} new`;
      toast(`${list.length} new picks found.`);
    } else {
      results.innerHTML = '<div class="empty-line">Nothing new this time. Try another scan or widen your discovery intensity in Settings.</div>';
    }
  } catch (e) {
    console.warn(e);
    results.innerHTML = '<div class="empty-line">The catalogue didn’t answer. Check your connection and try again — requests are rate-limited on purpose.</div>';
  }
}

function renderDiscoverResults(list, kind) {
  const box = $('#discoverResults');
  if (!list.length) { box.innerHTML = ''; return; }
  box.innerHTML = list.map(t => rowHTML(t, { remote: true, badge: t.year ? String(t.year) : '' })).join('');
}

async function discoverSimilar(artist) {
  if (!artist) return [];
  let names = [];
  try {
    const mb = await mbArtistTags(artist);
    if (mb && mb.tags.length) {
      for (const tag of mb.tags.slice(0, 2)) {
        const list = await mbArtistsByTag(tag, 8, artist);
        names.push(...list);
      }
    }
  } catch (e) { /* MusicBrainz may be unavailable — fall through */ }

  names = [...new Set(names)].filter(n => n.toLowerCase() !== artist.toLowerCase());

  if (names.length < 2) {
    buildProfile();
    const sameGenreArtists = state.tracks
      .filter(t => t.artist !== artist)
      .map(t => t.artist);
    names.push(...shuffle([...new Set(sameGenreArtists)]).slice(0, 4));
  }

  const out = [];
  for (const name of shuffle(names).slice(0, 4)) {
    try {
      const res = await itunesSearch(name, { limit: 8 });
      const fresh = res.filter(t => t.artist.toLowerCase() !== artist.toLowerCase() && !isKnown(t));
      out.push(...shuffle(fresh).slice(0, 3));
    } catch (e) { break; }
  }
  return out;
}

async function discoverByTerm(term, kind) {
  if (!term) return [];
  const res = await itunesSearch(term, { limit: 25 });
  const fresh = res.filter(t => !isKnown(t));
  return shuffle(fresh).slice(0, 14);
}

async function discoverRandom(mode) {
  buildProfile();
  const top = profile.topArtists.map(x => x[0]).filter(Boolean);
  const seeds = [];
  if (mode === 'taste' && top.length) {
    seeds.push(rnd(top));
    const g = rnd(GENRE_TERMS).term;
    seeds.push(g);
  } else {
    seeds.push(rnd(GENRE_TERMS).term);
    seeds.push(rnd(GENRE_TERMS).term);
    if (top.length) seeds.push(rnd(top));
  }
  const out = [];
  for (const s of seeds) {
    try {
      const res = await itunesSearch(s, { limit: 12 });
      out.push(...res.filter(t => !isKnown(t)));
    } catch (e) { break; }
  }
  return shuffle(dedupeTracks(out)).slice(0, 14);
}

/* ------------------------------------------------------------------ import modal */
function openImportModal(startTab = 'paste') {
  const html = `${sheetHead('Import music')}
    <div class="seg" id="importSeg">
      <button class="seg-btn ${startTab === 'paste' ? 'active' : ''}" data-tab="paste">Paste</button>
      <button class="seg-btn ${startTab === 'file' ? 'active' : ''}" data-tab="file">File</button>
      <button class="seg-btn ${startTab === 'manual' ? 'active' : ''}" data-tab="manual">Manual</button>
    </div>

    <div class="tabpane" data-pane="paste" ${startTab !== 'paste' ? 'hidden' : ''}>
      <label class="field-label" for="pasteArea">CSV, JSON or Apple Music links</label>
      <textarea id="pasteArea" class="textarea" rows="7" placeholder="title,artist,album,genre,year
Dreams,Fleetwood Mac,Rumours,Rock,1977
Redbone,Childish Gambino,&quot;Awaken, My Love!&quot;,R&amp;B/Soul,2016

— or paste Apple Music links, one per line —
https://music.apple.com/us/album/dreams/…?i=…"></textarea>
      <p class="hint">Headers are auto-detected (title/name, artist, album, genre, year). JSON can be an array or <code>{"tracks":[…]}</code>.</p>
      <div class="sheet-actions"><button class="btn primary" id="btnPasteImport">Import</button></div>
    </div>

    <div class="tabpane" data-pane="file" ${startTab !== 'file' ? 'hidden' : ''}>
      <p class="hint">Choose a .csv or .json file — exported from a playlist tool, or an Apple DJ backup.</p>
      <div class="sheet-actions"><button class="btn primary" id="btnFilePick">Choose file</button></div>
      <input type="file" id="modalFile" accept=".csv,.json,application/json,text/csv,text/plain" hidden>
    </div>

    <div class="tabpane" data-pane="manual" ${startTab !== 'manual' ? 'hidden' : ''}>
      <div class="field"><label class="field-label" for="mTitle">Title</label>
        <input id="mTitle" class="input" autocomplete="off" placeholder="Song title"></div>
      <div class="field"><label class="field-label" for="mArtist">Artist</label>
        <input id="mArtist" class="input" autocomplete="off" placeholder="Artist"></div>
      <div class="field-row">
        <div class="field"><label class="field-label" for="mAlbum">Album</label>
          <input id="mAlbum" class="input" autocomplete="off" placeholder="Optional"></div>
        <div class="field"><label class="field-label" for="mYear">Year</label>
          <input id="mYear" class="input" inputmode="numeric" autocomplete="off" placeholder="1977"></div>
      </div>
      <div class="field"><label class="field-label" for="mGenre">Genre</label>
        <input id="mGenre" class="input" autocomplete="off" placeholder="Optional"></div>
      <p class="hint">Apple DJ will try to find artwork and a 30-second preview automatically.</p>
      <div class="sheet-actions"><button class="btn primary" id="btnManualAdd">Add song</button></div>
    </div>`;

  openModal(html, {
    onMount(sheet, close) {
      const seg = sheet.querySelector('#importSeg');
      seg.addEventListener('click', e => {
        const b = e.target.closest('[data-tab]');
        if (!b) return;
        seg.querySelectorAll('.seg-btn').forEach(x => x.classList.toggle('active', x === b));
        sheet.querySelectorAll('.tabpane').forEach(p => p.hidden = p.dataset.pane !== b.dataset.tab);
      });

      sheet.querySelector('#btnPasteImport').addEventListener('click', async () => {
        const val = sheet.querySelector('#pasteArea').value;
        close();
        await importText(val);
        afterImport(1);
      });

      const fileInput = sheet.querySelector('#modalFile');
      sheet.querySelector('#btnFilePick').addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const f = fileInput.files && fileInput.files[0];
        if (!f) return;
        const text = await f.text();
        close();
        await importText(text);
        afterImport(1);
      });

      sheet.querySelector('#btnManualAdd').addEventListener('click', async () => {
        const title = sheet.querySelector('#mTitle').value.trim();
        const artist = sheet.querySelector('#mArtist').value.trim();
        if (!title) { toast('A title is required.', { kind: 'error' }); return; }
        const draft = {
          title,
          artist: artist || 'Unknown artist',
          album: sheet.querySelector('#mAlbum').value.trim(),
          genre: sheet.querySelector('#mGenre').value.trim(),
          year: yearOf(sheet.querySelector('#mYear').value.trim())
        };
        close();
        const track = await addTrack(draft, { source: 'manual' });
        seedGenres(); buildProfile(); initQueue(); renderAll();
        if (navigator.onLine && !track.previewUrl) {
          toast('Looking up artwork and preview…');
          try {
            const res = await itunesSearch(`${draft.title} ${draft.artist}`, { limit: 3 });
            const hit = res[0];
            if (hit) {
              const merged = {
                ...track,
                artwork: track.artwork || hit.artwork,
                previewUrl: track.previewUrl || hit.previewUrl,
                appleUrl: track.appleUrl || hit.appleUrl,
                album: track.album || hit.album,
                genre: track.genre || hit.genre,
                year: track.year || hit.year
              };
              const i = state.tracks.findIndex(x => x.id === track.id);
              if (i >= 0) state.tracks[i] = merged;
              await Store.putTracks([merged]);
              renderAll(); renderLibrary();
              toast('Preview found.');
            }
          } catch (e) { toast('Added — no preview found.'); }
        }
      });
    }
  });
}

/* ------------------------------------------------------------------ track menu */
function openTrackMenu(track) {
  if (!track) return;
  const inLib = state.tracks.some(t => t.id === track.id) ||
                state.tracks.some(t => keyOf(t) === keyOf(track));
  const liked = !!track.liked;

  openModal(`${sheetHead(track.title)}
    <div class="modal-body">
      <p>${esc(track.artist)}${track.album ? ' · ' + esc(track.album) : ''}${track.year ? ' · ' + track.year : ''}</p>
    </div>
    <div class="menu-list">
      <button class="menu-item" data-m="play"><svg class="icon"><use href="#i-play"/></svg>Play preview</button>
      <button class="menu-item" data-m="open"><svg class="icon"><use href="#i-linkout"/></svg>Open in Apple Music</button>
      ${inLib ? `
        <button class="menu-item" data-m="like"><svg class="icon"><use href="#i-heart"/></svg>${liked ? 'Remove like' : 'Like this song'}</button>
        <button class="menu-item" data-m="dislike"><svg class="icon"><use href="#i-thumb"/></svg>${track.disliked ? 'Undo dislike' : 'Dislike — play less'}</button>
        <button class="menu-item" data-m="played"><svg class="icon"><use href="#i-check"/></svg>Mark as played</button>
        <div class="menu-sep"></div>
        <button class="menu-item danger" data-m="remove"><svg class="icon"><use href="#i-trash"/></svg>Remove from library</button>
      ` : `
        <button class="menu-item" data-m="add"><svg class="icon"><use href="#i-plus"/></svg>Add to library</button>
      `}
    </div>`, {
    onMount(sheet, close) {
      sheet.addEventListener('click', async e => {
        const b = e.target.closest('[data-m]');
        if (!b) return;
        const m = b.dataset.m;
        close();

        if (m === 'play') {
          if (inLib) playNow(track); else { unlockAudio(); startPreview(track); narrate({ track, reason: { kind: 'discovery', text: 'New to you' } }); }
          return;
        }
        if (m === 'open') { openAppleMusic(track); return; }
        if (m === 'add') {
          await addTrack(track, { source: 'discovery' });
          seedGenres(); buildProfile(); initQueue(); renderAll(); renderLibrary();
          toast('Added to your library.');
          return;
        }
        if (!inLib) return;

        if (m === 'like') {
          await updateTrack(track.id, { liked: !liked, disliked: false });
          record(liked ? 'unlike' : 'like', track);
          buildProfile(); initQueue(); renderAll(); renderLibrary();
          toast(liked ? 'Like removed.' : 'Liked — your DJ will lean in.');
        }
        if (m === 'dislike') {
          const now = !track.disliked;
          await updateTrack(track.id, { disliked: now, liked: false });
          record(now ? 'dislike' : 'undislike', track);
          buildProfile(); initQueue(); renderAll(); renderLibrary();
          toast(now ? 'Noted — the DJ will play this less.' : 'Dislike removed.');
        }
        if (m === 'played') {
          await updateTrack(track.id, { played: true, plays: (track.plays || 0) + 1, lastPlayed: Date.now() });
          record('manual_play', track);
          renderAll(); renderLibrary();
          toast('Marked as played.');
        }
        if (m === 'remove') {
          confirmModal('Remove song?', `“${esc(track.title)}” will be removed from your library. Listening history stays.`, 'Remove', async () => {
            await Store.deleteTrack(track.id);
            state.tracks = state.tracks.filter(t => t.id !== track.id);
            state.queue = state.queue.filter(q => q.track.id !== track.id);
            if (state.queue.length < 4) refillQueue();
            buildProfile(); renderAll(); renderLibrary(); renderStats();
            toast('Removed.');
          });
        }
      });
    }
  });
}

/* ------------------------------------------------------------------ starter mix */
async function loadStarterMix() {
  if (state.tracks.length && !window.confirm) { /* continue */ }
  toast('Building a starter mix…');
  let added = 0;
  for (const [title, artist] of STARTER_SEEDS) {
    const exists = state.tracks.some(t => keyOf(t) === keyOf({ title, artist }));
    if (exists) continue;
    let track = null;
    if (navigator.onLine) {
      try {
        const res = await itunesSearch(`${title} ${artist}`, { limit: 4 });
        const first = artist.split(' ')[0].toLowerCase();
        track = res.find(r => r.artist.toLowerCase().includes(first)) || res[0] || null;
      } catch (e) { track = null; }
    }
    await addTrack(track || { title, artist }, { source: 'starter', silent: true });
    added++;
  }
  seedGenres();
  buildProfile();
  initQueue();
  renderAll();
  renderLibrary();
  toast(added ? `Starter mix ready — ${added} songs.` : 'Starter mix already loaded.');
  setCommentary('That’s your starter set. Like a few tracks and I’ll start shaping the next hour around them.');
}

/* ------------------------------------------------------------------ row delegation */
async function handleRowClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const row = btn.closest('[data-id]');
  if (!row) return;
  const track = findTrack(row.dataset.id);
  if (!track) return;

  const act = btn.dataset.act;
  if (act === 'play') {
    if (state.tracks.some(t => t.id === track.id)) playNow(track);
    else { unlockAudio(); startPreview(track); narrate({ track, reason: { kind: 'discovery', text: 'New to you' } }); }
  } else if (act === 'open') {
    openAppleMusic(track);
  } else if (act === 'like') {
    const inLib = state.tracks.some(t => t.id === track.id);
    if (!inLib) {
      await addTrack(track, { liked: true, source: 'discovery' });
      seedGenres(); buildProfile(); initQueue(); renderAll(); renderLibrary();
      toast('Liked and added to your library.');
      return;
    }
    const live = state.tracks.find(t => t.id === track.id);
    const next = !live.liked;
    await updateTrack(track.id, { liked: next, disliked: false });
    record(next ? 'like' : 'unlike', track);
    buildProfile(); initQueue(); renderAll(); renderLibrary();
    toast(next ? 'Liked.' : 'Like removed.');
  } else if (act === 'add') {
    await addTrack(track, { source: 'discovery' });
    seedGenres(); buildProfile(); initQueue(); renderAll(); renderLibrary();
    toast('Added to your library.');
    /* refresh discover results so the row switches state */
    if ($('#view-discover').classList.contains('active') && state.discovery.results.length) {
      renderDiscoverResults(state.discovery.results.filter(t => !isKnown(t)), state.discovery.kind);
    }
  } else if (act === 'more') {
    openTrackMenu(track);
  }
}

/* ------------------------------------------------------------------ init */
function renderAll() {
  renderChips();
  renderNow();
  renderQueue();
  renderModeExtras();
  renderModes();
}

function bindUI() {
  /* nav */
  document.addEventListener('click', e => {
    const nav = e.target.closest('[data-nav]');
    if (nav) {
      e.preventDefault();
      go(nav.dataset.nav);
    }
  });

  /* quick add */
  $('#btnQuickAdd').addEventListener('click', () => openImportModal('paste'));
  $('#emptyImport') && $('#emptyImport').addEventListener('click', () => openImportModal('paste'));
  $('#btnShowImport').addEventListener('click', () => openImportModal('paste'));
  $('#btnShowAdd').addEventListener('click', () => openImportModal('manual'));
  $('#emptyStarter').addEventListener('click', loadStarterMix);
  $('#emptySearch').addEventListener('click', () => { go('library'); setTimeout(() => $('#searchInput').focus(), 260); });

  /* modes */
  $('#modeStrip').addEventListener('click', e => {
    const b = e.target.closest('[data-mode]');
    if (!b) return;
    state.mode = b.dataset.mode;
    if (state.mode !== 'mood') state.mood = null;
    if (state.mode !== 'genre') state.genre = null;
    initQueue();
    renderAll();
    const item = state.queue[0];
    if (item) narrate(item, { force: true });
    if (state.mode === 'discovery') maybeAutoDiscover();
  });
  $('#modeExtras').addEventListener('click', e => {
    const m = e.target.closest('[data-mood]');
    if (m) {
      state.mood = state.mood === m.dataset.mood ? null : m.dataset.mood;
      initQueue(); renderAll();
      const item = state.queue[0];
      if (item) narrate(item, { force: true });
      return;
    }
    const g = e.target.closest('[data-genre]');
    if (g) {
      state.genre = state.genre === g.dataset.genre ? null : g.dataset.genre;
      initQueue(); renderAll();
      const item = state.queue[0];
      if (item) narrate(item, { force: true });
    }
  });

  /* transport */
  $('#btnPlay').addEventListener('click', onPlayClick);
  $('#btnNext').addEventListener('click', () => {
    unlockAudio();
    const wasPlaying = state.playing;
    advance({ skipped: true, autoplayNext: false });
    const item = state.queue[0];
    if (item) {
      const go2 = () => startPreview(item.track);
      narrate(item, { then: wasPlaying || settings.autoplay ? go2 : () => {} });
    }
  });
  $('#btnRefreshQueue').addEventListener('click', () => {
    initQueue();
    renderAll();
    toast('Queue refreshed.');
    const item = state.queue[0];
    if (item) narrate(item, { force: true });
  });
  $('#btnOpenApple').addEventListener('click', () => {
    const item = state.queue[0];
    if (item) openAppleMusic(item.track);
  });
  $('#btnLike').addEventListener('click', async () => {
    const item = state.queue[0];
    if (!item) return;
    const t = item.track;
    const inLib = state.tracks.some(x => x.id === t.id);
    if (!inLib) {
      const added = await addTrack(t, { liked: true, source: 'discovery' });
      item.track = added;
      seedGenres(); buildProfile(); renderAll(); renderLibrary();
      toast('Liked and added.');
      return;
    }
    const live = state.tracks.find(x => x.id === t.id);
    const next = !live.liked;
    const updated = await updateTrack(t.id, { liked: next, disliked: false });
    item.track = updated || t;
    record(next ? 'like' : 'unlike', t);
    buildProfile(); initQueue(); renderAll(); renderLibrary();
    toast(next ? 'Liked.' : 'Like removed.');
  });
  $('#btnDislike').addEventListener('click', async () => {
    const item = state.queue[0];
    if (!item) return;
    const t = item.track;
    record('dislike', t);
    const inLib = state.tracks.some(x => x.id === t.id);
    if (inLib) await updateTrack(t.id, { disliked: true, liked: false });
    else state.remotePool = state.remotePool.filter(x => x.id !== t.id);
    toast('Noted — skipping and re-tuning.');
    advance({ skipped: true, autoplayNext: false });
    const next = state.queue[0];
    if (next) narrate(next, { force: true });
  });
  $('#btnSpeak').addEventListener('click', () => {
    unlockAudio();
    const item = state.queue[0];
    if (!item) {
      setCommentary('Nothing queued yet. Add music and I’ll start talking.');
      speak('Nothing queued yet. Add music and I will start talking.', {});
      return;
    }
    if (!audioIdle()) {
      toast('Commentary waits until the music stops — it never talks over a track.');
      setCommentary(djScript(item));
      return;
    }
    narrate(item, { force: true });
  });

  /* discover */
  $$('[data-discover]').forEach(b => {
    b.addEventListener('click', () => {
      const kind = b.dataset.discover;
      state.discovery.kind = kind;
      renderDiscoverOptions(kind);
      $('#discoverPanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
      /* run straight away for a snappy feel */
      runDiscover(kind);
    });
  });

  /* library */
  $('#searchInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); $('#btnSearch').click(); }
  });
  $('#searchInput').addEventListener('input', e => {
    state.search = e.target.value;
    state.libLimit = 40;
    renderLibrary();
  });
  $('#btnSearch').addEventListener('click', async () => {
    const q = $('#searchInput').value.trim();
    if (!q) { toast('Type a song, artist or paste an Apple Music link.'); return; }
    if (parseAppleUrl(q)) {
      await importAppleLink(q);
      $('#searchInput').value = '';
      state.search = '';
      renderLibrary();
      return;
    }
    state.search = q;
    state.libLimit = 40;
    go('library');
    renderLibrary();
    if (!filteredLibrary().length && navigator.onLine) {
      toast('Nothing local — searching iTunes…');
      try {
        const res = await itunesSearch(q, { limit: 20 });
        state.remotePool = dedupeTracks([...res, ...state.remotePool]);
        const box = $('#libraryList');
        if (!res.length) { toast('No results.', { kind: 'error' }); return; }
        box.innerHTML = `<div class="empty-line" style="padding-bottom:4px">Not in your library yet — results from the iTunes catalogue:</div>` +
          res.map(t => rowHTML(t, { remote: true })).join('');
        $('#libCount').textContent = `${res.length} catalogue results`;
        $('#btnShowMore').hidden = true;
      } catch (e) {
        toast('Search failed — check your connection.', { kind: 'error' });
      }
    }
  });
  $('#libFilters').addEventListener('click', e => {
    const b = e.target.closest('[data-filter]');
    if (!b) return;
    state.filter = b.dataset.filter;
    state.libLimit = 40;
    $$('#libFilters .chip').forEach(c => c.classList.toggle('active', c === b));
    renderLibrary();
  });
  $('#libSort').addEventListener('change', e => {
    state.sort = e.target.value;
    renderLibrary();
  });
  $('#btnShowMore').addEventListener('click', () => {
    state.libLimit += 40;
    renderLibrary();
  });

  /* row delegation (queue + library + discover share the pattern) */
  ['#queueList', '#libraryList', '#discoverResults'].forEach(sel => {
    const el = $(sel);
    if (el) el.addEventListener('click', handleRowClick);
  });

  /* settings: appearance */
  $('#accentSwatches').addEventListener('click', e => {
    const s = e.target.closest('[data-accent]');
    if (!s) return;
    settings.accent = s.dataset.accent;
    saveSettings(); applyAppearance(); renderAccentSwatches(); renderSettingsValues();
  });
  $('#setAccent').addEventListener('input', e => {
    settings.accent = e.target.value;
    saveSettings(); applyAppearance(); renderAccentSwatches();
  });
  $('#setBg').addEventListener('input', e => {
    settings.bg = parseFloat(e.target.value);
    $('#outBg').textContent = Math.round(settings.bg * 100) + '%';
    saveSettings(); applyAppearance();
  });
  $('#setReduceMotion').addEventListener('change', e => {
    settings.reduceMotion = e.target.checked;
    saveSettings(); applyAppearance();
  });

  /* settings: DJ */
  $('#setDjOn').addEventListener('change', e => {
    settings.djOn = e.target.checked; saveSettings();
    toast(settings.djOn ? 'DJ presenter on.' : 'DJ presenter muted — text only.');
  });
  $('#setPersonality').addEventListener('change', e => {
    settings.personality = e.target.value; saveSettings();
    const item = state.queue[0];
    if (item) { setCommentary(djScript(item)); }
  });
  $('#setVoice').addEventListener('change', e => {
    settings.voice = e.target.value; saveSettings();
  });
  $('#btnTestVoice').addEventListener('click', () => {
    unlockAudio();
    const sample = 'This is your Apple DJ. I’ll introduce tracks, explain picks and never talk over the music.';
    setCommentary(sample);
    if (!voiceSupported()) { toast('Speech synthesis isn’t available — commentary is text only.'); return; }
    speak(sample, {});
  });
  $('#setCommentary').addEventListener('change', e => {
    settings.commentary = e.target.value; saveSettings();
  });
  $('#setRate').addEventListener('input', e => {
    settings.rate = parseFloat(e.target.value);
    $('#outRate').textContent = settings.rate.toFixed(2) + '×';
    saveSettings();
  });
  $('#setPitch').addEventListener('input', e => {
    settings.pitch = parseFloat(e.target.value);
    $('#outPitch').textContent = settings.pitch.toFixed(2);
    saveSettings();
  });
  $('#setVolume').addEventListener('input', e => {
    settings.volume = parseFloat(e.target.value);
    $('#outVolume').textContent = Math.round(settings.volume * 100) + '%';
    saveSettings();
  });
  $('#setSpeakBefore').addEventListener('change', e => {
    settings.speakBefore = e.target.checked; saveSettings();
  });
  $('#setAutoplay').addEventListener('change', e => {
    settings.autoplay = e.target.checked; saveSettings();
  });

  /* settings: discovery */
  $('#setDiscovery').addEventListener('input', e => {
    settings.discovery = parseInt(e.target.value, 10);
    $('#outDiscovery').textContent = settings.discovery + '%';
    saveSettings();
  });
  $('#setDiscovery').addEventListener('change', () => {
    buildProfile(); initQueue(); renderAll();
  });
  $('#genreChips').addEventListener('click', e => {
    const b = e.target.closest('[data-pref]');
    if (!b) return;
    const g = b.dataset.pref;
    settings.genres = settings.genres.includes(g)
      ? settings.genres.filter(x => x !== g)
      : [...settings.genres, g];
    saveSettings();
    renderGenreChips();
    buildProfile(); initQueue(); renderAll();
  });

  /* settings: data */
  $('#btnExport').addEventListener('click', exportBackup);
  $('#btnImportFile').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const text = await f.text();
    e.target.value = '';
    await importText(text);
  });
  $('#btnResetLibrary').addEventListener('click', () => {
    confirmModal('Clear library?', 'Every song will be removed. Listening history and settings stay.', 'Clear library', async () => {
      await Store.clearTracks();
      state.tracks = [];
      state.remotePool = [];
      state.queue = [];
      stopAudio(); setPlaying(false); state.audioTrackId = null;
      buildProfile(); renderAll(); renderLibrary(); renderStats();
      setCommentary('Library cleared. Import something and we’ll start again.');
      toast('Library cleared.');
    });
  });
  $('#btnResetHistory').addEventListener('click', () => {
    confirmModal('Reset listening history?', 'Plays, opens, likes, skips and statistics will be erased. Songs stay in your library.', 'Reset history', async () => {
      await Store.clearEvents();
      state.events = [];
      for (const t of state.tracks) {
        t.plays = 0; t.opens = 0; t.skips = 0; t.played = false;
      }
      await Store.putTracks(state.tracks);
      buildProfile(); initQueue(); renderAll(); renderStats(); renderLibrary();
      toast('Listening history reset.');
    });
  });
  $('#btnResetAll').addEventListener('click', () => {
    confirmModal('Reset everything?', 'All Apple DJ data on this device — library, history and settings — will be deleted.', 'Delete all data', async () => {
      try { localStorage.removeItem(SETTINGS_KEY); } catch (e) {}
      await Store.clearTracks();
      await Store.clearEvents();
      try { localStorage.removeItem(LS_TRACKS); localStorage.removeItem(LS_EVENTS); } catch (e) {}
      location.reload();
    });
  });

  /* settings: app */
  $('#btnInstall').addEventListener('click', installApp);
  $('#btnAbout').addEventListener('click', showAbout);

  /* network indicator */
  const dot = $('#netDot');
  function syncNet() {
    if (!dot) return;
    dot.classList.toggle('offline', !navigator.onLine);
    dot.classList.toggle('online', navigator.onLine);
    dot.title = navigator.onLine ? 'Online' : 'Offline';
  }
  window.addEventListener('online', syncNet);
  window.addEventListener('offline', syncNet);
  syncNet();

  /* speech voice list can arrive late */
  if (voiceSupported()) {
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
  }
}

/* ------------------------------------------------------------------ auto discovery */
let autoDiscovered = false;
async function maybeAutoDiscover() {
  if (autoDiscovered || !navigator.onLine) return;
  if (state.tracks.length > 12) return;
  autoDiscovered = true;
  try {
    buildProfile();
    const artist = (profile.topArtists[0] || [])[0];
    if (!artist) return;
    toast('DJ is digging for new artists…');
    const list = await discoverSimilar(artist);
    const fresh = dedupeTracks(list).filter(t => !isKnown(t)).slice(0, 12);
    if (!fresh.length) return;
    state.remotePool = dedupeTracks([...fresh, ...state.remotePool]);
    initQueue();
    renderAll();
    toast(`${fresh.length} discoveries added to the rotation.`);
  } catch (e) { /* silent */ }
}

/* ------------------------------------------------------------------ install + about */
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredPrompt = e;
});

async function installApp() {
  if (deferredPrompt) {
    try {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      deferredPrompt = null;
      if (choice && choice.outcome === 'accepted') toast('Installing Apple DJ…');
    } catch (e) {
      toast('Installation was cancelled.');
    }
    return;
  }
  openModal(`${sheetHead('Install Apple DJ')}
    <div class="modal-body">
      <p><b>On iPhone:</b> tap the Share button in Safari, scroll down, then choose <b>Add to Home Screen</b>.</p>
      <p>Apple DJ runs entirely on this device. Once installed it launches full-screen and works offline — your library and history stay local.</p>
    </div>
    <div class="sheet-actions"><button class="btn primary" data-close>Got it</button></div>`);
}

function showAbout() {
  openModal(`${sheetHead('How Apple DJ works')}
    <div class="modal-body">
      <p><b>No Apple account access.</b> Apple DJ never connects to your Apple Music library. Reading your library or playing the full catalogue inside a web app requires a paid Apple Developer token and MusicKit — this app deliberately avoids both.</p>
      <p><b>What it does instead.</b> You import songs (CSV, JSON, manual entry or Apple Music links). Apple DJ resolves what it legally can from the free iTunes Search API: artwork, a 30-second preview and a link that opens the track in Apple Music. Those links do the actual playback in Apple’s app.</p>
      <p><b>Two different counters.</b> “Previews played” counts 30-second clips played here. “Opened in Apple Music” counts link opens. Apple DJ cannot see what you play inside Apple Music, and never claims to.</p>
      <p><b>Discovery</b> uses MusicBrainz tags (open, no key, CORS-friendly) and the iTunes Search API. Requests are throttled to respect their rate limits. Deezer’s public API doesn’t permit browser cross-origin calls, so it isn’t used.</p>
      <p><b>Voice</b> is the browser’s own speech synthesis — free, offline, no key. It never speaks over a playing track.</p>
      <p><b>Storage</b> is IndexedDB on this device (localStorage as a fallback). No backend, no tracking, no accounts. Use Settings → Data to export a backup.</p>
      <p>Apple DJ is an independent project, not affiliated with Apple Inc. Apple Music is a trademark of Apple Inc.</p>
    </div>
    <div class="sheet-actions"><button class="btn primary" data-close>Close</button></div>`);
}

/* ------------------------------------------------------------------ boot */
/* Bump APP_BUILD with every release so you can confirm which copy is running. */
const APP_VERSION = '1.1.0';
const APP_BUILD = 4;

async function init() {
  const v = $('#appVersion');
  if (v) v.textContent = `Version ${APP_VERSION} · build ${APP_BUILD}`;
  loadSettings();
  applyAppearance();
  await Store.init();

  try {
    state.tracks = (await Store.getTracks()).filter(t => t && t.title);
  } catch (e) { state.tracks = []; }
  try {
    state.events = await Store.getEvents();
  } catch (e) { state.events = []; }

  seedGenres();
  buildProfile();

  bindAudio();
  bindUI();

  renderModes();
  initQueue();
  renderAll();
  renderLibrary();
  renderSettingsValues();

  /* the hint text in the markup mentions Deezer — replace with what we actually use */
  const hint = $('#discoverHint');
  if (hint) hint.textContent = 'Uses MusicBrainz artist tags and the iTunes Search API. Requests are rate-limited on purpose. No account or key required.';

  setCommentary(state.tracks.length
    ? `I’ve got ${state.tracks.length} songs to work with. Hit play and I’ll take it from there.`
    : 'Your DJ is warming up. Add a few songs and I’ll take it from there.');

  record('session', null, { tracks: state.tracks.length }).catch(() => {});

  /* service worker */
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./service-worker.js').catch(() => {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}

})();
