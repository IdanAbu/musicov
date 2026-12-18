// Musicov — playback: queue, shuffle, repeat.
// Two engines: <audio> for your files and free streams, and the official YouTube player
// for full-length catalog songs (shown on screen while it plays, as YouTube requires).
export const P = { queue: [], i: -1, orig: null, shuffle: false, repeat: 'off', track: null, kind: 'audio', preview: false };
export const audio = new Audio();
audio.preload = 'auto';

let resolver = async () => null;
let artFor = () => '';
const fns = new Set();
export const on = f => fns.add(f);
const emit = (type, x) => fns.forEach(f => { try { f(type, x); } catch (e) { console.error(e); } });

let loadedId = null;
let seq = 0;
let errors = 0;
let startedId = null;
let resumeAt = 0;
let vol = 1;

// A tiny silent clip, played on the first tap so phones allow audio later.
const SILENT = (() => {
  const n = 800, b = new ArrayBuffer(44 + n * 2), v = new DataView(b);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
})();
const silent = () => audio.src === SILENT;
let unlocked = false;

export function unlock() {
  if (unlocked) return;
  unlocked = true;
  if (loadedId) return;
  audio.src = SILENT;
  const p = audio.play();
  if (p) p.then(() => { if (!loadedId) audio.pause(); }).catch(() => {});
}

export function setup(o) { resolver = o.resolve; artFor = o.art; }

/* ---------------- YouTube engine ---------------- */
const Y = { api: null, ready: null, p: null, state: -1, ids: [], k: 0, poll: 0, durSent: false };

function ytApi() {
  if (Y.api) return Y.api;
  Y.api = new Promise((res, rej) => {
    if (window.YT && window.YT.Player) { res(window.YT); return; }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { try { if (prev) prev(); } catch { /* ignore */ } res(window.YT); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => rej(new Error('YouTube player could not load'));
    document.head.appendChild(s);
    setTimeout(() => rej(new Error('YouTube player timeout')), 20000);
  });
  Y.api.catch(() => { Y.api = null; });
  return Y.api;
}

function ytPlayer() {
  if (Y.ready) return Y.ready;
  Y.ready = ytApi().then(YT => new Promise((res, rej) => {
    const el = document.getElementById('ytFrame');
    if (!el) { rej(new Error('no player slot')); return; }
    Y.p = new YT.Player(el, {
      width: '100%', height: '100%',
      playerVars: { playsinline: 1, rel: 0, iv_load_policy: 3, fs: 0, origin: location.origin },
      events: {
        onReady: () => res(Y.p),
        onStateChange: e => ytState(e.data),
        onError: e => ytError(e.data),
      },
    });
    setTimeout(() => rej(new Error('YouTube player timeout')), 20000);
  }));
  Y.ready.catch(() => { Y.ready = null; });
  return Y.ready;
}

let tapT = 0;
function ytStart(autoplay, at) {
  const id = Y.ids[Y.k];
  Y.durSent = false;
  clearTimeout(tapT);
  try {
    if (autoplay) Y.p.loadVideoById({ videoId: id, startSeconds: at || 0 });
    else Y.p.cueVideoById({ videoId: id, startSeconds: at || 0 });
  } catch (e) { console.warn(e); }
  // Some phones only start a video after a tap on the video itself.
  if (autoplay) tapT = setTimeout(() => { if (P.kind === 'yt' && Y.ids[Y.k] === id && (Y.state === -1 || Y.state === 5)) emit('needtap'); }, 1600);
}
function ytPollOn() {
  if (Y.poll) return;
  Y.poll = setInterval(() => {
    if (P.kind !== 'yt') return;
    emit('time');
    if (!Y.durSent && ytDur() > 0) { Y.durSent = true; emit('meta'); }
  }, 250);
}
function ytPollOff() { clearInterval(Y.poll); Y.poll = 0; }
function ytState(s) {
  Y.state = s;
  if (P.kind !== 'yt') return;
  if (s === 1) {
    ytPollOn();
    if (P.track && startedId !== P.track.id) { startedId = P.track.id; errors = 0; emit('start', P.track); }
  } else ytPollOff();
  emit('state');
  if (s === 0) next(true);
}
function ytError() {
  if (P.kind !== 'yt') return;
  if (Y.k < Y.ids.length - 1) { Y.k++; ytStart(true, 0); return; }
  const t = P.track;
  emit('error', t);
  setTimeout(() => { if (P.track === t) skipBroken(); }, 500);
}
const ytTime = () => { try { return Y.p?.getCurrentTime?.() || 0; } catch { return 0; } };
const ytDur = () => { try { return Y.p?.getDuration?.() || 0; } catch { return 0; } };
const ytPaused = () => !(Y.state === 1 || Y.state === 3);
export const ytId = () => (P.kind === 'yt' ? Y.ids[Y.k] || null : null);
// Load the YouTube player ahead of time so the first song starts without waiting for it.
export function warm() {
  if (Y.ready) return;
  const box = document.getElementById('yt');
  if (!box) return;
  box.hidden = false;
  box.classList.add('warm');
  ytPlayer().catch(() => {}).finally(() => {
    box.classList.remove('warm');
    if (P.kind !== 'yt') box.hidden = true;
  });
}
function ytStop() {
  ytPollOff();
  try { Y.p?.stopVideo?.(); } catch { /* ignore */ }
  Y.state = -1;
}

/* ---------------- shared controls ---------------- */
export const playing = () => !!loadedId && (P.kind === 'yt' ? !ytPaused() : !silent() && !audio.paused);
export function time() {
  if (!loadedId || loadedId !== P.track?.id) return resumeAt;
  if (P.kind === 'yt') return ytTime();
  return silent() ? resumeAt : audio.currentTime;
}
export function dur() {
  if (loadedId && loadedId === P.track?.id) {
    const d = P.kind === 'yt' ? ytDur() : audio.duration;
    if (Number.isFinite(d) && d > 0) return d;
  }
  return P.track?.duration || 0;
}

function shuffled(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// mode: 'keep' (respect shuffle setting), 'shuffle', 'play' (in order)
export function playList(list, start = 0, mode = 'keep') {
  list = list.filter(Boolean);
  if (!list.length) return;
  unlock();
  start = Math.min(Math.max(0, start | 0), list.length - 1);
  const sh = mode === 'shuffle' ? true : mode === 'play' ? false : P.shuffle;
  P.orig = list.slice();
  if (sh && mode === 'shuffle') P.queue = shuffled(list);
  else if (sh) P.queue = [list[start], ...shuffled(list.filter((_, k) => k !== start))];
  else P.queue = list.slice();
  P.i = sh ? 0 : start;
  P.shuffle = sh;
  errors = 0;
  resumeAt = 0;
  emit('queue');
  emit('mode');
  return load(true);
}

async function load(autoplay, at = 0) {
  const t = P.queue[P.i];
  if (!t) return;
  const my = ++seq;
  P.track = t;
  startedId = null;
  emit('track');
  let r = null;
  try { r = await resolver(t); } catch (e) { console.warn(e); }
  if (my !== seq) return;
  if (!r) { emit('error', t); return skipBroken(); }
  const kind = r.yt ? 'yt' : 'audio';
  if (P.kind === 'yt') ytStop(); else if (!silent()) audio.pause();
  P.kind = kind;
  P.preview = !!r.preview;
  loadedId = t.id;
  resumeAt = 0;
  emit('engine');
  if (kind === 'yt') {
    try { await ytPlayer(); } catch (e) {
      console.warn(e);
      if (my !== seq) return;
      emit('error', t);
      return skipBroken();
    }
    if (my !== seq) return;
    Y.ids = r.yt.slice();
    Y.k = 0;
    try { Y.p.setVolume(Math.round(vol * 100)); } catch { /* ignore */ }
    ytStart(autoplay, at);
    emit('state');
    return;
  }
  audio.src = r.src;
  if (at > 0) audio.addEventListener('loadedmetadata', () => { try { audio.currentTime = at; } catch { /* ignore */ } }, { once: true });
  meta(t);
  if (autoplay) {
    try { await audio.play(); }
    catch (e) { if (e.name === 'NotAllowedError') emit('blocked'); }
  } else emit('state');
}

function skipBroken() {
  errors++;
  if (errors >= P.queue.length) { errors = 0; pause(); emit('state'); return; }
  P.i = P.i < P.queue.length - 1 ? P.i + 1 : 0;
  return load(true);
}

export function pause() {
  if (P.kind === 'yt') { try { Y.p?.pauseVideo?.(); } catch { /* ignore */ } }
  else audio.pause();
}

export function toggle() {
  if (!P.track) return;
  unlock();
  if (loadedId !== P.track.id || (P.kind === 'audio' && silent())) return load(true, resumeAt);
  if (P.kind === 'yt') {
    try { if (ytPaused()) Y.p.playVideo(); else Y.p.pauseVideo(); } catch { /* ignore */ }
    return;
  }
  if (audio.paused) audio.play().catch(e => { if (e.name === 'NotAllowedError') emit('blocked'); });
  else audio.pause();
}

export function next(auto = false) {
  if (!P.queue.length) return;
  if (auto && P.repeat === 'one') {
    seek(0);
    if (P.kind === 'yt') { try { Y.p.playVideo(); } catch { /* ignore */ } } else audio.play().catch(() => {});
    return;
  }
  if (P.i < P.queue.length - 1) { P.i++; return load(true); }
  P.i = 0;
  return load(P.repeat === 'all' || !auto);
}

export function prev() {
  if (!P.queue.length) return;
  if (time() > 3 || P.i === 0) { seek(0); if (!playing()) toggle(); return; }
  P.i--;
  return load(true);
}

export function seek(sec) {
  sec = Math.max(0, sec || 0);
  if (!loadedId || loadedId !== P.track?.id || (P.kind === 'audio' && silent())) { resumeAt = sec; emit('time'); return; }
  if (P.kind === 'yt') { try { Y.p.seekTo(sec, true); } catch { /* ignore */ } }
  else { try { audio.currentTime = sec; } catch { /* ignore */ } }
  emit('time');
}

export function setVolume(v) {
  vol = Math.min(1, Math.max(0, v));
  audio.volume = vol;
  try { Y.p?.setVolume?.(Math.round(vol * 100)); } catch { /* ignore */ }
}

export function playNext(t) {
  if (!P.queue.length) return playList([t], 0, 'play');
  P.queue.splice(P.i + 1, 0, t);
  emit('queue');
}
export function addToQueue(t) {
  if (!P.queue.length) return playList([t], 0, 'play');
  P.queue.push(t);
  emit('queue');
}
export function jump(i) {
  if (i < 0 || i >= P.queue.length) return;
  P.i = i;
  return load(true);
}
export function removeAt(i) {
  if (i === P.i || i < 0 || i >= P.queue.length) return;
  P.queue.splice(i, 1);
  if (i < P.i) P.i--;
  emit('queue');
}

export function toggleShuffle() {
  if (!P.queue.length) { P.shuffle = !P.shuffle; emit('mode'); return; }
  const cur = P.queue[P.i];
  if (!P.shuffle) {
    P.orig = P.queue.slice();
    P.queue = [cur, ...shuffled(P.queue.filter((_, k) => k !== P.i))];
    P.i = 0;
    P.shuffle = true;
  } else {
    const base = (P.orig || []).filter(t => P.queue.includes(t));
    const extra = P.queue.filter(t => !base.includes(t));
    P.queue = [...base, ...extra];
    P.i = Math.max(0, P.queue.indexOf(cur));
    P.shuffle = false;
  }
  emit('queue');
  emit('mode');
}

export function cycleRepeat() {
  P.repeat = P.repeat === 'off' ? 'all' : P.repeat === 'all' ? 'one' : 'off';
  emit('mode');
}

export function restore(list, i, at, shuffle, repeat) {
  list = list.filter(Boolean);
  if (!list.length) return;
  P.queue = list;
  P.orig = list.slice();
  P.i = Math.min(Math.max(0, i | 0), list.length - 1);
  P.track = list[P.i];
  P.shuffle = !!shuffle;
  P.repeat = ['off', 'all', 'one'].includes(repeat) ? repeat : 'off';
  resumeAt = at > 0 ? at : 0;
  loadedId = null;
  emit('track');
  emit('mode');
  emit('state');
}

export function removeTrack(id) {
  P.orig = P.orig ? P.orig.filter(t => t.id !== id) : null;
  const idx = P.queue.findIndex(t => t.id === id);
  if (idx < 0) return;
  const wasCur = P.track?.id === id;
  P.queue.splice(idx, 1);
  if (wasCur) {
    seq++;
    if (P.kind === 'yt') ytStop();
    audio.pause();
    loadedId = null;
    if (!silent()) { audio.removeAttribute('src'); try { audio.load(); } catch { /* ignore */ } }
    if (!P.queue.length) { P.i = -1; P.track = null; }
    else { P.i = Math.min(idx, P.queue.length - 1); P.track = P.queue[P.i]; }
    resumeAt = 0;
    emit('track');
    emit('state');
  } else if (idx < P.i) P.i--;
  emit('queue');
}

/* lock screen / headphones (files and streams) */
const ms = navigator.mediaSession;
export function meta(t = P.track) {
  if (!ms || !t || P.kind !== 'audio') return;
  try {
    const art = artFor(t);
    ms.metadata = new MediaMetadata({ title: t.title || '', artist: t.artist || '', album: t.album || '', artwork: art ? [{ src: art, sizes: '512x512' }] : [] });
  } catch { /* unsupported */ }
}
if (ms) {
  const h = (a, f) => { try { ms.setActionHandler(a, f); } catch { /* unsupported */ } };
  h('play', () => { if (!playing()) toggle(); });
  h('pause', () => pause());
  h('previoustrack', () => prev());
  h('nexttrack', () => next());
  h('seekto', d => seek(d.seekTime));
  h('seekbackward', d => seek(time() - (d.seekOffset || 10)));
  h('seekforward', d => seek(time() + (d.seekOffset || 10)));
}
let lastPos = 0;
const audioOn = () => P.kind === 'audio' && !silent();

audio.addEventListener('ended', () => { if (audioOn()) next(true); });
audio.addEventListener('playing', () => {
  if (!audioOn()) return;
  if (P.track && startedId !== P.track.id) { startedId = P.track.id; errors = 0; emit('start', P.track); }
});
for (const ev of ['play', 'pause', 'waiting', 'playing']) audio.addEventListener(ev, () => {
  if (!audioOn()) return;
  if (ms) try { ms.playbackState = audio.paused ? 'paused' : 'playing'; } catch { /* ignore */ }
  emit('state');
});
audio.addEventListener('timeupdate', () => {
  if (!audioOn()) return;
  emit('time');
  const now = Date.now();
  if (ms?.setPositionState && now - lastPos > 4000 && Number.isFinite(audio.duration) && audio.duration > 0) {
    lastPos = now;
    try { ms.setPositionState({ duration: audio.duration, playbackRate: audio.playbackRate || 1, position: Math.min(audio.currentTime, audio.duration) }); } catch { /* ignore */ }
  }
});
audio.addEventListener('loadedmetadata', () => { if (audioOn()) emit('meta'); });
audio.addEventListener('error', () => {
  if (!audioOn() || !loadedId || !audio.getAttribute('src')) return;
  const t = P.track;
  emit('error', t);
  setTimeout(() => { if (P.track === t) skipBroken(); }, 500);
});
