// Musicov — app screens and interactions
import { $, $$, esc, uid, fmt, fmtLong, nSongs, norm, hash, hashBytes, debounce, isRTL, mb, cropSquare } from './util.js';
import * as store from './store.js';
import { readTags, fromName } from './tags.js';
import { isLRC, parseLRC, plainOf, lineAt } from './lyrics.js';
import * as net from './online.js';
import * as player from './player.js';

const P = player.P;
const ico = (n, c = '') => `<svg class="i${c ? ' ' + c : ''}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const coll = new Intl.Collator('he', { sensitivity: 'base', numeric: true });
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const S = {
  tracks: new Map(), pls: new Map(), remote: new Map(),
  recent: [], searches: [], set: { country: 'IL', sort: 'added', vol: 1, ytKey: '', previewOk: false },
  route: '', stack: [], q: '', seg: 'all', sq: 0, ctx: [], ctxName: [], edit: false, after: null, lfilter: '',
  np: false, npPushed: false, mode: '', lyFor: null, lines: null, lyIdx: -1, lyUser: 0, lyAvail: null,
  sandbox: false, scroll: new Map(), sheetClose: null, cache: new Map(), ytHidden: false, ytCorner: '',
  yt: { q: '', list: [], next: '' }, playName: '', quota: { day: '', units: 0 }, ytOut: '',
};
const T = id => S.tracks.get(id) || S.remote.get(id);
const lib = () => [...S.tracks.values()].filter(t => t.src === 'local' || t.src === 'demo');
const pday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());

/* ---------------- artwork ---------------- */
const artURLs = new Map();
async function artURL(id) {
  if (!id) return '';
  if (artURLs.has(id)) return artURLs.get(id);
  let u = '';
  try { const b = await store.get('art', id); if (b) u = URL.createObjectURL(b); } catch { /* none */ }
  artURLs.set(id, u);
  return u;
}
const artSync = t => (t ? t.artUrl || (t.art && artURLs.get(t.art)) || '' : '');
function artImg(t, px = 300) {
  const u = artSync(t);
  if (u) return `<img src="${esc(net.sz(u, px))}" alt="" loading="lazy" decoding="async">`;
  if (t?.art) return `<img data-art="${esc(t.art)}" alt="" decoding="async">`;
  return '';
}
const EQ = '<span class="eq"><b></b><b></b><b></b></span>';
const artHTML = (t, cls = '', px = 0) => `<span class="art${cls ? ' ' + cls : ''}">${artImg(t, px || (/\b(sm|xs)\b/.test(cls) ? 160 : 300))}${ico('note')}${EQ}</span>`;
const likedArt = (cls = '') => `<span class="art liked${cls ? ' ' + cls : ''}">${ico('heartf')}</span>`;
const mineArt = (cls = '') => `<span class="art mine${cls ? ' ' + cls : ''}">${ico('note')}</span>`;

function plArt(p, cls = '', px = 300) {
  if (p.cover) return `<span class="art${cls ? ' ' + cls : ''}"><img data-art="${esc(p.cover)}" alt="">${ico('playlist')}</span>`;
  const seen = new Set(), arts = [];
  for (const id of p.items) {
    const t = T(id);
    const key = t && (t.art || t.artUrl);
    if (key && !seen.has(key)) { seen.add(key); arts.push(t); }
    if (arts.length === 4) break;
  }
  if (arts.length === 4) return `<span class="art mosaic${cls ? ' ' + cls : ''}">${arts.map(t => artImg(t, px > 300 ? 300 : 160)).join('')}</span>`;
  if (arts.length) return `<span class="art${cls ? ' ' + cls : ''}">${artImg(arts[0], px)}${ico('playlist')}</span>`;
  return `<span class="art${cls ? ' ' + cls : ''}">${ico('playlist')}</span>`;
}

const io = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
  for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); fillArt(e.target); }
}, { rootMargin: '400px' }) : null;
function fillArt(img) {
  artURL(img.dataset.art).then(u => { if (u) img.src = u; else img.remove(); });
}
function hydrate(root) {
  for (const img of $$('img[data-art]', root)) { if (img.src) continue; io ? io.observe(img) : fillArt(img); }
  if (root.querySelector?.('.sarr')) arrows(root);
}
document.addEventListener('error', e => { if (e.target?.tagName === 'IMG') e.target.remove(); }, true);

async function saveArt(blob, dedupe) {
  let id;
  if (dedupe) {
    const u8 = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
    id = 'h' + hashBytes(u8) + blob.size.toString(36);
    if (await store.get('art', id)) return id;
  } else id = 'a' + uid();
  await store.put('art', blob, id);
  return id;
}
function artInUse(id) {
  for (const t of S.tracks.values()) if (t.art === id) return true;
  for (const p of S.pls.values()) if (p.cover === id) return true;
  return false;
}
async function dropArt(id) {
  if (!id || artInUse(id)) return;
  await store.del('art', id).catch(() => {});
  const u = artURLs.get(id);
  if (u) URL.revokeObjectURL(u);
  artURLs.delete(id);
}

/* colors taken from a cover */
const colorCache = new Map();
function artColors(src) {
  src = net.sz(src, 60);
  if (colorCache.has(src)) return colorCache.get(src);
  const pr = new Promise(res => {
    const im = new Image();
    if (!src.startsWith('blob:') && !src.startsWith('data:')) im.crossOrigin = 'anonymous';
    im.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 12;
        const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(im, 0, 0, 12, 12);
        const d = x.getImageData(0, 0, 12, 12).data;
        let best = null, bs = -1, r = 0, g = 0, b = 0;
        for (let i = 0; i < d.length; i += 4) {
          r += d[i]; g += d[i + 1]; b += d[i + 2];
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const sat = mx ? (mx - mn) / mx : 0, score = sat * (mx / 255);
          if (score > bs) { bs = score; best = [d[i], d[i + 1], d[i + 2]]; }
        }
        const n = d.length / 4;
        res(bs > 0.18 ? best : [r / n, g / n, b / n]);
      } catch { res(null); }
    };
    im.onerror = () => res(null);
    im.src = src;
  });
  colorCache.set(src, pr);
  return pr;
}
function hsl([r, g, b], L, minS = 0.35) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  s = s < 0.08 ? s : Math.max(minS, Math.min(0.7, s));
  return `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(L * 100)}%)`;
}
async function tintPage(src) {
  const v = $('#view');
  const route = S.route;
  if (!src) return;
  const c = await artColors(src);
  if (!c || S.route !== route) return;
  v.style.setProperty('--pc', hsl(c, 0.32));
}

/* ---------------- sources: your files and YouTube ---------------- */
const blobURLs = new Map();
async function resolveSrc(t) {
  if (t.src === 'local' || t.src === 'demo') {
    if (blobURLs.has(t.id)) return { src: blobURLs.get(t.id) };
    const b = await store.get('blobs', t.id);
    if (!b) return null;
    const u = URL.createObjectURL(b);
    blobURLs.set(t.id, u);
    if (blobURLs.size > 12) {
      for (const [k, v] of blobURLs) {
        if (k !== t.id && k !== P.track?.id) { URL.revokeObjectURL(v); blobURLs.delete(k); break; }
      }
    }
    return { src: u };
  }
  if (t.src === 'yt') return t.vid ? { yt: [t.vid] } : null;
  if (t.src === 'itunes') {
    if (ytReady()) {
      try { const v = await ytFor(t); if (v.length) return { yt: v }; }
      catch (e) { ytFail(e); }
    }
    return t.url ? { src: t.url, preview: true } : null;
  }
  return t.url ? { src: t.url } : null;
}

const ytOn = () => !!S.set.ytKey && !S.sandbox;
const ytReady = () => ytOn() && S.ytOut !== pday() && net.enabled();
const ytMap = new Map();
const saveYtMap = debounce(() => store.put('kv', [...ytMap].slice(-800), 'ytmap').catch(() => {}), 1500);
const YC = new Map();
const saveYC = debounce(() => store.put('kv', [...YC].slice(-150), 'ycache').catch(() => {}), 1500);
const saveQuota = debounce(() => store.put('kv', { ...S.quota }, 'quota').catch(() => {}), 1000);
net.onUsage(n => {
  const d = pday();
  if (S.quota.day !== d) S.quota = { day: d, units: 0 };
  S.quota.units += n;
  saveQuota();
});

async function ycached(key, ttl, fn) {
  const hit = YC.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.v;
  const v = await fn();
  YC.delete(key);
  YC.set(key, { at: Date.now(), v });
  saveYC();
  return v;
}
const ytKeyFor = (q, opts = {}) => 'q:' + (opts.long ? 'L' : '') + (opts.music ? 'M' : '') + (opts.region || '') + (opts.page || '') + ':' + norm(q);
// YouTube search with lengths; results are kept for 12 hours to save the daily quota.
async function ytSearchQ(q, opts = {}) {
  return ycached(ytKeyFor(q, opts), 12 * 3600e3, async () => {
    const r = await net.ytSearch(q, S.set.ytKey, opts);
    const items = r.items.map(net.ytTrack);
    fillDurations(items);
    return { items, next: r.next };
  });
}
function fillDurations(items) {
  const need = items.filter(t => !t.duration);
  if (!need.length || !ytReady()) return;
  net.ytDurations(need.map(t => t.vid), S.set.ytKey).then(d => {
    for (const t of need) {
      const x = d.get(t.vid);
      if (!x) continue;
      t.duration = x.dur;
      const rt = S.remote.get(t.id);
      if (rt && rt !== t) rt.duration = x.dur;
      for (const el of $$(`.row[data-id="${CSS.escape(t.id)}"] .t2`)) el.textContent = subOf(t);
    }
    saveYC();
  }).catch(() => { /* lengths are optional */ });
}

function matchVideo(t, list) {
  const wt = norm(t.title), wa = norm(t.artist);
  if (!wt) return null;
  return list.find(x => {
    const xt = norm(x.title), xa = norm(x.artist);
    const titleOk = xt && (xt === wt || xt.startsWith(wt) || wt.startsWith(xt));
    const artistOk = !wa || !xa || xa.includes(wa) || wa.includes(xa);
    return titleOk && artistOk;
  }) || null;
}
async function ytFor(t) {
  const saved = S.tracks.get(t.id);
  if (saved?.vids?.length) return saved.vids;
  if (ytMap.has(t.id)) return ytMap.get(t.id);
  let v = [];
  const near = matchVideo(t, S.yt.list || []);
  if (near) v = [near.vid];
  else v = await net.ytResolve(t, S.set.ytKey);
  if (v.length) { ytMap.set(t.id, v); saveYtMap(); }
  if (saved && v.length) { saved.vids = v; saveTrack(saved); }
  return v;
}
function ytFail(e) {
  const r = String(e?.reason || e?.message || '');
  if (/quota/i.test(r)) {
    S.ytOut = pday();
    toast('נגמרה המכסה היומית של YouTube. היא מתחדשת בעשר בבוקר, שעון ישראל.', 6000);
  } else if (e?.status === 400 || e?.status === 403) toast('יש בעיה במפתח של YouTube. אפשר לבדוק אותו בהגדרות.', 5000);
  else toast('לא הצלחנו להגיע ל־YouTube כרגע', 3500);
}

/* real album covers for YouTube songs */
const coverTried = new Set();
async function enrichCover(t) {
  if (!t || t.src !== 'yt' || t.cover || coverTried.has(t.id) || !net.enabled()) return;
  coverTried.add(t.id);
  try {
    const c = await net.findCover(t.artist, t.title);
    if (!c) return;
    for (const x of new Set([t, S.tracks.get(t.id), S.remote.get(t.id)])) {
      if (!x) continue;
      x.artUrl = c.artUrl;
      if (!x.album) x.album = c.album;
      x.cover = true;
    }
    const saved = S.tracks.get(t.id);
    if (saved) saveTrack(saved);
    for (const img of $$(`[data-id="${CSS.escape(t.id)}"] .art > img`)) img.src = net.sz(c.artUrl, img.closest('.sm,.qk') ? 160 : 300);
    if (P.track?.id === t.id) { updateTrackUI(); paintNP(P.track); }
  } catch { /* keep the video picture */ }
}

/* ---------------- toasts & sheets ---------------- */
let toastT;
function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove('on'), ms);
}

function sheet(html, o = {}) {
  const root = $('#sheet');
  closeSheet(true);
  root.innerHTML = `<div class="sh-bd" data-act="sheet-close"></div><div class="shp${o.cls ? ' ' + o.cls : ''}" role="dialog" aria-modal="true">${html}</div>`;
  root.classList.add('open');
  S.sheetClose = o.onClose || null;
  const panel = $('.shp', root);
  hydrate(panel);
  if (o.focus) setTimeout(() => $(o.focus, panel)?.focus(), 60);
  return panel;
}
function closeSheet(silent) {
  const root = $('#sheet');
  if (!root.classList.contains('open')) return;
  root.classList.remove('open');
  root.innerHTML = '';
  const f = S.sheetClose;
  S.sheetClose = null;
  if (!silent && f) f();
}
function trackHead(t) {
  return `<div class="sh-head">${artHTML(t, 'sm')}<span class="tx"><span class="t1" dir="auto">${esc(t.title || 'ללא שם')}</span><span class="t2" dir="auto">${esc([t.artist, t.album].filter(Boolean).join(' · '))}</span></span></div>`;
}
function actions(head, items) {
  items = items.filter(Boolean);
  const panel = sheet(`${head || ''}<div class="acts-list">${items.map((it, k) => it.href
    ? `<a class="act" href="${esc(it.href)}" target="_blank" rel="noopener">${ico(it.icon)}<span>${esc(it.label)}</span></a>`
    : `<button type="button" class="act${it.danger ? ' danger' : ''}" data-k="${k}">${ico(it.icon)}<span>${esc(it.label)}</span></button>`).join('')}</div><button type="button" class="act cancel" data-act="sheet-close">סגירה</button>`);
  panel.addEventListener('click', e => {
    const b = e.target.closest('[data-k]');
    if (!b) { if (e.target.closest('a.act')) closeSheet(); return; }
    const it = items[+b.dataset.k];
    closeSheet();
    try { const r = it.fn(); if (r && r.catch) r.catch(err => { console.error(err); toast('משהו השתבש'); }); }
    catch (err) { console.error(err); toast('משהו השתבש'); }
  });
}
function ask(title, text, ok = 'אישור', danger = true) {
  return new Promise(res => {
    const panel = sheet(`<div class="frm"><h3 class="sh-t">${esc(title)}</h3>${text ? `<p class="sub" style="margin:0">${esc(text)}</p>` : ''}<div class="frm-a"><button type="button" class="pill" data-act="sheet-close">ביטול</button><button type="button" class="pill${danger ? ' solid' : ''}" id="askOk">${esc(ok)}</button></div></div>`, { onClose: () => res(false) });
    $('#askOk', panel).onclick = () => { S.sheetClose = null; closeSheet(); res(true); };
  });
}
function pickFile(sel) {
  return new Promise(res => {
    const el = $(sel);
    el.value = '';
    const done = () => { el.removeEventListener('change', done); el.removeEventListener('cancel', cancel); res(el.files?.[0] || null); };
    const cancel = () => { el.removeEventListener('change', done); el.removeEventListener('cancel', cancel); res(null); };
    el.addEventListener('change', done);
    el.addEventListener('cancel', cancel);
    el.click();
  });
}

/* ---------------- persistence ---------------- */
const saveSettings = () => store.put('kv', { ...S.set }, 'settings').catch(() => {});
const saveRecent = debounce(() => store.put('kv', S.recent.slice(0, 40), 'recent').catch(() => {}), 800);
const saveTrack = t => { if (S.tracks.has(t.id)) return store.put('tracks', t).catch(e => console.warn(e)); };
const savePl = p => store.put('playlists', p).catch(e => console.warn(e));
function saveSession() {
  if (!P.track) { store.del('kv', 'session').catch(() => {}); return; }
  const ids = P.queue.filter(t => S.tracks.has(t.id)).map(t => t.id);
  if (!ids.length) return;
  const i = Math.max(0, ids.indexOf(P.track.id));
  store.put('kv', { ids: ids.slice(0, 600), i, at: player.time(), shuffle: P.shuffle, repeat: P.repeat, name: S.playName }, 'session').catch(() => {});
}
const saveSessionSoon = debounce(saveSession, 1500);

/* ---------------- routing ---------------- */
function tabOf(r) {
  if (!r || r === 'home') return 'home';
  if (r === 'search' || /^(cal|car|gen)-/.test(r)) return 'search';
  return 'library';
}
function go(r) {
  if (decodeURIComponent(location.hash.slice(1)) === r) { route(); return; }
  location.hash = r;
}
function back(to) {
  if (S.stack.length >= 2) history.back();
  else go(to || 'home');
}
const ROUTE_LABEL = { home: 'בית', search: 'חיפוש', library: 'הספרייה שלך', songs: 'השירים שלי', favs: 'שירים שאהבתי' };
function backLabel(def) {
  const p = S.stack[S.stack.length - 2];
  if (!p) return def;
  if (ROUTE_LABEL[p]) return ROUTE_LABEL[p];
  if (p.startsWith('pl-')) return S.pls.get(p.slice(3))?.name || 'חזרה';
  return 'חזרה';
}
function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h === 'now') {
    if (!S.route) { S.route = 'home'; S.stack = ['home']; render(); }
    if (P.track) { showNP(); return; }
    location.hash = S.route;
    return;
  }
  if (S.np) hideNP();
  let r = h || 'home';
  if (r === 'playlists' || r === 'artists' || r === 'albums') { S.lfilter = { playlists: 'pl', artists: 'ar', albums: 'al' }[r]; r = 'library'; }
  if (r === S.route && $('#view').dataset.r === r) { if (r === 'library') render(); return; }
  const st = S.stack;
  if (st.length >= 2 && st[st.length - 2] === r) st.pop();
  else if (st[st.length - 1] !== r) st.push(r);
  if (st.length > 50) st.splice(0, st.length - 50);
  S.scroll.set(S.route, $('#main').scrollTop);
  S.edit = false;
  S.route = r;
  render(true);
}
function render(restoreScroll) {
  const v = $('#view'), r = S.route;
  S.ctx = [];
  S.ctxName = [];
  S.after = null;
  v.style.removeProperty('--pc');
  let html;
  try { html = view(r); } catch (e) { console.error(e); html = `<div class="pg empty"><p>לא הצלחנו להציג את הדף.</p></div>`; }
  v.innerHTML = html;
  v.dataset.r = r;
  for (const b of $$('#nav > [data-to]')) b.classList.toggle('on', b.dataset.to === tabOf(r));
  hydrate(v);
  markNow();
  renderNavPls();
  const m = $('#main');
  if (restoreScroll) m.scrollTop = S.scroll.get(r) || 0;
  onScroll();
  const f = S.after;
  S.after = null;
  if (f) Promise.resolve().then(f).catch(e => console.error(e));
}
function view(r) {
  switch (r) {
    case 'home': return vHome();
    case 'search': return vSearch();
    case 'library': return vLibrary();
    case 'songs': return vSongs();
    case 'favs': return vFavs();
  }
  const k = r.slice(0, r.indexOf('-')), id = r.slice(r.indexOf('-') + 1);
  if (k === 'pl') return vPlaylist(id);
  if (k === 'ar') return vArtist(id);
  if (k === 'al') return vAlbum(id);
  if (k === 'cal') return vCatAlbum(id);
  if (k === 'car') return vCatArtist(id);
  if (k === 'gen') return vGenre(id);
  return vHome();
}

/* ---------------- building blocks ---------------- */
function ctx(list, name = '') { S.ctx.push(list.map(t => t.id)); S.ctxName.push(name); return S.ctx.length - 1; }
function badge(t) {
  if (t.src === 'itunes' && !ytReady()) return '<span class="bd">קטע</span>';
  return '';
}
function subOf(t, o = {}) {
  if (o.sub !== undefined) return o.sub;
  const parts = [t.artist];
  if (o.album && t.album) parts.push(t.album);
  if (t.src === 'yt' && t.duration) parts.push(fmt(t.duration));
  return parts.filter(Boolean).join(' · ');
}
function row(t, c, i, o = {}) {
  const sub = subOf(t, o);
  return `<div class="row${o.num ? ' num' : ''}" data-act="row" data-c="${c}" data-i="${i}" data-id="${esc(t.id)}"${o.pl ? ` data-pl="${esc(o.pl)}"` : ''} role="button" tabindex="0">
    ${o.num ? `<span class="no">${o.num}</span>` : artHTML(t, 'sm')}
    <span class="tx"><span class="t1" dir="auto">${esc(t.title || 'ללא שם')}</span>${sub ? `<span class="t2" dir="auto">${t.explicit ? '<i class="ex" title="תוכן בוטה">E</i>' : ''}${esc(sub)}</span>` : ''}</span>
    ${badge(t)}
    <button type="button" class="ib more" data-act="more" data-id="${esc(t.id)}"${o.pl ? ` data-pl="${esc(o.pl)}"` : ''} aria-label="אפשרויות">${ico('more')}</button>
  </div>`;
}
function tcard(t, c, i) {
  return `<div class="card" data-act="row" data-c="${c}" data-i="${i}" data-id="${esc(t.id)}" role="button" tabindex="0">${artHTML(t)}<span class="t1" dir="auto">${esc(t.title || 'ללא שם')}</span><span class="t2" dir="auto">${esc(t.artist || '')}</span></div>`;
}
function plcard(p) {
  return `<a class="card" href="#pl-${esc(p.id)}">${plArt(p)}<span class="t1" dir="auto">${esc(p.name)}</span><span class="t2">פלייליסט · ${nSongs(p.items.length)}</span></a>`;
}
const newPlCard = () => `<button type="button" class="card new" data-act="new-pl"><span class="art">${ico('plus')}</span><span class="t1">פלייליסט חדש</span></button>`;
function arrows(root = document) {
  for (const sec of $$('.sec', root)) {
    const sh = sec.querySelector('.shelf'), a = sec.querySelector('.sarr');
    if (sh && a) a.hidden = sh.scrollWidth <= sh.clientWidth + 4;
  }
}
addEventListener('resize', debounce(() => arrows(), 200));
function shelf(title, items, o = {}) {
  if (!items.length) return '';
  const head = o.more ? `<span>${esc(title)}</span><a class="lnk" href="#${o.more}">הכל</a>` : `<span>${esc(title)}</span>`;
  return `<section class="sec"${o.id ? ` id="${o.id}"` : ''}><h2 class="sh">${head}<span class="sarr"><button type="button" class="ib" data-act="shelf" data-d="-1" aria-label="הקודם">${ico('back')}</button><button type="button" class="ib" data-act="shelf" data-d="1" aria-label="הבא">${ico('chev')}</button></span></h2>${o.sub ? `<p class="sub">${esc(o.sub)}</p>` : ''}<div class="shelf${o.rows ? ' rows' : ''}">${items.join('')}</div></section>`;
}
const addBtn = () => `<button type="button" class="ib" data-act="add-files" aria-label="הוספת שירים מהמכשיר">${ico('plus')}</button>`;
const setBtn = () => `<button type="button" class="ib" data-act="settings" aria-label="הגדרות">${ico('gear')}</button>`;
const logoSpan = () => `<span class="logo" aria-hidden="true"><svg class="i"><use href="#i-logo"/></svg></span>`;
function top(title, actionsHTML = '') {
  return `<header class="top">${logoSpan()}<h1 class="lt">${esc(title)}</h1><span class="top-a">${actionsHTML}</span></header>`;
}
function bar(title, to, label, actionsHTML = '') {
  return `<div class="bar"><button type="button" class="back" data-act="back" data-to="${esc(to)}" aria-label="חזרה ל${esc(backLabel(label))}">${ico('back')}<span>${esc(backLabel(label))}</span></button><span class="bt" dir="auto">${esc(title)}</span><span class="bar-a">${actionsHTML}</span></div>`;
}
// Page header in the style of a playlist page: cover, title, details, and the action row.
function phead(o) {
  const cover = o.coverHTML ? `<${o.coverAct ? 'button type="button"' : 'span'} class="cover${o.round ? ' round' : ''}"${o.coverAct || ''}>${o.coverHTML}${o.coverEdit ? `<span class="cover-edit">${ico('image')}</span>` : ''}</${o.coverAct ? 'button' : 'span'}>` : '';
  return `<div class="phead">${cover}<h1 class="ptitle" dir="auto">${esc(o.title)}</h1>${o.desc ? `<p class="pdesc" dir="auto">${esc(o.desc)}</p>` : ''}<div class="pmeta">${o.metaHTML || ''}</div>${o.c !== undefined ? pact(o.c, o.extra || '') : ''}</div>`;
}
function pact(c, extra = '') {
  return `<div class="pact">${extra}<span class="sp"></span><button type="button" class="ib" data-act="shuf-ctx" data-c="${c}" aria-label="ערבוב">${ico('shuffle')}</button><button type="button" class="playbig" data-act="play-ctx" data-c="${c}" aria-label="נגן">${ico('play')}</button></div>`;
}
const metaBrand = txt => `${logoSpan()}<b>Musicov</b>${txt ? ` · ${esc(txt)}` : ''}`;
function sortTracks(list, by) {
  const l = list.slice();
  if (by === 'title') l.sort((a, b) => coll.compare(a.title || '', b.title || ''));
  else if (by === 'artist') l.sort((a, b) => coll.compare(a.artist || '', b.artist || '') || coll.compare(a.album || '', b.album || '') || (a.trackNo || 0) - (b.trackNo || 0));
  else l.sort((a, b) => (b.added || 0) - (a.added || 0));
  return l;
}
function groups() {
  const ar = new Map(), al = new Map();
  for (const t of lib()) {
    const an = (t.artist || '').trim() || 'אמן לא ידוע';
    const ak = hash(norm(an) || an);
    if (!ar.has(ak)) ar.set(ak, { key: ak, name: an, tracks: [] });
    ar.get(ak).tracks.push(t);
    if (t.album) {
      const aa = (t.albumArtist || t.artist || '').trim();
      const bk = hash(norm(t.album) + '|' + norm(aa));
      if (!al.has(bk)) al.set(bk, { key: bk, name: t.album, artist: aa, year: t.year, genre: t.genre, tracks: [] });
      al.get(bk).tracks.push(t);
    }
  }
  return { ar, al };
}
const firstArt = list => list.find(t => t.art || t.artUrl) || list[0];
const notFound = (to, label) => bar('', to, label) + `<div class="pg empty" style="padding-top:60px"><p>הדף הזה לא קיים יותר.</p></div>`;
const favList = () => [...S.tracks.values()].filter(t => t.fav).sort((a, b) => (b.favAt || 0) - (a.favAt || 0));

/* ---------------- home ---------------- */
function greet() {
  const h = new Date().getHours();
  return h < 5 ? 'לילה טוב' : h < 12 ? 'בוקר טוב' : h < 17 ? 'צהריים טובים' : h < 21 ? 'ערב טוב' : 'לילה טוב';
}
function homeActions() {
  return `${!S.sandbox && !standalone() ? `<button type="button" class="ib" data-act="install" aria-label="התקנה על הטלפון">${ico('install')}</button>` : ''}${addBtn()}${setBtn()}`;
}
function startCard() {
  if (S.sandbox) return '';
  const yt = ytOn(), inst = standalone(), files = lib().length > 0;
  if (yt && inst) return '';
  const step = (done, n, title, text, btn) => `<div class="step${done ? ' done' : ''}"><span class="n">${done ? ico('check') : n}</span><span class="tx"><b>${title}</b><span>${text}</span></span>${done ? '' : btn}</div>`;
  return `<section class="start"><h2>מתחילים עם Musicov</h2><p>שלושה צעדים, ואז כל שיר בעולם מתנגן כאן במלואו.</p>
    ${step(yt, 1, 'חיבור YouTube', 'חיפוש וניגון של כל שיר. פעם אחת, בערך 5 דקות.', `<button type="button" class="pill white" data-act="yt-setup">חיבור</button>`)}
    ${step(inst, 2, 'התקנה על הטלפון', 'נפתחת מהאייקון, במסך מלא.', `<button type="button" class="pill white" data-act="install">התקנה</button>`)}
    ${step(files, 3, 'השירים שלך (לא חובה)', 'קבצי מוזיקה מהטלפון.', `<button type="button" class="pill" data-act="add-files">הוספה</button>`)}
  </section>`;
}
function quickTiles() {
  const out = [];
  const favs = favList();
  if (favs.length) out.push(`<a class="qk" href="#favs">${likedArt()}<span class="q">שירים שאהבתי</span></a>`);
  if (lib().length) out.push(`<a class="qk" href="#songs">${mineArt()}<span class="q">השירים שלי</span></a>`);
  const pls = [...S.pls.values()].sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, 4);
  for (const p of pls) out.push(`<a class="qk" href="#pl-${esc(p.id)}">${plArt(p, '', 160)}<span class="q" dir="auto">${esc(p.name)}</span></a>`);
  const rec = S.recent.map(T).filter(Boolean).slice(0, 8 - out.length);
  if (rec.length) {
    const c = ctx(rec, 'שמעת לאחרונה');
    rec.forEach((t, i) => out.push(`<div class="qk" data-act="row" data-c="${c}" data-i="${i}" data-id="${esc(t.id)}" role="button" tabindex="0">${artHTML(t, '', 160)}<span class="q" dir="auto">${esc(t.title)}</span></div>`));
  }
  return out.length >= 2 ? `<div class="quick">${out.slice(0, 8).join('')}</div>` : '';
}
function vHome() {
  let h = `<div class="tint"></div>` + top(greet(), homeActions()) + '<div class="pg">';
  h += startCard();
  h += quickTiles();
  const rec = S.recent.map(T).filter(Boolean).slice(0, 16);
  if (rec.length) { const c = ctx(rec, 'שמעת לאחרונה'); h += shelf('שמעת לאחרונה', rec.map((t, i) => tcard(t, c, i))); }
  if (net.enabled()) h += `<div id="ytTrend"></div><div id="charts"></div>`;
  const pls = [...S.pls.values()].sort((a, b) => (b.updated || 0) - (a.updated || 0));
  h += shelf('הפלייליסטים שלך', [newPlCard(), ...pls.map(plcard)], { more: 'playlists' });
  const added = sortTracks(lib(), 'added').slice(0, 16);
  if (added.length) { const c = ctx(added, 'השירים שלי'); h += shelf('השירים שלי', added.map((t, i) => tcard(t, c, i)), { more: 'songs' }); }
  if (S.sandbox) h += sandboxNote();
  if (net.enabled()) S.after = loadHomeOnline;
  return h + '</div>';
}
async function cached(key, ms, fn) {
  const hit = S.cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.v;
  const v = await fn();
  S.cache.set(key, { at: Date.now(), v });
  return v;
}
const CC = { IL: 'בישראל', US: 'בארצות הברית', GB: 'בבריטניה', FR: 'בצרפת', DE: 'בגרמניה' };
async function loadHomeOnline() {
  const r = S.route;
  const jobs = [ycached('charts:' + net.state.country, 6 * 3600e3, net.charts)];
  if (ytReady()) jobs.push(ycached('trend:' + net.state.country, 3 * 3600e3, () => net.ytTrending(S.set.ytKey, net.state.country)));
  const [ch, tr] = await Promise.allSettled(jobs);
  if (S.route !== r) return;
  const a = $('#ytTrend'), b = $('#charts');
  if (a && tr?.status === 'fulfilled' && tr.value.length) {
    const list = tr.value.slice(0, 20);
    list.forEach(t => S.remote.set(t.id, t));
    const c = ctx(list, 'חם עכשיו ב־YouTube');
    a.innerHTML = shelf('חם עכשיו ב־YouTube ' + (CC[net.state.country] || ''), list.map((t, i) => tcard(t, c, i)));
  } else if (tr?.status === 'rejected') ytFail(tr.reason);
  if (b && ch.status === 'fulfilled' && ch.value.length) {
    const list = ch.value.slice(0, 20);
    list.forEach(t => S.remote.set(t.id, t));
    const c = ctx(list, 'הלהיטים ' + (CC[net.state.country] || ''));
    b.innerHTML = shelf('הלהיטים ' + (CC[net.state.country] || ''), list.map((t, i) => row(t, c, i, { num: i + 1 })), { rows: true });
  }
  hydrate($('#view'));
  markNow();
}
function sandboxNote() {
  return `<div class="card-note"><h3>כל שיר מכל העולם</h3><p>בתוך חלון של Claude לאפליקציה אין גישה לאינטרנט, אז כאן היא מנגנת רק שירים שהוספת. באתר של Musicov יש חיפוש של כל שיר ב־YouTube, ניגון מלא ומילים.</p></div>`;
}

/* ---------------- library ---------------- */
function vLibrary() {
  const L = lib();
  const { ar, al } = groups();
  const f = S.lfilter;
  let h = top('הספרייה שלך', `<button type="button" class="ib" data-act="lib-add" aria-label="יצירה והוספה">${ico('plus')}</button>${setBtn()}`);
  h += `<div class="pg"><div class="lchips">${[['pl', 'פלייליסטים'], ['ar', 'אמנים'], ['al', 'אלבומים']].map(([k, l]) => `<button type="button" class="chip${f === k ? ' on' : ''}" data-act="lfilter" data-k="${k}">${l}</button>`).join('')}</div><div class="list">`;
  const lrow = (href, art, t1, t2) => `<a class="lrow" href="${href}">${art}<span class="tx"><span class="t1" dir="auto">${esc(t1)}</span><span class="t2" dir="auto">${esc(t2)}</span></span></a>`;
  const items = [];
  if (!f || f === 'pl') {
    items.push(lrow('#favs', likedArt(), 'שירים שאהבתי', 'פלייליסט · ' + nSongs(favList().length)));
    if (L.length) items.push(lrow('#songs', mineArt(), 'השירים שלי', 'קבצים מהמכשיר · ' + nSongs(L.length)));
    for (const p of [...S.pls.values()].sort((a, b) => (b.updated || 0) - (a.updated || 0))) items.push(lrow('#pl-' + p.id, plArt(p, '', 160), p.name, 'פלייליסט · ' + nSongs(p.items.length)));
  }
  if (!f || f === 'ar') for (const a of [...ar.values()].sort((x, y) => coll.compare(x.name, y.name))) items.push(lrow('#ar-' + a.key, artHTML(firstArt(a.tracks), 'round', 160), a.name, 'אמן'));
  if (!f || f === 'al') for (const x of [...al.values()].sort((p, q) => coll.compare(p.name, q.name))) items.push(lrow('#al-' + x.key, artHTML(firstArt(x.tracks), '', 160), x.name, 'אלבום · ' + x.artist));
  h += items.join('') + '</div>';
  if (!S.pls.size && !L.length && !favList().length) h += `<div class="empty"><b>הספרייה עוד ריקה</b><p>שומרים כאן שירים שאוהבים, פלייליסטים ושירים מהטלפון.</p><div class="frm-row" style="justify-content:center"><button type="button" class="pill white" data-act="new-pl">פלייליסט חדש</button><button type="button" class="pill" data-act="add-files">הוספת שירים מהטלפון</button></div></div>`;
  return h + '</div>';
}
function vSongs() {
  const L = sortTracks(lib(), S.set.sort);
  const c = ctx(L, 'השירים שלי');
  let h = bar('השירים שלי', 'library', 'הספרייה שלך', addBtn()) + phead({ title: 'השירים שלי', coverHTML: mineArt(), metaHTML: metaBrand(nSongs(L.length)), c: L.length ? c : undefined }) + '<div class="pg">';
  if (!L.length) return h + `<div class="empty"><p>אפשר להוסיף קבצי MP3, M4A, FLAC, WAV או OGG מהטלפון, יחד עם קבצי מילים ‎.lrc.</p><button type="button" class="pill white" data-act="add-files">${ico('upload')}הוספת שירים</button></div></div>`;
  h += `<div class="chips">${[['added', 'נוספו לאחרונה'], ['title', 'שם השיר'], ['artist', 'אמן']].map(([k, l]) => `<button type="button" class="chip${S.set.sort === k ? ' on' : ''}" data-act="sort" data-k="${k}">${l}</button>`).join('')}</div>`;
  h += `<div class="list">${L.map((t, i) => row(t, c, i)).join('')}</div>`;
  return h + '</div>';
}
function vFavs() {
  const list = favList();
  const c = ctx(list, 'שירים שאהבתי');
  $('#view')?.style.setProperty('--pc', '#1c6b3d');
  S.after = () => $('#view').style.setProperty('--pc', '#1c6b3d');
  let h = bar('שירים שאהבתי', 'library', 'הספרייה שלך') + phead({ title: 'שירים שאהבתי', coverHTML: likedArt(), metaHTML: metaBrand(nSongs(list.length)), c: list.length ? c : undefined }) + '<div class="pg">';
  if (!list.length) return h + `<div class="empty"><b>שירים שאוהבים יופיעו כאן</b><p>לוחצים על הלב ליד שיר כדי לשמור אותו.</p></div></div>`;
  return h + `<div class="list">${list.map((t, i) => row(t, c, i)).join('')}</div></div>`;
}
function vPlaylist(id) {
  const p = S.pls.get(id);
  if (!p) return notFound('library', 'הספרייה שלך');
  const items = p.items.map(T).filter(Boolean);
  const c = ctx(items, p.name);
  const dur = items.reduce((s, t) => s + (t.duration || 0), 0);
  const extra = `<button type="button" class="ib" data-act="pl-add" data-id="${esc(p.id)}" aria-label="הוספת שירים">${ico('pladd')}</button><button type="button" class="ib${S.edit ? ' on' : ''}" data-act="pl-edit" aria-label="עריכת הסדר">${ico(S.edit ? 'check' : 'edit')}</button><button type="button" class="ib" data-act="pl-more" data-id="${esc(p.id)}" aria-label="אפשרויות">${ico('more')}</button>`;
  let h = bar(p.name, 'library', 'הספרייה שלך') + phead({
    title: p.name, desc: p.desc, coverHTML: plArt(p, '', 600), coverEdit: true, coverAct: ` data-act="pl-cover" data-id="${esc(p.id)}" aria-label="שינוי תמונת הפלייליסט"`,
    metaHTML: metaBrand(nSongs(items.length) + (dur ? ', ' + fmtLong(dur) : '')), c, extra,
  }) + '<div class="pg">';
  if (!items.length) h += `<div class="empty"><b>בואו נמלא את הפלייליסט</b><button type="button" class="pill white" data-act="pl-add" data-id="${esc(p.id)}">הוספת שירים</button></div>`;
  else if (S.edit) h += `<div class="list">${items.map((t, i) => `<div class="row ed" data-id="${esc(t.id)}">${artHTML(t, 'sm')}<span class="tx"><span class="t1" dir="auto">${esc(t.title)}</span><span class="t2" dir="auto">${esc(t.artist || '')}</span></span><button type="button" class="ib" data-act="pl-move" data-pl="${esc(p.id)}" data-i="${i}" data-d="-1" aria-label="הזזה למעלה"${i ? '' : ' disabled'}>${ico('up')}</button><button type="button" class="ib" data-act="pl-move" data-pl="${esc(p.id)}" data-i="${i}" data-d="1" aria-label="הזזה למטה"${i < items.length - 1 ? '' : ' disabled'}>${ico('dn')}</button><button type="button" class="ib rm" data-act="pl-rm" data-pl="${esc(p.id)}" data-i="${i}" aria-label="הסרה מהפלייליסט">${ico('remove')}</button></div>`).join('')}</div>`;
  else h += `<div class="list">${items.map((t, i) => row(t, c, i, { pl: p.id })).join('')}</div>`;
  const src = p.cover ? null : artSync(firstArt(items) || {});
  S.after = async () => { const u = p.cover ? await artURL(p.cover) : src; tintPage(u); };
  return h + '</div>';
}
function vArtist(key) {
  const { ar, al } = groups();
  const a = ar.get(key);
  if (!a) return notFound('library', 'הספרייה שלך');
  const songs = sortTracks(a.tracks, 'artist');
  const c = ctx(songs, a.name);
  const albums = [...al.values()].filter(x => x.tracks.some(t => a.tracks.includes(t)));
  const fa = firstArt(a.tracks);
  let h = bar(a.name, 'library', 'הספרייה שלך') + phead({ title: a.name, coverHTML: artHTML(fa, 'round', 600), round: true, metaHTML: esc(nSongs(songs.length)) + ' בספרייה', c, extra: ytOn() ? `<button type="button" class="chip" data-act="artist-yt" data-q="${esc(a.name)}">${ico('search')}עוד ב־YouTube</button>` : '' }) + '<div class="pg">';
  h += `<section class="sec" style="margin-top:8px"><h2 class="sh"><span>שירים</span></h2><div class="list">${songs.map((t, i) => row(t, c, i, { sub: t.album || '' })).join('')}</div></section>`;
  if (albums.length) h += shelf('אלבומים', albums.map(x => `<a class="card" href="#al-${x.key}">${artHTML(firstArt(x.tracks))}<span class="t1" dir="auto">${esc(x.name)}</span><span class="t2">${esc(x.year || '')}</span></a>`));
  S.after = () => tintPage(artSync(fa));
  return h + '</div>';
}
function vAlbum(key) {
  const x = groups().al.get(key);
  if (!x) return notFound('library', 'הספרייה שלך');
  const songs = x.tracks.slice().sort((a, b) => (a.trackNo || 999) - (b.trackNo || 999) || coll.compare(a.title, b.title));
  const c = ctx(songs, x.name);
  const dur = songs.reduce((s, t) => s + (t.duration || 0), 0);
  const akey = hash(norm(x.artist) || x.artist);
  const fa = firstArt(songs);
  let h = bar(x.name, 'library', 'הספרייה שלך') + phead({ title: x.name, coverHTML: artHTML(fa, '', 600), metaHTML: `${x.artist ? `<a href="#ar-${akey}" dir="auto">${esc(x.artist)}</a> · ` : ''}${esc([x.year, nSongs(songs.length), fmtLong(dur)].filter(Boolean).join(', '))}`, c }) + '<div class="pg">';
  h += `<div class="list">${songs.map((t, i) => row(t, c, i, { num: t.trackNo || i + 1, sub: t.artist !== x.artist ? t.artist : '' })).join('')}</div></div>`;
  S.after = () => tintPage(artSync(fa));
  return h;
}

/* ---------------- search ---------------- */
// Genres: each one is a live YouTube search (nothing here is a fixed list).
const CATS = [
  ['israeli', 'ישראלי', '#e13300', 'שירים ישראליים', { music: true, region: 'IL' }],
  ['mizrahi', 'מזרחית', '#8d67ab', 'מזרחית להיטים', { music: true, region: 'IL' }],
  ['trance', 'טראנס', '#1e3264', 'trance music', { music: true }],
  ['psy', 'פסיי־טראנס', '#477d95', 'psytrance', { music: true }],
  ['sets', 'סטים של DJ', '#af2896', 'DJ set', { long: true }],
  ['remix', 'רמיקסים', '#e8115b', 'remix', { music: true }],
  ['edm', 'אלקטרוני', '#0d73ec', 'electronic dance music', { music: true }],
  ['hiphop', 'היפ הופ', '#ba5d07', 'hip hop', { music: true }],
  ['pop', 'פופ בינלאומי', '#27856a', 'pop hits', { music: true }],
  ['latin', 'לטיני', '#e91429', 'reggaeton', { music: true }],
  ['chill', 'צ׳יל', '#503750', 'chill music', { music: true }],
  ['rock', 'רוק', '#7d4b32', 'rock music', { music: true }],
];
const catOf = k => CATS.find(c => c[0] === k);
function catImg(k) {
  const c = catOf(k);
  const hit = c && YC.get(ytKeyFor(c[3], c[4]));
  return hit?.v?.items?.find(t => t.artUrl)?.artUrl || '';
}

function vSearch() {
  const online = net.enabled();
  if (!online) S.seg = 'lib';
  let h = `<header class="top" style="padding-bottom:6px">${logoSpan()}<h1 class="lt">חיפוש</h1></header>`;
  h += `<div class="sbox"><label class="sf">${ico('search')}<input id="q" type="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${online ? 'מה בא לך לשמוע?' : 'חיפוש בשירים שלך ובמילים'}" value="${esc(S.q)}" aria-label="חיפוש"><button type="button" class="ib" data-act="q-clear" aria-label="ניקוי החיפוש"${S.q ? '' : ' hidden'}>${ico('close')}</button></label>`;
  if (online) h += `<div class="seg" role="tablist"><button type="button" role="tab" data-act="seg" data-s="all" class="${S.seg !== 'lib' ? 'on' : ''}">הכל</button><button type="button" role="tab" data-act="seg" data-s="lib" class="${S.seg === 'lib' ? 'on' : ''}">הספרייה שלך</button></div>`;
  h += `</div><div class="pg" id="sres"></div>`;
  S.after = () => {
    const q = $('#q');
    q.addEventListener('input', () => {
      S.q = q.value;
      $('[data-act=q-clear]').hidden = !S.q;
      runInstant();
      if (ytReady() && S.seg !== 'lib') runYT();
    });
    q.addEventListener('keydown', e => { if (e.key === 'Enter') { q.blur(); rememberSearch(); doSearch(); doYT(); } });
    doSearch();
  };
  return h;
}
const runInstant = debounce(() => doSearch(), 300);
const runYT = debounce(() => doYT(), 900);
function rememberSearch() {
  const q = S.q.trim();
  if (q.length < 2) return;
  S.searches = [q, ...S.searches.filter(x => x !== q)].slice(0, 10);
  store.put('kv', S.searches, 'searches').catch(() => {});
}

async function doSearch() {
  const box = $('#sres');
  if (!box) return;
  const q = S.q.trim();
  const my = ++S.sq;
  if (!q) { box.innerHTML = searchHome(); hydrate(box); return; }
  if (S.seg === 'lib' || !net.enabled()) { box.innerHTML = libResults(q); hydrate(box); markNow(); return; }
  if (!$('#sIt')) box.innerHTML = '<div id="sYt"></div><div id="sIt"></div>';
  const it = $('#sIt');
  if (!it.dataset.q) it.innerHTML = '<div class="spin" role="status" aria-label="מחפש"></div>';
  let songs = null;
  try { songs = await cached('s:' + net.state.country + ':' + q.toLowerCase(), 600e3, () => net.searchSongs(q, 25)); } catch { songs = null; }
  if (my !== S.sq || !$('#sIt')) return;
  it.dataset.q = q;
  it.innerHTML = itResults(q, songs);
  hydrate(it);
  markNow();
  const yb = $('#sYt');
  if (!ytReady()) { yb.innerHTML = ytOn() ? '' : connectCard(); return; }
  const hit = YC.get(ytKeyFor(q));
  if (hit && Date.now() - hit.at < 12 * 3600e3) { S.yt = { q, list: hit.v.items, next: hit.v.next }; renderYT(); }
  else if (S.yt.q !== q || !S.yt.list.length) yb.innerHTML = `<section class="sec"><h2 class="sh"><span>ב־YouTube</span></h2><div class="spin" role="status" aria-label="מחפש ב־YouTube"></div></section>`;
}
async function doYT() {
  const q = S.q.trim();
  if (q.length < 2 || S.seg === 'lib' || !ytReady() || S.route !== 'search') return;
  if (S.yt.q === q && S.yt.list.length) { renderYT(); return; }
  const box = $('#sYt');
  if (box && !box.querySelector('.spin')) box.innerHTML = `<section class="sec"><h2 class="sh"><span>ב־YouTube</span></h2><div class="spin" role="status" aria-label="מחפש ב־YouTube"></div></section>`;
  try {
    const r = await ytSearchQ(q);
    if (S.q.trim() !== q) return;
    S.yt = { q, list: r.items, next: r.next };
    renderYT();
  } catch (e) {
    ytFail(e);
    const b = $('#sYt');
    if (b && S.q.trim() === q) b.innerHTML = `<section class="sec"><button type="button" class="pill more-btn" data-act="yt-retry">${ico('search')}חיפוש ב־YouTube</button></section>`;
  }
}
function renderYT() {
  const box = $('#sYt');
  if (!box) return;
  const { q, list, next } = S.yt;
  list.forEach(t => S.remote.set(t.id, t));
  const c = ctx(list, 'חיפוש: ' + q);
  box.innerHTML = `<section class="sec" style="margin-top:8px"><h2 class="sh"><span>שירים</span></h2><p class="sub">מ־YouTube: שירים, רמיקסים, הופעות וסטים, הכל במלואו</p>${list.length ? `<div class="list">${list.map((t, i) => row(t, c, i)).join('')}</div>` : '<p class="sub">לא נמצאו תוצאות ב־YouTube.</p>'}${next ? `<button type="button" class="pill more-btn" data-act="yt-more">עוד תוצאות</button>` : ''}</section>`;
  hydrate(box);
  markNow();
  const hit = S.cache.get('s:' + net.state.country + ':' + q.toLowerCase()), it = $('#sIt');
  if (hit && it) { it.innerHTML = itResults(q, hit.v); hydrate(it); }
}
function itResults(q, songs) {
  if (!songs) return '';
  let h = '';
  songs.forEach(t => S.remote.set(t.id, t));
  const hasYT = S.yt.q === q && S.yt.list.length > 0;
  if (songs.length && !hasYT) {
    const top = songs.slice(0, 6);
    const c = ctx(top, 'חיפוש: ' + q);
    h += `<section class="sec" style="margin-top:8px"><h2 class="sh"><span>שירים</span></h2>${ytReady() ? '' : `<p class="note">${ico('info')}<span>${ytOn() ? 'המכסה של YouTube להיום נגמרה, אז מתנגן קטע של 30 שניות.' : 'בלי חיבור ל־YouTube מתנגן רק קטע של 30 שניות.'}</span></p>`}<div class="list">${top.map((t, i) => row(t, c, i, { album: true })).join('')}</div></section>`;
  }
  if (songs.length) {
    const artists = uniq(songs, t => t.aid).slice(0, 10);
    h += shelf('אמנים', artists.map(t => `<a class="card circ" href="#car-${esc(t.aid)}">${artHTML(t, 'round')}<span class="t1" dir="auto">${esc(t.artist)}</span><span class="t2">אמן</span></a>`));
    const albums = uniq(songs, t => t.cid).slice(0, 12);
    h += shelf('אלבומים', albums.map(t => `<a class="card" href="#cal-${esc(t.cid)}">${artHTML(t)}<span class="t1" dir="auto">${esc(t.album)}</span><span class="t2" dir="auto">${esc(t.artist)}</span></a>`));
  }
  return h;
}
function connectCard() {
  if (S.sandbox || ytOn() || !net.enabled()) return '';
  return `<div class="card-note"><h3>כל שיר ב־YouTube, במלואו</h3><p>חיבור חד־פעמי ל־YouTube, ואז אפשר לחפש ולנגן כמעט כל שיר, רמיקס או סט. לוקח בערך 5 דקות.</p><button type="button" class="pill solid" data-act="yt-setup">${ico('key')}חיבור YouTube</button></div>`;
}
function searchHome() {
  let h = '';
  if (S.searches.length) h += `<section class="sec" style="margin-top:8px"><h2 class="sh"><span>חיפושים אחרונים</span><button type="button" class="lnk" data-act="clear-searches">ניקוי</button></h2><div>${S.searches.map(s => `<button type="button" class="srow" data-act="recent-q" data-q="${esc(s)}">${ico('search')}<span dir="auto">${esc(s)}</span></button>`).join('')}</div></section>`;
  if (net.enabled()) {
    h += `<section class="sec"><h2 class="sh"><span>גלו לפי סגנון</span></h2><div class="cats">${CATS.map(([k, l, c]) => { const img = catImg(k); return `<a class="cat" href="#gen-${k}" style="--c:${c}">${esc(l)}<span class="cimg">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : ''}</span></a>`; }).join('')}</div></section>`;
    h += connectCard();
  } else h += sandboxNote();
  return h;
}
function libResults(q) {
  const n = norm(q);
  if (!n) return '';
  const L = [...S.tracks.values()];
  const songs = L.filter(t => norm(`${t.title} ${t.artist} ${t.album}`).includes(n));
  const { ar, al } = groups();
  const arts = [...ar.values()].filter(a => norm(a.name).includes(n)).slice(0, 12);
  const albs = [...al.values()].filter(a => norm(a.name + ' ' + a.artist).includes(n)).slice(0, 12);
  const pls = [...S.pls.values()].filter(p => norm(p.name + ' ' + (p.desc || '')).includes(n));
  const lyr = [];
  for (const t of L) {
    if (songs.includes(t) || !t.lyrics) continue;
    const line = plainOf(t.lyrics).split('\n').find(x => norm(x).includes(n));
    if (line) lyr.push([t, line]);
    if (lyr.length >= 20) break;
  }
  let h = '';
  if (songs.length) { const c = ctx(songs, 'הספרייה שלך'); h += `<section class="sec" style="margin-top:8px"><h2 class="sh"><span>שירים</span></h2><div class="list">${songs.slice(0, 60).map((t, i) => row(t, c, i, { album: true })).join('')}</div></section>`; }
  if (arts.length) h += `<section class="sec"><h2 class="sh"><span>אמנים</span></h2><div class="list">${arts.map(a => `<a class="lrow" href="#ar-${a.key}">${artHTML(firstArt(a.tracks), 'round', 160)}<span class="tx"><span class="t1" dir="auto">${esc(a.name)}</span><span class="t2">אמן · ${nSongs(a.tracks.length)}</span></span></a>`).join('')}</div></section>`;
  if (albs.length) h += shelf('אלבומים', albs.map(x => `<a class="card" href="#al-${x.key}">${artHTML(firstArt(x.tracks))}<span class="t1" dir="auto">${esc(x.name)}</span><span class="t2" dir="auto">${esc(x.artist)}</span></a>`));
  if (pls.length) h += shelf('פלייליסטים', pls.map(plcard));
  if (lyr.length) { const lt = lyr.map(x => x[0]), c = ctx(lt, 'הספרייה שלך'); h += `<section class="sec"><h2 class="sh"><span>מופיע במילים</span></h2><div class="list">${lyr.map(([t, line], i) => row(t, c, i, { sub: '„' + line.trim() + '”' })).join('')}</div></section>`; }
  if (!h) h = `<div class="empty"><p>לא מצאנו בספרייה שלך תוצאות עבור „${esc(q)}”.</p>${net.enabled() ? `<button type="button" class="pill white" data-act="seg" data-s="all">${ico('search')}חיפוש בכל העולם</button>` : ''}</div>`;
  return h;
}
function uniq(list, key) {
  const seen = new Set(), out = [];
  for (const t of list) { const k = key(t); if (k && !seen.has(k)) { seen.add(k); out.push(t); } }
  return out;
}

function vGenre(k) {
  const g = catOf(k);
  if (!g) return notFound('search', 'חיפוש');
  const [, label, color, q, opts] = g;
  S.after = async () => {
    $('#view').style.setProperty('--pc', color);
    const box = $('#cat');
    if (!ytReady()) { box.innerHTML = ytOn() ? '<div class="empty"><p>המכסה היומית של YouTube נגמרה. היא מתחדשת בעשר בבוקר, שעון ישראל.</p></div>' : connectCard(); return; }
    try {
      const r = await ytSearchQ(q, opts);
      if (!$('#cat') || S.route !== 'gen-' + k) return;
      showGenre(box, label, r.items, r.next, q, opts);
    } catch (e) {
      ytFail(e);
      if ($('#cat')) box.innerHTML = '<div class="empty"><p>לא הצלחנו לטעון שירים. נסה שוב עוד מעט.</p></div>';
    }
  };
  return bar(label, 'search', 'חיפוש') + `<div class="phead" style="padding-bottom:14px"><h1 class="ptitle">${esc(label)}</h1><div class="pmeta">${metaBrand(opts.long ? 'סטים ארוכים מ־YouTube' : 'חיפוש חי ב־YouTube')}</div></div><div class="pg" id="cat"><div class="spin" role="status" aria-label="טוען"></div></div>`;
}
function showGenre(box, label, items, next, q, opts) {
  items.forEach(t => S.remote.set(t.id, t));
  const c = ctx(items, label);
  box.innerHTML = (items.length ? pact(c) + `<div class="list">${items.map((t, i) => row(t, c, i)).join('')}</div>` : '<div class="empty"><p>אין כרגע שירים בסגנון הזה.</p></div>') + (next ? `<button type="button" class="pill more-btn" data-act="gen-more" data-q="${esc(q)}" data-o="${esc(JSON.stringify(opts))}" data-next="${esc(next)}">עוד</button>` : '');
  hydrate(box);
  markNow();
}

function vCatAlbum(cid) {
  S.after = async () => {
    const box = $('#cat');
    try {
      const a = await cached('al' + cid, 3600e3, () => net.album(cid));
      if (!$('#cat') || S.route !== 'cal-' + cid) return;
      if (!a) { box.innerHTML = '<div class="empty"><p>האלבום לא נמצא.</p></div>'; return; }
      a.tracks.forEach(t => S.remote.set(t.id, t));
      const c = ctx(a.tracks, a.name);
      $('.bt').textContent = a.name;
      const dur = a.tracks.reduce((s, t) => s + (t.duration || 0), 0);
      box.outerHTML = phead({ title: a.name, coverHTML: artHTML({ artUrl: a.artUrl }, '', 600), metaHTML: `${a.aid ? `<a href="#car-${esc(a.aid)}" dir="auto">${esc(a.artist)}</a>` : `<b dir="auto">${esc(a.artist)}</b>`} · ${esc([a.year, nSongs(a.tracks.length), dur ? fmtLong(dur) : ''].filter(Boolean).join(', '))}`, c }) + `<div class="pg"><div class="list">${a.tracks.map((t, i) => row(t, c, i, { num: t.trackNo || i + 1, sub: t.artist !== a.artist ? t.artist : '' })).join('')}</div></div>`;
      hydrate($('#view'));
      markNow();
      tintPage(a.artUrl);
    } catch {
      if ($('#cat')) box.innerHTML = '<div class="empty"><p>לא הצלחנו לטעון את האלבום.</p></div>';
    }
  };
  return bar('אלבום', 'search', 'חיפוש') + `<div class="pg" id="cat" style="padding-top:60px"><div class="spin" role="status" aria-label="טוען"></div></div>`;
}
function vCatArtist(aid) {
  S.after = async () => {
    const box = $('#cat');
    try {
      const a = await cached('ar' + aid, 3600e3, () => net.artist(aid));
      if (!$('#cat') || S.route !== 'car-' + aid) return;
      a.songs.forEach(t => S.remote.set(t.id, t));
      const c = ctx(a.songs, a.name);
      $('.bt').textContent = a.name;
      const face = a.songs[0] || (a.albums[0] && { artUrl: a.albums[0].artUrl }) || {};
      let h = phead({ title: a.name, coverHTML: artHTML(face, 'round', 600), round: true, metaHTML: 'אמן', c: a.songs.length ? c : undefined, extra: ytOn() ? `<button type="button" class="chip" data-act="artist-yt" data-q="${esc(a.name)}">${ico('search')}עוד ב־YouTube</button>` : '' }) + '<div class="pg">';
      if (a.songs.length) h += `<section class="sec" style="margin-top:8px"><h2 class="sh"><span>פופולרי</span></h2><div class="list">${a.songs.slice(0, 25).map((t, i) => row(t, c, i, { sub: t.album })).join('')}</div></section>`;
      if (a.albums.length) h += shelf('אלבומים', a.albums.map(x => `<a class="card" href="#cal-${esc(x.cid)}">${artHTML({ artUrl: x.artUrl })}<span class="t1" dir="auto">${esc(x.name)}</span><span class="t2">${esc(x.year)}</span></a>`));
      box.outerHTML = h + '</div>';
      hydrate($('#view'));
      markNow();
      tintPage(face.artUrl);
    } catch {
      if ($('#cat')) box.innerHTML = '<div class="empty"><p>לא הצלחנו לטעון את האמן.</p></div>';
    }
  };
  return bar('אמן', 'search', 'חיפוש') + `<div class="pg" id="cat" style="padding-top:60px"><div class="spin" role="status" aria-label="טוען"></div></div>`;
}

/* ---------------- desktop sidebar library ---------------- */
function renderNavPls() {
  const el = $('#navPls');
  const pls = [...S.pls.values()].sort((a, b) => (b.updated || 0) - (a.updated || 0));
  const fav = favList().length;
  el.innerHTML = `<h4>הספרייה שלך</h4><a href="#favs" class="${S.route === 'favs' ? 'on' : ''}">${likedArt()}<span class="tx"><span class="t1">שירים שאהבתי</span><span class="t2">${nSongs(fav)}</span></span></a>` + pls.map(p => `<a href="#pl-${esc(p.id)}" class="${S.route === 'pl-' + p.id ? 'on' : ''}">${plArt(p)}<span class="tx"><span class="t1" dir="auto">${esc(p.name)}</span><span class="t2">פלייליסט · ${nSongs(p.items.length)}</span></span></a>`).join('');
  hydrate(el);
}

/* ---------------- now-playing marks ---------------- */
function markNow() {
  for (const e of $$('.row.now')) e.classList.remove('now');
  const id = P.track?.id;
  if (!id) return;
  for (const e of $$('.row[data-id]')) if (e.dataset.id === id) e.classList.add('now');
}

/* ---------------- import your own files ---------------- */
const AUDIO_EXT = /\.(mp3|m4a|m4b|aac|mp4|flac|wav|wave|ogg|oga|opus|webm|weba|aif|aiff|caf)$/i;
function probeDuration(blob) {
  return new Promise(res => {
    const u = URL.createObjectURL(blob);
    const a = new Audio();
    a.preload = 'metadata';
    let done = false;
    const finish = v => {
      if (done) return;
      done = true;
      clearTimeout(tm);
      a.removeAttribute('src');
      try { a.load(); } catch { /* ignore */ }
      URL.revokeObjectURL(u);
      res(v);
    };
    const tm = setTimeout(() => finish(0), 9000);
    a.onloadedmetadata = () => {
      if (a.duration === Infinity) { a.ontimeupdate = () => { a.ontimeupdate = null; finish(Number.isFinite(a.duration) ? a.duration : 0); }; try { a.currentTime = 1e7; } catch { finish(0); } }
      else finish(a.duration || 0);
    };
    a.onerror = () => finish(null);
    a.src = u;
  });
}
async function importFiles(files) {
  files = [...files];
  const audioFiles = files.filter(f => !/\.lrc$/i.test(f.name) && (f.type.startsWith('audio/') || AUDIO_EXT.test(f.name) || f.type === 'video/mp4'));
  const lrcs = files.filter(f => /\.lrc$/i.test(f.name));
  let added = 0, dup = 0, bad = 0, fail = 0;
  for (let k = 0; k < audioFiles.length; k++) {
    const f = audioFiles[k];
    if (audioFiles.length > 1) toast(`מוסיף שירים… ${k + 1} מתוך ${audioFiles.length}`, 60000);
    if (lib().some(t => t.fileName === f.name && t.size === f.size)) { dup++; continue; }
    const [tag, d] = await Promise.all([readTags(f), probeDuration(f)]);
    if (d === null) { bad++; continue; }
    const nm = fromName(f.name);
    const t = {
      id: 't' + uid(), src: 'local', title: tag.title || nm.title || f.name, artist: tag.artist || nm.artist || '',
      album: tag.album || '', albumArtist: tag.albumArtist || '', genre: tag.genre || '', year: tag.year || '',
      trackNo: tag.track, duration: d || 0, fileName: f.name, size: f.size, type: f.type, added: Date.now() + k, plays: 0,
    };
    try {
      if (tag.pic) { try { t.art = await saveArt(await cropSquare(tag.pic, 600), true); } catch { /* picture unreadable */ } }
      if (tag.synced) t.lyrics = { synced: tag.synced, src: 'file' };
      else if (tag.lyrics) t.lyrics = isLRC(tag.lyrics) ? { synced: tag.lyrics, src: 'file' } : { plain: tag.lyrics, src: 'file' };
      await store.put('blobs', f, t.id);
      await store.put('tracks', t);
      S.tracks.set(t.id, t);
      added++;
    } catch (e) {
      console.warn('save failed', e);
      fail++;
    }
  }
  let ly = 0;
  for (const f of lrcs) {
    const base = norm(f.name.replace(/\.lrc$/i, ''));
    const t = lib().find(x => norm((x.fileName || '').replace(/\.[^.]+$/, '')) === base) || lib().find(x => norm(x.title) === base || norm(`${x.artist} ${x.title}`) === base);
    if (!t) continue;
    const txt = await f.text();
    t.lyrics = isLRC(txt) ? { synced: txt, src: 'lrc' } : { plain: txt, src: 'lrc' };
    await saveTrack(t);
    if (P.track?.id === t.id) resetLyrics();
    ly++;
  }
  const parts = [];
  if (added) parts.push(added === 1 ? 'נוסף שיר אחד' : `נוספו ${added} שירים`);
  if (ly) parts.push(ly === 1 ? 'נוספו מילים לשיר אחד' : `נוספו מילים ל־${ly} שירים`);
  if (dup) parts.push(dup === 1 ? 'שיר אחד כבר היה בספרייה' : `${dup} שירים כבר היו בספרייה`);
  if (bad) parts.push(bad === 1 ? 'קובץ אחד בפורמט שהמכשיר לא מנגן' : `${bad} קבצים בפורמט שהמכשיר לא מנגן`);
  if (fail) parts.push('לא היה מספיק מקום לשמור חלק מהשירים');
  if (lrcs.length > ly) parts.push(`${lrcs.length - ly} קבצי מילים לא התאימו לשום שיר`);
  if (!audioFiles.length && !lrcs.length) parts.push('לא נבחרו קבצי שמע');
  toast(parts.join(' · ') || 'לא נוסף דבר', 4200);
  if (added && !S.sandbox) navigator.storage?.persist?.().catch(() => {});
  render();
}

/* ---------------- favorites, playlists ---------------- */
const isFav = t => !!(t && S.tracks.get(t.id)?.fav);
const inAnyPl = id => [...S.pls.values()].some(p => p.items.includes(id));
async function keep(t) {
  if (S.tracks.has(t.id)) return S.tracks.get(t.id);
  const x = { ...t, added: Date.now(), plays: 0 };
  if (ytMap.has(x.id)) x.vids = ytMap.get(x.id);
  S.tracks.set(x.id, x);
  S.remote.set(x.id, x);
  await store.put('tracks', x);
  if (x.src === 'yt') enrichCover(x);
  return x;
}
async function forgetIfUnused(t) {
  if (!t || t.src === 'local' || t.src === 'demo' || t.fav || inAnyPl(t.id)) return;
  S.tracks.delete(t.id);
  await store.del('tracks', t.id).catch(() => {});
}
async function toggleFav(t) {
  const x = await keep(t);
  x.fav = !x.fav;
  x.favAt = Date.now();
  await saveTrack(x);
  if (!x.fav) await forgetIfUnused(x);
  toast(x.fav ? 'נוסף לשירים שאהבתי' : 'הוסר מהשירים שאהבתי');
  updateFavButtons();
  renderNavPls();
  if (S.route === 'favs' || S.route === 'library' || S.route === 'home') render();
}
function updateFavButtons() {
  const on = isFav(P.track);
  for (const b of $$('.fav')) {
    b.classList.toggle('on', on);
    b.innerHTML = ico(on ? 'heartf' : 'heart');
    b.setAttribute('aria-pressed', on);
    b.setAttribute('aria-label', on ? 'הסרה מהשירים שאהבתי' : 'אהבתי');
  }
}

function newPlaylist() {
  return new Promise(res => {
    let cover = null;
    const panel = sheet(`<form class="frm" id="plf"><h3 class="sh-t">פלייליסט חדש</h3>
      <button type="button" class="cover-pick" id="cpk">${ico('image')}<span>בחירת תמונה</span></button>
      <label class="fld"><span>שם</span><input id="plName" maxlength="80" placeholder="הפלייליסט שלי" autocomplete="off" required></label>
      <label class="fld"><span>תיאור (לא חובה)</span><textarea id="plDesc" rows="2" maxlength="300"></textarea></label>
      <div class="frm-a"><button type="button" class="pill" data-act="sheet-close">ביטול</button><button type="submit" class="pill solid">יצירה</button></div></form>`, { focus: '#plName', onClose: () => res(null) });
    $('#cpk', panel).onclick = async () => {
      const f = await pickFile('#imgIn');
      if (!f) return;
      try {
        cover = await cropSquare(f, 900);
        $('#cpk', panel).innerHTML = `<img src="${URL.createObjectURL(cover)}" alt="">`;
      } catch { toast('לא הצלחנו לקרוא את התמונה'); }
    };
    $('#plf', panel).onsubmit = async e => {
      e.preventDefault();
      const p = { id: 'p' + uid(), name: $('#plName', panel).value.trim() || 'פלייליסט חדש', desc: $('#plDesc', panel).value.trim(), items: [], created: Date.now(), updated: Date.now() };
      if (cover) p.cover = await saveArt(cover, false);
      S.pls.set(p.id, p);
      await savePl(p);
      S.sheetClose = null;
      closeSheet();
      renderNavPls();
      res(p);
    };
  });
}
async function addTo(p, tracks) {
  let n = 0;
  for (const t of tracks) {
    if (!t) continue;
    await keep(t);
    if (!p.items.includes(t.id)) { p.items.push(t.id); n++; }
  }
  p.updated = Date.now();
  await savePl(p);
  toast(n ? (n === 1 ? `נוסף ל„${p.name}”` : `${n} שירים נוספו ל„${p.name}”`) : 'השירים כבר נמצאים בפלייליסט');
  if (['pl-' + p.id, 'home', 'library'].includes(S.route)) render(); else renderNavPls();
}
function addToPlaylistSheet(tracks) {
  const pls = [...S.pls.values()].sort((a, b) => (b.updated || 0) - (a.updated || 0));
  const panel = sheet(`<h3 class="sh-t">הוספה לפלייליסט</h3><div class="acts-list"><button type="button" class="act" data-p="new">${ico('plus')}<span>פלייליסט חדש…</span></button>${pls.map(p => `<button type="button" class="act" data-p="${esc(p.id)}">${plArt(p, 'xs')}<span dir="auto">${esc(p.name)}</span></button>`).join('')}</div><button type="button" class="act cancel" data-act="sheet-close">ביטול</button>`);
  panel.addEventListener('click', async e => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    if (b.dataset.p === 'new') {
      const p = await newPlaylist();
      if (p) await addTo(p, tracks);
      return;
    }
    closeSheet();
    await addTo(S.pls.get(b.dataset.p), tracks);
  });
}
function pickSongs(p) {
  const L = sortTracks([...S.tracks.values()].filter(t => !p.items.includes(t.id) || true), 'title');
  const sel = new Set();
  if (!L.length) {
    sheet(`<div class="empty"><p>אין עדיין שירים שמורים. מחפשים שיר, ומהתפריט שלו (שלוש הנקודות) בוחרים „הוספה לפלייליסט”.</p><button type="button" class="pill white" data-act="go-search">${ico('search')}לחיפוש</button></div>`);
    return;
  }
  const panel = sheet(`<h3 class="sh-t">הוספה ל„<span dir="auto">${esc(p.name)}</span>”</h3><label class="sf" style="margin-bottom:8px">${ico('search')}<input id="pkq" type="search" placeholder="סינון שירים" autocomplete="off" aria-label="סינון שירים"></label>
    <div class="list">${L.map(t => `<label class="row pkrow" data-n="${esc(norm(t.title + ' ' + t.artist + ' ' + t.album))}"><input type="checkbox" value="${esc(t.id)}"${p.items.includes(t.id) ? ' checked disabled' : ''}>${artHTML(t, 'sm')}<span class="tx"><span class="t1" dir="auto">${esc(t.title)}</span><span class="t2" dir="auto">${esc(t.artist || '')}</span></span></label>`).join('')}</div>
    <div class="frm-a"><button type="button" class="pill" data-act="sheet-close">ביטול</button><button type="button" class="pill solid" id="pkok">הוספה</button></div>`, { cls: 'tall' });
  $('#pkq', panel).oninput = e => { const n = norm(e.target.value); for (const r of $$('.pkrow', panel)) r.hidden = !!n && !r.dataset.n.includes(n); };
  panel.addEventListener('change', e => {
    if (e.target.type !== 'checkbox') return;
    e.target.checked ? sel.add(e.target.value) : sel.delete(e.target.value);
    $('#pkok', panel).textContent = sel.size ? `הוספה (${sel.size})` : 'הוספה';
  });
  $('#pkok', panel).onclick = () => { closeSheet(); if (sel.size) addTo(p, [...sel].map(T)); };
}
async function changeCover(p) {
  const f = await pickFile('#imgIn');
  if (!f) return;
  try {
    const b = await cropSquare(f, 900);
    const old = p.cover;
    p.cover = await saveArt(b, false);
    p.updated = Date.now();
    await savePl(p);
    if (old) await dropArt(old);
    toast('התמונה של הפלייליסט עודכנה');
    render();
  } catch (e) {
    console.warn(e);
    toast('לא הצלחנו לקרוא את התמונה');
  }
}
function editPlaylist(p) {
  const panel = sheet(`<form class="frm" id="pef"><h3 class="sh-t">עריכת פלייליסט</h3>
    <label class="fld"><span>שם</span><input id="peName" maxlength="80" value="${esc(p.name)}" autocomplete="off"></label>
    <label class="fld"><span>תיאור</span><textarea id="peDesc" rows="3" maxlength="300">${esc(p.desc || '')}</textarea></label>
    <div class="frm-a"><button type="button" class="pill" data-act="sheet-close">ביטול</button><button type="submit" class="pill solid">שמירה</button></div></form>`, { focus: '#peName' });
  $('#pef', panel).onsubmit = async e => {
    e.preventDefault();
    p.name = $('#peName', panel).value.trim() || p.name;
    p.desc = $('#peDesc', panel).value.trim();
    p.updated = Date.now();
    await savePl(p);
    closeSheet();
    render();
  };
}
function playlistMenu(p) {
  const items = p.items.map(T).filter(Boolean);
  actions(`<div class="sh-head">${plArt(p, 'sm')}<span class="tx"><span class="t1" dir="auto">${esc(p.name)}</span><span class="t2">${nSongs(items.length)}</span></span></div>`, [
    { icon: 'image', label: 'שינוי תמונה', fn: () => changeCover(p) },
    p.cover && { icon: 'remove', label: 'הסרת התמונה', fn: async () => { const old = p.cover; delete p.cover; await savePl(p); await dropArt(old); render(); } },
    { icon: 'edit', label: 'שינוי שם ותיאור', fn: () => editPlaylist(p) },
    { icon: 'pladd', label: 'הוספת שירים', fn: () => pickSongs(p) },
    items.length && { icon: 'playnext', label: 'נגן הבא', fn: () => { items.slice().reverse().forEach(t => player.playNext(t)); toast('השירים יתנגנו הבאים בתור'); } },
    { icon: 'trash', label: 'מחיקת הפלייליסט', danger: true, fn: async () => {
      if (!(await ask('למחוק את הפלייליסט?', `„${p.name}” יימחק. השירים עצמם יישארו.`, 'מחיקה'))) return;
      S.pls.delete(p.id);
      await store.del('playlists', p.id);
      if (p.cover) await dropArt(p.cover);
      for (const id of p.items) await forgetIfUnused(S.tracks.get(id));
      toast('הפלייליסט נמחק');
      go('library');
    } },
  ]);
}

/* ---------------- track menu & edits ---------------- */
function trackMenu(t, plId) {
  const saved = S.tracks.get(t.id);
  const local = t.src === 'local' || t.src === 'demo';
  const p = plId && S.pls.get(plId);
  const vid = t.vid || saved?.vids?.[0] || ytMap.get(t.id)?.[0];
  actions(trackHead(t), [
    { icon: isFav(t) ? 'heartf' : 'heart', label: isFav(t) ? 'הסרה מהשירים שאהבתי' : 'הוספה לשירים שאהבתי', fn: () => toggleFav(t) },
    { icon: 'pladd', label: 'הוספה לפלייליסט…', fn: () => addToPlaylistSheet([t]) },
    { icon: 'playnext', label: 'נגן הבא', fn: () => { player.playNext(t); toast('יתנגן הבא בתור'); } },
    { icon: 'queue', label: 'הוספה לתור', fn: () => { player.addToQueue(t); toast('נוסף לתור'); } },
    t.artist && { icon: 'artist', label: 'מעבר לאמן', fn: () => goArtist(t) },
    t.album && (t.cid || local) && { icon: 'album', label: 'מעבר לאלבום', fn: () => goAlbum(t) },
    saved && { icon: 'lyrics', label: t.lyrics ? 'עריכת מילים' : 'הוספת מילים', fn: () => lyricsEditor(saved) },
    local && { icon: 'edit', label: 'עריכת פרטי השיר', fn: () => editTrack(saved) },
    p && { icon: 'remove', label: 'הסרה מהפלייליסט', fn: async () => { p.items = p.items.filter(x => x !== t.id); p.updated = Date.now(); await savePl(p); await forgetIfUnused(S.tracks.get(t.id)); render(); } },
    vid && { icon: 'open', label: 'פתיחה ב־YouTube', href: 'https://www.youtube.com/watch?v=' + encodeURIComponent(vid) },
    local && { icon: 'trash', label: 'מחיקה מהספרייה', danger: true, fn: () => deleteTrack(saved) },
  ]);
}
function goArtist(t) {
  if (t.src === 'itunes' && t.aid) return go('car-' + t.aid);
  if (t.src === 'local' || t.src === 'demo') return go('ar-' + hash(norm(t.artist) || t.artist));
  S.seg = 'all';
  go('search');
  setTimeout(() => { setQuery(t.artist); doYT(); }, 0);
}
function goAlbum(t) {
  if (t.src === 'itunes' && t.cid) return go('cal-' + t.cid);
  if (t.src === 'local' || t.src === 'demo') return go('al-' + hash(norm(t.album) + '|' + norm((t.albumArtist || t.artist || '').trim())));
}
function setQuery(q) {
  S.q = q;
  const el = $('#q');
  if (el) { el.value = q; $('[data-act=q-clear]').hidden = !q; }
  doSearch();
}
async function deleteTrack(t) {
  if (!t) return;
  if (!(await ask('למחוק את השיר מהספרייה?', `„${t.title}” יימחק מהמכשיר הזה ומכל הפלייליסטים.`, 'מחיקה'))) return;
  player.removeTrack(t.id);
  S.tracks.delete(t.id);
  await store.del('tracks', t.id);
  await store.del('blobs', t.id);
  const u = blobURLs.get(t.id);
  if (u) { URL.revokeObjectURL(u); blobURLs.delete(t.id); }
  for (const p of S.pls.values()) if (p.items.includes(t.id)) { p.items = p.items.filter(x => x !== t.id); await savePl(p); }
  S.recent = S.recent.filter(x => x !== t.id);
  saveRecent();
  if (t.art) await dropArt(t.art);
  toast('השיר נמחק');
  render();
}
function editTrack(t) {
  if (!t) return;
  let newArt = null, removeArt = false;
  const panel = sheet(`<form class="frm" id="etf"><h3 class="sh-t">עריכת פרטי השיר</h3>
    <button type="button" class="cover-pick" id="etArt">${t.art ? `<img data-art="${esc(t.art)}" alt="">` : ''}${ico('image')}<span>החלפת תמונה</span></button>
    <label class="fld"><span>שם השיר</span><input id="etTitle" maxlength="200" value="${esc(t.title)}" autocomplete="off"></label>
    <label class="fld"><span>אמן</span><input id="etArtist" maxlength="200" value="${esc(t.artist)}" autocomplete="off"></label>
    <label class="fld"><span>אלבום</span><input id="etAlbum" maxlength="200" value="${esc(t.album)}" autocomplete="off"></label>
    ${t.art ? `<button type="button" class="chip danger" id="etNoArt" style="align-self:flex-start">${ico('remove')}הסרת התמונה</button>` : ''}
    <div class="frm-a"><button type="button" class="pill" data-act="sheet-close">ביטול</button><button type="submit" class="pill solid">שמירה</button></div></form>`);
  $('#etArt', panel).onclick = async () => {
    const f = await pickFile('#imgIn');
    if (!f) return;
    try { newArt = await cropSquare(f, 600); removeArt = false; $('#etArt', panel).innerHTML = `<img src="${URL.createObjectURL(newArt)}" alt="">`; }
    catch { toast('לא הצלחנו לקרוא את התמונה'); }
  };
  const na = $('#etNoArt', panel);
  if (na) na.onclick = () => { removeArt = true; newArt = null; $('#etArt', panel).innerHTML = `${ico('image')}<span>החלפת תמונה</span>`; };
  $('#etf', panel).onsubmit = async e => {
    e.preventDefault();
    t.title = $('#etTitle', panel).value.trim() || t.title;
    t.artist = $('#etArtist', panel).value.trim();
    t.album = $('#etAlbum', panel).value.trim();
    const old = t.art;
    if (newArt) t.art = await saveArt(newArt, false);
    else if (removeArt) delete t.art;
    await saveTrack(t);
    if (old && old !== t.art) await dropArt(old);
    closeSheet();
    render();
    if (P.track?.id === t.id) { updateTrackUI(); player.meta(t); }
  };
}
function lyricsEditor(t) {
  const cur = t.lyrics?.synced || t.lyrics?.plain || '';
  const panel = sheet(`<form class="frm" id="lyf" style="flex:1;min-height:0"><h3 class="sh-t">מילים · <span dir="auto">${esc(t.title)}</span></h3>
    <p class="sub" style="margin:0">אפשר להדביק מילים רגילות, או מילים מסונכרנות בפורמט LRC, למשל: ‎[00:12.50] שורה ראשונה</p>
    <textarea id="lyT" dir="auto" placeholder="הדבק כאן את מילות השיר" aria-label="מילות השיר">${esc(cur)}</textarea>
    <div class="frm-row"><button type="button" class="chip" id="lyFile">${ico('upload')}קובץ ‎.lrc</button>${net.enabled() ? `<button type="button" class="chip" id="lyNet">${ico('search')}חיפוש באינטרנט</button>` : ''}${cur ? `<button type="button" class="chip danger" id="lyDel">${ico('trash')}מחיקה</button>` : ''}</div>
    <div class="frm-a"><button type="button" class="pill" data-act="sheet-close">ביטול</button><button type="submit" class="pill solid">שמירה</button></div></form>`, { cls: 'tall' });
  const ta = $('#lyT', panel);
  $('#lyFile', panel).onclick = async () => { const f = await pickFile('#lrcIn'); if (f) ta.value = await f.text(); };
  const ln = $('#lyNet', panel);
  if (ln) ln.onclick = async () => {
    ln.disabled = true;
    try {
      const r = await net.lrclib(t);
      if (r && (r.synced || r.plain)) ta.value = r.synced || r.plain; else toast('לא נמצאו מילים לשיר הזה');
    } catch { toast('החיפוש לא הצליח'); }
    ln.disabled = false;
  };
  const ld = $('#lyDel', panel);
  if (ld) ld.onclick = () => { ta.value = ''; };
  $('#lyf', panel).onsubmit = async e => {
    e.preventDefault();
    const v = ta.value.trim();
    if (v) { t.lyrics = isLRC(v) ? { synced: v, src: 'user' } : { plain: v, src: 'user' }; delete t.noLyrics; }
    else { delete t.lyrics; t.noLyrics = true; }
    await saveTrack(t);
    closeSheet();
    toast(v ? 'המילים נשמרו' : 'המילים נמחקו');
    if (P.track?.id === t.id) resetLyrics();
  };
}

/* ---------------- settings & YouTube setup ---------------- */
function quotaLine() {
  const used = S.quota.day === pday() ? S.quota.units : 0;
  const left = Math.max(0, 10000 - used);
  return `<div class="kv"><span>מכסת YouTube היום</span><b>${S.ytOut === pday() ? 'נגמרה, מתחדשת ב־10:00' : `נשארו כ־${Math.floor(left / 100)} חיפושים`}</b></div>`;
}
function ytSection() {
  const key = S.set.ytKey || '';
  return `<h4 class="sh-sec" id="ytsecTitle">${ico('video')}חיבור YouTube</h4>
    <p class="sub" style="margin:0">${key ? '<b class="ok">YouTube מחובר.</b> חיפוש וניגון מלא של כמעט כל שיר.' : 'כדי לחפש ולנגן כל שיר ב־YouTube צריך מפתח חינמי של Google. המפתח נשמר רק במכשיר הזה.'}</p>
    ${key ? quotaLine() : ''}
    <label class="fld"><span>מפתח YouTube</span><input id="ytKey" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" dir="ltr" placeholder="AIza…" value="${esc(key)}"></label>
    <div class="frm-row"><button type="button" class="pill solid" id="ytSave">${ico('check')}<span>שמירה ובדיקה</span></button>${key ? `<button type="button" class="pill" id="ytDel">ניתוק</button>` : ''}</div>
    <details class="how"${key ? '' : ' open'}><summary>איך יוצרים מפתח, צעד אחר צעד</summary><ol class="steps">
      <li>פותחים את <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">יצירת פרויקט ב־Google Cloud</a> ומתחברים עם חשבון Google. אם זו הפעם הראשונה, מאשרים את התנאים.</li>
      <li>בשדה Project name כותבים <code>Musicov</code> ולוחצים Create. מחכים כמה שניות עד שהפרויקט נוצר.</li>
      <li>פותחים את <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener">YouTube Data API v3</a>, מוודאים שלמעלה מסומן הפרויקט Musicov, ולוחצים Enable.</li>
      <li>פותחים את <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Credentials</a>, לוחצים Create credentials ובוחרים API key. נפתח חלון Create API key.</li>
      <li>בחלון הזה: את התיבה הכחולה על Service account מדלגים. בשדה Select API restrictions בוחרים YouTube Data API v3. אם הוא לא ברשימה, חוזרים לצעד 3.</li>
      <li>לא חובה, אבל מומלץ: תחת Application restrictions בוחרים Websites, לוחצים Add ומוסיפים <code>${esc(location.origin)}/*</code>.</li>
      <li>לוחצים Create בתחתית החלון ומעתיקים את המפתח, שמתחיל ב־<code>AIza</code>.</li>
      <li>חוזרים לכאן, מדביקים את המפתח בשדה למעלה ולוחצים „שמירה ובדיקה”.</li>
    </ol><p class="about">לא צריך כרטיס אשראי. בחינם יש 10,000 יחידות ביום: חיפוש עולה 100, ושיר שכבר נוגן לא עולה שוב. יוצא בערך 100 חיפושים ביום, והמכסה מתחדשת כל יום ב־10:00 בבוקר שעון ישראל.</p></details>`;
}
async function settings(focus) {
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const persisted = await navigator.storage?.persisted?.().catch(() => false);
  const L = lib();
  const size = L.reduce((s, t) => s + (t.size || 0), 0);
  const inst = S.sandbox
    ? `<h4 class="sh-sec">${ico('install')}התקנה על הטלפון</h4><p class="sub" style="margin:0">את Musicov מתקינים מהאתר שלה, לא מתוך Claude.</p>`
    : standalone() ? '' : `<h4 class="sh-sec">${ico('install')}התקנה על הטלפון</h4><button type="button" class="pill white" data-act="install">${ico('install')}התקנת Musicov</button>`;
  const panel = sheet(`<div class="frm"><h3 class="sh-t">הגדרות</h3>
    ${S.sandbox ? '' : ytSection()}
    ${inst}
    <h4 class="sh-sec">${ico('lib')}השירים שלך במכשיר</h4>
    <div><div class="kv"><span>שירים מהטלפון</span><b>${L.length}</b></div>
    <div class="kv"><span>גודל</span><b>${mb(size)}</b></div>
    ${est && est.quota ? `<div class="kv"><span>מקום שהדפדפן מאפשר</span><b>${mb(est.quota)}</b></div>` : ''}
    <div class="kv"><span>שמירה קבועה במכשיר</span><b>${!store.persistent ? 'לא זמינה' : persisted ? 'פעילה' : 'רגילה'}</b></div></div>
    ${S.sandbox ? '' : `<label class="fld"><span>מדינה לחיפוש ולטרנדים</span><select id="cc">${Object.keys(CC).map(k => `<option value="${k}"${net.state.country === k ? ' selected' : ''}>${{ IL: 'ישראל', US: 'ארצות הברית', GB: 'בריטניה', FR: 'צרפת', DE: 'גרמניה' }[k]}</option>`).join('')}</select></label>`}
    <p class="sub" style="margin:0">Musicov לא מורידה ולא שומרת שירים מ־YouTube. היא רק מנגנת אותם דרך הנגן הרשמי. מה שנשמר במכשיר: הפלייליסטים, השירים שאהבת והקבצים שהוספת בעצמך.</p>
    <button type="button" class="act danger" id="wipe">${ico('trash')}<span>מחיקת כל הספרייה</span></button>
    <p class="about">Musicov 3.0 · שירים: YouTube · קטלוג ועטיפות: iTunes Search API · מילים: LRCLIB</p>
    <button type="button" class="pill" data-act="sheet-close">סגירה</button></div>`, { cls: 'tall' });
  const cc = $('#cc', panel);
  if (cc) cc.onchange = () => { S.set.country = net.state.country = cc.value; saveSettings(); S.cache.clear(); toast('המדינה עודכנה'); };
  const ks = $('#ytSave', panel);
  if (ks) ks.onclick = async () => {
    const v = $('#ytKey', panel).value.trim();
    if (!v) { toast('צריך להדביק קודם את המפתח'); $('#ytKey', panel).focus(); return; }
    const lbl = ks.querySelector('span');
    ks.disabled = true;
    lbl.textContent = 'בודק…';
    try {
      await net.ytCheckKey(v);
      S.set.ytKey = v;
      S.set.previewOk = false;
      S.ytOut = '';
      saveSettings();
      closeSheet();
      toast('YouTube מחובר! עכשיו אפשר לחפש ולנגן כל שיר', 4500);
      render();
      player.warm();
    } catch (e) {
      const r = String(e?.reason || '');
      toast(/quota/i.test(r) ? 'המכסה של המפתח נגמרה להיום. נסה שוב מחר' : /referer|blocked|forbidden/i.test(r) || e?.status === 403 ? 'המפתח חסום לאתר הזה. בדוק שבהגבלת האתרים כתוב ' + location.origin + '/*' : e?.status ? 'המפתח לא עבד. בדוק שהעתקת אותו במלואו ושהפעלת את YouTube Data API v3' : 'לא הצלחנו לבדוק את המפתח. צריך חיבור לאינטרנט', 7000);
      ks.disabled = false;
      lbl.textContent = 'שמירה ובדיקה';
    }
  };
  const kd = $('#ytDel', panel);
  if (kd) kd.onclick = () => { S.set.ytKey = ''; saveSettings(); closeSheet(); toast('YouTube נותק'); render(); };
  if (focus === 'yt') setTimeout(() => { $('#ytsecTitle', panel)?.scrollIntoView({ block: 'start' }); }, 80);
  $('#wipe', panel).onclick = async () => {
    if (!(await ask('למחוק את כל הספרייה?', 'כל השירים, הפלייליסטים והתמונות יימחקו מהמכשיר הזה.', 'מחיקת הכל'))) return;
    for (const t of P.queue.slice()) player.removeTrack(t.id);
    for (const st of ['tracks', 'playlists', 'blobs', 'art']) await store.clear(st);
    await store.del('kv', 'recent');
    await store.del('kv', 'session');
    S.tracks.clear(); S.pls.clear(); S.recent = [];
    for (const u of blobURLs.values()) URL.revokeObjectURL(u);
    blobURLs.clear();
    for (const u of artURLs.values()) if (u) URL.revokeObjectURL(u);
    artURLs.clear();
    toast('הספרייה נמחקה');
    go('home');
    render();
  };
}
function fullSongsSheet(onPreview) {
  const panel = sheet(`<div class="frm"><h3 class="sh-t">כל שיר, במלואו</h3><p class="sub" style="margin:0">Musicov מנגנת שירים מלאים דרך הנגן הרשמי של YouTube. בשביל זה מחברים פעם אחת מפתח חינמי של Google. זה לוקח בערך 5 דקות, וההסבר בהגדרות מפורט צעד אחר צעד.</p><button type="button" class="pill solid" id="fsGo">${ico('key')}חיבור YouTube</button><button type="button" class="pill" id="fsPv">${ico('play')}בינתיים, קטע של 30 שניות</button></div>`);
  $('#fsGo', panel).onclick = () => { closeSheet(); settings('yt'); };
  $('#fsPv', panel).onclick = () => { S.set.previewOk = true; saveSettings(); closeSheet(); onPreview(); };
}
function playCtx(list, i, mode, name = '') {
  list = list.filter(Boolean);
  const go2 = () => { S.playName = name || 'Musicov'; player.playList(list, i, mode); };
  const check = mode === 'keep' ? [list[i]] : list;
  if (!S.sandbox && net.enabled() && !ytOn() && !S.set.previewOk && check.some(t => t?.src === 'itunes')) { fullSongsSheet(go2); return; }
  if (!ytOn() && check.every(t => t?.src === 'yt')) { fullSongsSheet(() => {}); return; }
  go2();
}

/* install on the phone */
let installEvt = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });
addEventListener('appinstalled', () => { installEvt = null; toast('Musicov הותקנה במכשיר'); if (S.route === 'home') render(); });
async function install() {
  if (S.sandbox) { sheet(`<div class="frm"><h3 class="sh-t">התקנה על הטלפון</h3><p class="sub" style="margin:0">את Musicov מתקינים מהאתר שלה, לא מתוך Claude.</p><button type="button" class="pill" data-act="sheet-close">הבנתי</button></div>`); return; }
  if (standalone()) { toast('Musicov כבר מותקנת במכשיר הזה'); return; }
  if (installEvt) {
    const e = installEvt;
    installEvt = null;
    try { await e.prompt(); const r = await e.userChoice; if (r?.outcome === 'accepted') toast('מתקינים את Musicov…'); } catch { /* dismissed */ }
    return;
  }
  sheet(`<div class="frm"><h3 class="sh-t">התקנה על הטלפון</h3><ol class="steps">${isIOS()
    ? '<li>פותחים את Musicov ב־Safari.</li><li>לוחצים על כפתור השיתוף (ריבוע עם חץ למעלה).</li><li>בוחרים „הוספה למסך הבית” ולוחצים „הוספה”.</li>'
    : '<li>פותחים את Musicov ב־Chrome.</li><li>פותחים את התפריט (שלוש הנקודות למעלה).</li><li>בוחרים „התקנת אפליקציה” או „הוספה למסך הבית”.</li>'}</ol><p class="sub" style="margin:0">אחרי זה Musicov נפתחת מהאייקון שלה, במסך מלא.</p><button type="button" class="pill" data-act="sheet-close">הבנתי</button></div>`);
}

/* ---------------- player UI ---------------- */
function setRange(el, v, max) {
  el.max = max;
  el.value = v;
  el.style.setProperty('--p', (max ? (v / max) * 100 : 0) + '%');
}
let seeking = false;
function updateTime() {
  const d = player.dur(), t = Math.min(player.time(), d || Infinity);
  const ratio = d ? Math.round((t / d) * 1000) : 0;
  if (!seeking) {
    setRange($('#seek'), ratio, 1000);
    setRange($('#mSeek'), ratio, 1000);
    $('#tCur').textContent = fmt(t);
    $('#tRem').textContent = '-' + fmt(Math.max(0, d - t));
    $('#mCur').textContent = fmt(t);
  }
  $('#mDur').textContent = fmt(d);
  $('#mBar').style.width = (d ? (t / d) * 100 : 0) + '%';
  if (S.np && S.mode === 'ly') syncLyrics();
}
function updatePlayState() {
  const on = player.playing();
  document.body.classList.toggle('playing', on);
  $('#np').classList.toggle('paused', !on);
  for (const b of $$('[data-act=toggle]')) { b.querySelector('.pi use')?.setAttribute('href', on ? '#i-pause' : '#i-play'); b.setAttribute('aria-label', on ? 'השהיה' : 'נגן'); }
}
function updateNote() {
  const t = P.track, note = $('#npNote');
  let h = '';
  if (t && P.kind === 'yt' && S.tapHint && !player.playing()) h = '<b>הקש על הווידאו כדי להתחיל.</b> אחרי הפעם הראשונה השירים יתחילו לבד.';
  else if (t && P.kind === 'yt') { const v = player.ytId(); h = `מתנגן מ־YouTube${v ? ` · <a href="https://www.youtube.com/watch?v=${encodeURIComponent(v)}" target="_blank" rel="noopener">פתיחה ב־YouTube</a>` : ''}`; }
  else if (t && P.preview) h = `קטע של 30 שניות${S.sandbox ? '' : ' · <button type="button" data-act="yt-setup">לשמוע את השיר המלא</button>'}`;
  note.hidden = !h;
  note.innerHTML = h;
}
let ytT = 0;
function placeYT(delay = 0) {
  const box = $('#yt');
  clearTimeout(ytT);
  if (!(P.kind === 'yt' && P.track && !S.ytHidden)) { box.hidden = true; return; }
  box.hidden = false;
  const fl = 'yt float c-' + (S.ytCorner || 'bl');
  if (!S.np) { box.className = fl; box.style.cssText = ''; return; }
  const put = () => {
    const r = $('#npArt').getBoundingClientRect();
    if (!S.np || r.width < 20) { box.className = fl; box.style.cssText = ''; return; }
    box.className = 'yt in-np';
    box.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${Math.max(200, r.height)}px`;
  };
  if (delay) { box.style.visibility = 'hidden'; ytT = setTimeout(() => { put(); box.style.visibility = ''; }, delay); }
  else requestAnimationFrame(put);
}
function updateModes() {
  for (const sh of [$('#bSh'), $('#mSh')]) { sh.classList.toggle('on', P.shuffle); sh.setAttribute('aria-pressed', P.shuffle); }
  for (const rp of [$('#bRp'), $('#mRp')]) {
    rp.classList.toggle('on', P.repeat !== 'off');
    rp.innerHTML = ico(P.repeat === 'one' ? 'repeat1' : 'repeat');
    rp.setAttribute('aria-label', P.repeat === 'one' ? 'חזרה על השיר' : P.repeat === 'all' ? 'חזרה על הכל' : 'חזרה כבויה');
  }
  $('#bLy').classList.toggle('on', S.mode === 'ly');
  $('#bQ').classList.toggle('on', S.mode === 'q');
  $('#bLy').classList.toggle('dim', S.lyAvail === false);
}
function updateTrackUI() {
  const t = P.track;
  const mini = $('#mini');
  mini.hidden = !t;
  document.body.classList.toggle('has-mini', !!t);
  if (!t) { if (S.np) closeNP(); return; }
  $('#mArt').outerHTML = `<span class="art sm" id="mArt">${artImg(t, 160)}${ico('note')}</span>`;
  $('#mT').textContent = t.title || 'ללא שם';
  $('#mA').textContent = t.artist || '';
  $('#npArt').innerHTML = artHTML(t, '', 600);
  $('#npArtS').outerHTML = `<span class="art sm" id="npArtS">${artImg(t, 160)}${ico('note')}</span>`;
  for (const id of ['npT', 'npT2']) $('#' + id).textContent = t.title || 'ללא שם';
  for (const id of ['npA', 'npA2']) $('#' + id).textContent = t.artist || '';
  $('#npCtx').textContent = S.playName || 'Musicov';
  updateNote();
  hydrate($('#mini'));
  hydrate($('#np'));
  updateFavButtons();
  updateTime();
  updatePlayState();
  paintNP(t);
  if (t.art && !artURLs.has(t.art)) artURL(t.art).then(() => player.meta(t));
}
async function paintNP(t) {
  const id = t.id;
  let src = artSync(t);
  if (!src && t.art) src = await artURL(t.art);
  const c = src ? await artColors(src) : null;
  if (P.track?.id !== id) return;
  const np = $('#np'), mini = $('#mini'), root = document.documentElement;
  if (c) {
    np.style.setProperty('--c1', hsl(c, 0.36));
    np.style.setProperty('--c2', hsl(c, 0.2));
    np.style.setProperty('--lc', hsl(c, 0.4, 0.5));
    mini.style.setProperty('--mc', hsl(c, 0.24));
    root.style.setProperty('--tint', hsl(c, 0.3));
  } else {
    for (const k of ['--c1', '--c2', '--lc']) np.style.removeProperty(k);
    mini.style.removeProperty('--mc');
    root.style.removeProperty('--tint');
  }
}

/* now playing */
function openNP(mode) {
  if (!P.track) return;
  if (mode !== undefined) S.mode = mode;
  if (location.hash !== '#now') { S.npPushed = true; location.hash = 'now'; }
  else showNP();
}
function showNP() {
  const np = $('#np');
  S.np = true;
  np.classList.add('open');
  np.setAttribute('aria-hidden', 'false');
  $('#app').setAttribute('aria-hidden', 'true');
  $('#mini').setAttribute('aria-hidden', 'true');
  applyMode();
  updateTrackUI();
  kickRaf();
  placeYT(420);
  setTimeout(() => $('[data-act=np-close]', np).focus({ preventScroll: true }), 50);
}
function hideNP() {
  const np = $('#np');
  S.np = false;
  np.classList.remove('open');
  np.setAttribute('aria-hidden', 'true');
  $('#app').removeAttribute('aria-hidden');
  $('#mini').removeAttribute('aria-hidden');
  placeYT();
}
function closeNP() {
  if (location.hash === '#now') {
    if (S.npPushed) { S.npPushed = false; history.back(); }
    else location.hash = S.route || 'home';
  } else hideNP();
}
function applyMode() {
  const np = $('#np');
  np.classList.toggle('ly', S.mode === 'ly');
  np.classList.toggle('q', S.mode === 'q');
  if (S.mode === 'ly') renderLyrics();
  if (S.mode === 'q') renderQueue();
  updateModes();
  if (S.np) placeYT();
}

/* lyrics */
const lyCache = new Map();
const lyKey = t => norm(t.artist) + '|' + norm(t.title);
async function getLyrics(t) {
  const saved = S.tracks.get(t.id);
  if (saved?.lyrics && (saved.lyrics.synced || saved.lyrics.plain)) return saved.lyrics;
  if (t.lyrics && (t.lyrics.synced || t.lyrics.plain)) return t.lyrics;
  if (saved?.noLyrics || !net.enabled() || !t.title) return null;
  const k = lyKey(t);
  if (lyCache.has(k)) return lyCache.get(k);
  let r = null;
  try { r = await net.lrclib(t); } catch { return null; }
  lyCache.set(k, r);
  if (r && saved && !saved.lyrics && (r.synced || r.plain)) { saved.lyrics = r; saveTrack(saved); }
  return r;
}
function resetLyrics() {
  S.lyFor = null;
  S.lines = null;
  checkLyrics();
  if (S.np && S.mode === 'ly') renderLyrics();
}
async function checkLyrics() {
  const t = P.track;
  if (!t) return;
  S.lyAvail = null;
  updateModes();
  const L = await getLyrics(t);
  if (P.track !== t) return;
  S.lyAvail = !!(L && (L.synced || L.plain));
  updateModes();
}
async function renderLyrics() {
  const t = P.track, box = $('#npLyr');
  if (!t) return;
  if (S.lyFor === t.id) { syncLyrics(true); return; }
  S.lyFor = t.id;
  S.lines = null;
  S.lyIdx = -1;
  box.className = 'np-lyrics msg';
  box.innerHTML = '<div class="lmsg"><div class="spin"></div></div>';
  const L = await getLyrics(t);
  if (P.track !== t || S.lyFor !== t.id) return;
  const canEdit = S.tracks.has(t.id);
  if (!L || !(L.synced || L.plain)) {
    box.innerHTML = `<div class="lmsg"><p>${L?.instrumental ? 'זה קטע אינסטרומנטלי, בלי מילים.' : 'אין מילים זמינות לשיר הזה.'}</p>${canEdit ? `<button type="button" class="pill white" data-act="lyr-edit">${ico('edit')}הוספת מילים</button>` : ''}</div>`;
    return;
  }
  const lines = L.synced && !P.preview ? parseLRC(L.synced) : null;
  const all = lines?.length ? lines.map(l => l.x).join(' ') : (L.plain || '');
  const rtl = isRTL(all);
  box.style.textAlign = rtl ? 'right' : 'left';
  const src = { file: 'מילים מתוך קובץ השיר', lrc: 'מילים מקובץ LRC', user: 'מילים שהוספת', lrclib: 'מילים: LRCLIB', demo: 'מילים: Musicov' }[L.src] || '';
  if (lines?.length) {
    S.lines = lines;
    box.className = 'np-lyrics synced';
    box.innerHTML = lines.map((l, i) => `<p class="ll" data-act="lyr-line" data-i="${i}" dir="auto">${l.x ? esc(l.x) : '<span class="dots" aria-label="הפסקה מוזיקלית"><i></i><i></i><i></i></span>'}</p>`).join('') + `<p class="lcred">${esc(src)}</p>`;
    box.scrollTop = 0;
    syncLyrics(true);
  } else {
    const text = L.plain || plainOf(L);
    box.className = 'np-lyrics plain';
    box.innerHTML = text.split('\n').map(x => `<p class="ll" dir="auto">${x.trim() ? esc(x) : '&nbsp;'}</p>`).join('') + `<p class="lcred">${esc(src)}${P.preview && L.synced ? ' · בקטע האזנה המילים לא מסונכרנות' : ''}</p>`;
    box.scrollTop = 0;
  }
}
function syncLyrics(force) {
  if (!S.lines) return;
  const box = $('#npLyr');
  const idx = lineAt(S.lines, player.time() + 0.25);
  if (idx === S.lyIdx && !force) return;
  S.lyIdx = idx;
  const els = box.children;
  for (let i = 0; i < S.lines.length && i < els.length; i++) {
    els[i].classList.toggle('on', i === idx);
    els[i].classList.toggle('past', i < idx);
  }
  if (Date.now() < S.lyUser) return;
  const el = idx >= 0 ? els[idx] : null;
  const target = el ? el.offsetTop - box.clientHeight * 0.3 : 0;
  box.scrollTo({ top: Math.max(0, target), behavior: reduceMotion || force ? 'auto' : 'smooth' });
}
let rafOn = false;
function rafLoop() {
  if (!S.np || S.mode !== 'ly' || !player.playing()) { rafOn = false; return; }
  syncLyrics();
  requestAnimationFrame(rafLoop);
}
function kickRaf() { if (!rafOn && S.np && S.mode === 'ly' && player.playing()) { rafOn = true; requestAnimationFrame(rafLoop); } }

/* queue */
function renderQueue() {
  const box = $('#npQ');
  const up = P.queue.slice(P.i + 1);
  let h = `<h3>הבא בתור</h3>`;
  if (!up.length) h += `<p class="qsub">${P.repeat === 'all' ? 'בסוף התור הוא יתחיל מההתחלה.' : 'אין שירים נוספים בתור.'}</p>`;
  else h += `<p class="qsub">מתוך ${esc(S.playName || 'Musicov')} · ${nSongs(up.length)}</p><div class="list">${up.map((t, k) => `<div class="row" data-act="q-jump" data-i="${P.i + 1 + k}" data-id="${esc(t.id)}" role="button" tabindex="0">${artHTML(t, 'sm')}<span class="tx"><span class="t1" dir="auto">${esc(t.title)}</span><span class="t2" dir="auto">${esc(subOf(t))}</span></span><button type="button" class="ib" data-act="q-rm" data-i="${P.i + 1 + k}" aria-label="הסרה מהתור">${ico('remove')}</button></div>`).join('')}</div>`;
  box.innerHTML = h;
  hydrate(box);
}

/* ---------------- player events ---------------- */
player.setup({ resolve: resolveSrc, art: t => artSync(t) });
player.on((type, x) => {
  if (type === 'track') {
    S.ytHidden = false;
    updateTrackUI();
    markNow();
    S.lyFor = null;
    S.lines = null;
    checkLyrics();
    if (S.np && S.mode === 'ly') renderLyrics();
    if (S.np && S.mode === 'q') renderQueue();
    saveSessionSoon();
  } else if (type === 'engine') {
    $('#np').classList.toggle('ytm', P.kind === 'yt');
    updateNote();
    placeYT(S.np ? 60 : 0);
    if (S.np && S.mode === 'ly') { S.lyFor = null; renderLyrics(); }
  } else if (type === 'state') {
    updatePlayState();
    kickRaf();
    saveSessionSoon();
    if (S.tapHint && player.playing()) { S.tapHint = false; updateNote(); }
  }
  else if (type === 'time') updateTime();
  else if (type === 'meta') {
    updateTime();
    const t = P.track, d = player.dur();
    if (t && S.tracks.has(t.id) && d && Math.abs((t.duration || 0) - d) > 1 && !P.preview && (t.src !== 'itunes' || P.kind === 'yt')) { t.duration = d; saveTrack(t); }
  } else if (type === 'queue' || type === 'mode') { if (S.np && S.mode === 'q') renderQueue(); updateModes(); saveSessionSoon(); }
  else if (type === 'error') toast(x?.src && x.src !== 'local' && x.src !== 'demo' ? 'השיר הזה לא זמין לניגון כאן, עוברים לבא' : 'לא הצלחנו לנגן את השיר הזה');
  else if (type === 'blocked') toast('הדפדפן חסם ניגון אוטומטי. לחץ על נגן.');
  else if (type === 'needtap') {
    S.tapHint = true;
    if (!S.np) openNP(); else updateNote();
    toast('הקש פעם אחת על הווידאו כדי להתחיל', 4500);
  }
  else if (type === 'start') {
    S.recent = [x.id, ...S.recent.filter(id => id !== x.id)].slice(0, 40);
    if (!S.tracks.has(x.id)) S.remote.set(x.id, x);
    saveRecent();
    const saved = S.tracks.get(x.id);
    if (saved) { saved.plays = (saved.plays || 0) + 1; saved.last = Date.now(); saveTrack(saved); }
    if (x.src === 'yt') enrichCover(x);
    const nx = P.queue[P.i + 1];
    if (nx && nx.src === 'itunes' && ytReady() && !ytMap.has(nx.id) && !S.tracks.get(nx.id)?.vids?.length) ytFor(nx).catch(() => {});
  }
});
setInterval(() => { if (player.playing()) saveSession(); }, 10000);
addEventListener('pagehide', saveSession);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveSession(); });

/* ---------------- actions ---------------- */
const ACT = {
  tab: el => { const to = el.dataset.to; if (to === 'library') S.lfilter = ''; if (tabOf(S.route) === to && S.route !== to) go(to); else if (S.route === to) { $('#main').scrollTo({ top: 0, behavior: 'smooth' }); if (to === 'library') render(); } else go(to); },
  back: el => back(el.dataset.to),
  row: el => {
    const c = +el.dataset.c, ids = S.ctx[c];
    if (!ids) return;
    if (S.route === 'search' && S.q) rememberSearch();
    playCtx(ids.map(T), +el.dataset.i, 'keep', S.ctxName[c]);
  },
  more: el => { const t = T(el.dataset.id); if (t) trackMenu(t, el.dataset.pl); },
  'play-ctx': el => { const c = +el.dataset.c, ids = S.ctx[c]; if (ids?.length) playCtx(ids.map(T), 0, 'play', S.ctxName[c]); },
  'shuf-ctx': el => { const c = +el.dataset.c, ids = S.ctx[c]; if (ids?.length) playCtx(ids.map(T), 0, 'shuffle', S.ctxName[c]); },
  'add-files': () => { closeSheet(true); $('#fileIn').click(); },
  'lib-add': () => actions('', [
    { icon: 'playlist', label: 'פלייליסט חדש', fn: async () => { const p = await newPlaylist(); if (p) go('pl-' + p.id); } },
    { icon: 'upload', label: 'הוספת שירים מהטלפון', fn: () => $('#fileIn').click() },
  ]),
  lfilter: el => { S.lfilter = S.lfilter === el.dataset.k ? '' : el.dataset.k; render(); },
  'new-pl': async () => { const p = await newPlaylist(); if (p) go('pl-' + p.id); },
  'pl-cover': el => { const p = S.pls.get(el.dataset.id); if (p) changeCover(p); },
  'pl-more': el => { const p = S.pls.get(el.dataset.id); if (p) playlistMenu(p); },
  'pl-add': el => { const p = S.pls.get(el.dataset.id); if (p) pickSongs(p); },
  'pl-edit': () => { S.edit = !S.edit; const y = $('#main').scrollTop; render(); $('#main').scrollTop = y; },
  'pl-move': async el => {
    const p = S.pls.get(el.dataset.pl), i = +el.dataset.i, j = i + +el.dataset.d;
    if (!p || j < 0 || j >= p.items.length) return;
    [p.items[i], p.items[j]] = [p.items[j], p.items[i]];
    p.updated = Date.now();
    await savePl(p);
    const y = $('#main').scrollTop; render(); $('#main').scrollTop = y;
  },
  'pl-rm': async el => {
    const p = S.pls.get(el.dataset.pl), i = +el.dataset.i;
    if (!p) return;
    const [id] = p.items.splice(i, 1);
    p.updated = Date.now();
    await savePl(p);
    await forgetIfUnused(S.tracks.get(id));
    const y = $('#main').scrollTop; render(); $('#main').scrollTop = y;
  },
  'go-search': () => { closeSheet(); go('search'); },
  'sheet-close': () => closeSheet(),
  settings: () => settings(),
  sort: el => { S.set.sort = el.dataset.k; saveSettings(); render(); },
  seg: el => { S.seg = el.dataset.s; for (const b of $$('.seg button')) b.classList.toggle('on', b.dataset.s === S.seg); const r = $('#sres'); if (r) r.innerHTML = ''; doSearch(); if (S.seg !== 'lib') doYT(); },
  'q-clear': () => { setQuery(''); $('#q')?.focus(); },
  'recent-q': el => { setQuery(el.dataset.q); rememberSearch(); doYT(); },
  'clear-searches': () => { S.searches = []; store.put('kv', [], 'searches').catch(() => {}); doSearch(); },
  shelf: el => { const s = el.closest('.sec')?.querySelector('.shelf'); if (s) s.scrollBy({ left: -(+el.dataset.d) * s.clientWidth * 0.85, behavior: reduceMotion ? 'auto' : 'smooth' }); },
  'yt-retry': () => { S.yt = { q: '', list: [], next: '' }; doYT(); },
  'yt-more': async el => {
    const { q, list, next } = S.yt;
    if (!next) return;
    el.disabled = true;
    el.textContent = 'טוען…';
    try {
      const r = await ytSearchQ(q, { page: next });
      if (S.yt.q !== q) return;
      const seen = new Set(list.map(t => t.vid));
      S.yt = { q, list: [...list, ...r.items.filter(t => !seen.has(t.vid))], next: r.next };
      renderYT();
    } catch (e) { ytFail(e); el.disabled = false; el.textContent = 'עוד תוצאות'; }
  },
  'gen-more': async el => {
    const q = el.dataset.q, opts = JSON.parse(el.dataset.o || '{}');
    el.disabled = true;
    el.textContent = 'טוען…';
    try {
      const r = await ytSearchQ(q, { ...opts, page: el.dataset.next });
      const box = $('#cat');
      if (!box) return;
      const c = ctx(r.items, $('.ptitle')?.textContent || '');
      r.items.forEach(t => S.remote.set(t.id, t));
      el.insertAdjacentHTML('beforebegin', `<div class="list">${r.items.map((t, i) => row(t, c, i)).join('')}</div>`);
      hydrate(box);
      if (r.next) { el.dataset.next = r.next; el.disabled = false; el.textContent = 'עוד'; } else el.remove();
    } catch (e) { ytFail(e); el.disabled = false; el.textContent = 'עוד'; }
  },
  'artist-yt': el => { S.seg = 'all'; S.q = el.dataset.q; go('search'); setTimeout(() => { setQuery(el.dataset.q); doYT(); }, 0); },
  'np-open': () => openNP(),
  'np-open-ly': () => openNP('ly'),
  'np-open-q': () => openNP('q'),
  'np-close': () => closeNP(),
  'np-more': () => { if (P.track) trackMenu(P.track); },
  'np-mode': el => { S.mode = S.mode === el.dataset.m ? '' : el.dataset.m; applyMode(); kickRaf(); },
  toggle: () => { S.ytHidden = false; player.toggle(); placeYT(); },
  'yt-close': () => { S.ytHidden = true; player.pause(); placeYT(); },
  'yt-setup': () => settings('yt'),
  install: () => install(),
  next: () => player.next(),
  prev: () => player.prev(),
  shuffle: () => { player.toggleShuffle(); toast(P.shuffle ? 'ערבוב מופעל' : 'ערבוב כבוי', 1400); },
  repeat: () => { player.cycleRepeat(); toast({ off: 'חזרה כבויה', all: 'חזרה על כל התור', one: 'חזרה על השיר הזה' }[P.repeat], 1400); },
  fav: () => { if (P.track) toggleFav(P.track); },
  'lyr-line': el => { const l = S.lines?.[+el.dataset.i]; if (!l) return; S.lyUser = 0; player.seek(l.t); if (!player.playing()) player.toggle(); },
  'lyr-edit': () => { const t = S.tracks.get(P.track?.id); if (t) lyricsEditor(t); },
  'q-jump': el => player.jump(+el.dataset.i),
  'q-rm': el => player.removeAt(+el.dataset.i),
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const f = ACT[el.dataset.act];
  if (!f) return;
  e.preventDefault();
  try { const r = f(el, e); if (r && r.catch) r.catch(err => { console.error(err); toast('משהו השתבש'); }); }
  catch (err) { console.error(err); toast('משהו השתבש'); }
});
document.addEventListener('keydown', e => {
  const tag = e.target.tagName;
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable;
  if ((e.key === 'Enter' || e.key === ' ') && !typing && e.target.matches('[role=button][data-act]')) { e.preventDefault(); e.target.click(); return; }
  if (e.key === 'Escape') { if ($('#sheet').classList.contains('open')) closeSheet(); else if (S.np) closeNP(); return; }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === ' ' && P.track && !e.target.closest('button,a')) { e.preventDefault(); player.toggle(); }
  else if (e.key === 'ArrowRight' && P.track && e.shiftKey) player.seek(player.time() + 10);
  else if (e.key === 'ArrowLeft' && P.track && e.shiftKey) player.seek(player.time() - 10);
});

/* ---------------- static bindings ---------------- */
function bindRange(el) {
  el.addEventListener('input', () => {
    seeking = true;
    const d = player.dur(), v = (+el.value / 1000) * d;
    el.style.setProperty('--p', (+el.value / 10) + '%');
    $('#tCur').textContent = fmt(v);
    $('#tRem').textContent = '-' + fmt(Math.max(0, d - v));
    $('#mCur').textContent = fmt(v);
  });
  el.addEventListener('change', () => {
    seeking = false;
    player.seek((+el.value / 1000) * player.dur());
    S.lyUser = 0;
  });
}
function bindVol(el) {
  el.addEventListener('input', () => {
    const v = +el.value / 100;
    player.setVolume(v);
    S.set.vol = v;
    for (const r of [$('#vol'), $('#mVol')]) setRange(r, el.value, 100);
  });
  el.addEventListener('change', saveSettings);
}
function onScroll() {
  const b = $('.bar');
  if (b) b.classList.toggle('solid', $('#main').scrollTop > 120);
}
function bindStatic() {
  bindRange($('#seek'));
  bindRange($('#mSeek'));
  bindVol($('#vol'));
  bindVol($('#mVol'));
  $('#main').addEventListener('scroll', onScroll, { passive: true });
  $('#fileIn').addEventListener('change', async e => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) await importFiles(files);
  });
  const lyr = $('#npLyr');
  for (const ev of ['wheel', 'touchmove']) lyr.addEventListener(ev, () => { S.lyUser = Date.now() + 3500; }, { passive: true });
  // drag the player down to close it
  const np = $('#np');
  let y0 = null, dy = 0;
  np.addEventListener('pointerdown', e => {
    if (!e.target.closest('.np-top,.np-stage,.np-head') || e.target.closest('button,input,a')) return;
    y0 = e.clientY; dy = 0;
  });
  np.addEventListener('pointermove', e => {
    if (y0 === null) return;
    dy = Math.max(0, e.clientY - y0);
    if (dy > 6) { np.style.transition = 'none'; np.style.transform = `translateY(${dy}px)`; $('#yt').style.visibility = 'hidden'; }
  });
  const end = () => {
    if (y0 === null) return;
    y0 = null;
    np.style.transition = '';
    np.style.transform = '';
    $('#yt').style.visibility = '';
    if (dy > 110) closeNP(); else placeYT();
  };
  np.addEventListener('pointerup', end);
  np.addEventListener('pointercancel', end);
  // drop files anywhere on wide screens
  addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  addEventListener('drop', e => { if (e.dataTransfer?.files?.length) { e.preventDefault(); importFiles(e.dataTransfer.files); } });
  addEventListener('pointerdown', () => player.unlock(), { once: true, capture: true });
  addEventListener('online', () => { if (S.route === 'search' || S.route === 'home') render(); });
  addEventListener('resize', debounce(() => placeYT(), 120));
  // After typing, phones can leave the screen pushed up with an empty strip at the bottom: put it back.
  const settle = () => {
    const a = document.activeElement;
    if (a && a.matches('input:not([type=range]),textarea,select')) return;
    if (scrollY || scrollX) scrollTo(0, 0);
    for (const el of [$('#root'), $('#app')]) if (el.scrollTop || el.scrollLeft) { el.scrollTop = 0; el.scrollLeft = 0; }
  };
  document.addEventListener('focusout', () => setTimeout(settle, 150));
  for (const el of [$('#root'), $('#app')]) el.addEventListener('scroll', () => { if (el.scrollTop || el.scrollLeft) { el.scrollTop = 0; el.scrollLeft = 0; } }, { passive: true });
  visualViewport?.addEventListener('resize', debounce(settle, 200));
  // the YouTube window can be dragged to any corner
  const yt = $('#yt'), ybar = $('.yt-bar', yt);
  let drag = null;
  ybar.addEventListener('pointerdown', e => {
    if (e.target.closest('button') || !yt.classList.contains('float')) return;
    const r = yt.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    try { ybar.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  ybar.addEventListener('pointermove', e => {
    if (!drag) return;
    drag.moved = true;
    yt.classList.add('drag');
    yt.style.cssText = `left:${e.clientX - drag.dx}px;top:${e.clientY - drag.dy}px;right:auto;bottom:auto`;
  });
  const drop = () => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    yt.classList.remove('drag');
    if (!moved) return;
    const r = yt.getBoundingClientRect();
    S.ytCorner = (r.top + r.height / 2 < innerHeight / 2 ? 't' : 'b') + (r.left + r.width / 2 < innerWidth / 2 ? 'l' : 'r');
    placeYT();
  };
  ybar.addEventListener('pointerup', drop);
  ybar.addEventListener('pointercancel', drop);
}

/* ---------------- start ---------------- */
async function start() {
  let inFrame = true;
  try { inFrame = window.top !== window.self; } catch { inFrame = true; }
  S.sandbox = !!window.claude || inFrame || /[?&]sandbox\b/.test(location.search);
  net.setAllowed(!S.sandbox);
  await store.init();
  const [tracks, pls, recent, searches, set, session, ym, yc, quota] = await Promise.all([
    store.all('tracks').catch(() => []), store.all('playlists').catch(() => []),
    store.get('kv', 'recent').catch(() => null), store.get('kv', 'searches').catch(() => null),
    store.get('kv', 'settings').catch(() => null), store.get('kv', 'session').catch(() => null),
    store.get('kv', 'ytmap').catch(() => null), store.get('kv', 'ycache').catch(() => null),
    store.get('kv', 'quota').catch(() => null),
  ]);
  for (const t of tracks || []) S.tracks.set(t.id, t);
  for (const p of pls || []) { p.items = (p.items || []).filter(id => S.tracks.has(id)); S.pls.set(p.id, p); }
  S.recent = Array.isArray(recent) ? recent.filter(id => S.tracks.has(id)) : [];
  S.searches = Array.isArray(searches) ? searches : [];
  if (set) Object.assign(S.set, set);
  if (Array.isArray(ym)) for (const [k, v] of ym) if (Array.isArray(v)) ytMap.set(k, v);
  if (Array.isArray(yc)) for (const [k, v] of yc) if (v && v.at) YC.set(k, v);
  if (quota && quota.day) S.quota = quota;
  net.state.country = S.set.country || 'IL';
  player.setVolume(S.set.vol ?? 1);
  for (const r of [$('#vol'), $('#mVol')]) setRange(r, Math.round((S.set.vol ?? 1) * 100), 100);
  bindStatic();
  if (session?.ids?.length) {
    const list = session.ids.map(id => S.tracks.get(id)).filter(Boolean);
    if (list.length) { S.playName = session.name || 'Musicov'; player.restore(list, Math.min(session.i, list.length - 1), session.at, session.shuffle, session.repeat); }
  }
  addEventListener('hashchange', route);
  route();
  updateModes();
  if (ytOn()) setTimeout(() => player.warm(), 1200);
  if (!store.persistent) toast('האחסון בדפדפן לא זמין, השירים שלך יישמרו רק עד סגירת הדף', 6000);
  if (!S.sandbox && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    const hadCtl = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadCtl && !player.playing() && !S.reloaded) { S.reloaded = true; location.reload(); } });
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}
start().catch(e => {
  console.error(e);
  $('#view').innerHTML = '<div class="pg empty"><p>Musicov לא הצליח להיפתח. נסה לרענן את הדף.</p></div>';
});
