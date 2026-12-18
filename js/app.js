// Musicov — app screens and interactions
import { $, $$, esc, uid, fmt, fmtLong, nSongs, norm, hash, hashBytes, debounce, isRTL, mb, cropSquare } from './util.js';
import * as store from './store.js';
import { readTags, fromName } from './tags.js';
import { isLRC, parseLRC, plainOf, lineAt } from './lyrics.js';
import * as net from './online.js';
import * as player from './player.js';

const P = player.P;
const audio = player.audio;
const ico = (n, c = '') => `<svg class="i${c ? ' ' + c : ''}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const coll = new Intl.Collator('he', { sensitivity: 'base', numeric: true });
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const S = {
  tracks: new Map(), pls: new Map(), remote: new Map(),
  recent: [], searches: [], set: { country: 'IL', sort: 'added', vol: 1, ytKey: '', previewOk: false },
  route: '', stack: [], q: '', seg: null, sq: 0, ctx: [], edit: false, after: null,
  np: false, npPushed: false, mode: '', lyFor: null, lines: null, lyIdx: -1, lyUser: 0, lyAvail: null,
  sandbox: false, scroll: new Map(), sheetClose: null, cache: new Map(), ytHidden: false,
};
const T = id => S.tracks.get(id) || S.remote.get(id);
const lib = () => [...S.tracks.values()].filter(t => t.src === 'local' || t.src === 'demo');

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
function artImg(t) {
  const u = artSync(t);
  if (u) return `<img src="${esc(u)}" alt="" loading="lazy" decoding="async">`;
  if (t?.art) return `<img data-art="${esc(t.art)}" alt="" decoding="async">`;
  return '';
}
const EQ = '<span class="eq"><b></b><b></b><b></b></span>';
const artHTML = (t, cls = '') => `<span class="art${cls ? ' ' + cls : ''}">${artImg(t)}${ico('note')}${EQ}</span>`;

function plArt(p, cls = '') {
  if (p.cover) return `<span class="art${cls ? ' ' + cls : ''}"><img data-art="${esc(p.cover)}" alt="">${ico('playlist')}</span>`;
  const seen = new Set(), arts = [];
  for (const id of p.items) {
    const t = T(id);
    const key = t && (t.art || t.artUrl);
    if (key && !seen.has(key)) { seen.add(key); arts.push(t); }
    if (arts.length === 4) break;
  }
  if (arts.length === 4) return `<span class="art mosaic${cls ? ' ' + cls : ''}">${arts.map(artImg).join('')}</span>`;
  if (arts.length) return `<span class="art${cls ? ' ' + cls : ''}">${artImg(arts[0])}${ico('playlist')}</span>`;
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

/* ---------------- audio sources ---------------- */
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
    const key = ytOn() ? S.set.ytKey : '';
    if (key) {
      try { const v = await ytFor(t, key); if (v.length) return { yt: v }; }
      catch (e) { ytFail(e); }
    }
    return t.url ? { src: t.url, preview: true } : null;
  }
  return t.url ? { src: t.url } : null;
}

/* YouTube: full catalog songs through the official player, with the person's own key */
const ytOn = () => !!S.set.ytKey && !S.sandbox;
const ytMap = new Map();
const saveYtMap = debounce(() => store.put('kv', [...ytMap].slice(-600), 'ytmap').catch(() => {}), 1500);
async function ytFor(t, key) {
  const saved = S.tracks.get(t.id);
  if (saved?.vids?.length) return saved.vids;
  if (ytMap.has(t.id)) return ytMap.get(t.id);
  const v = await net.ytResolve(t, key);
  if (v.length) { ytMap.set(t.id, v); saveYtMap(); }
  if (saved && v.length) { saved.vids = v; saveTrack(saved); }
  return v;
}
function ytFail(e) {
  const r = String(e?.reason || e?.message || '');
  if (/quota/i.test(r)) toast('המכסה היומית של YouTube נגמרה. מחר זה חוזר לעבוד, ובינתיים מתנגן קטע.', 5000);
  else if (e?.status === 400 || e?.status === 403) toast('יש בעיה במפתח של YouTube. אפשר לבדוק אותו בהגדרות.', 5000);
  else toast('לא הצלחנו להגיע ל־YouTube כרגע', 3500);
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
    : `<button type="button" class="act${it.danger ? ' danger' : ''}" data-k="${k}">${ico(it.icon)}<span>${esc(it.label)}</span></button>`).join('')}</div><button type="button" class="act cancel" data-act="sheet-close">ביטול</button>`);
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
  store.put('kv', { ids: ids.slice(0, 600), i, at: player.time(), shuffle: P.shuffle, repeat: P.repeat }, 'session').catch(() => {});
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
const ROUTE_LABEL = { home: 'בית', search: 'חיפוש', library: 'ספרייה', songs: 'שירים', playlists: 'פלייליסטים', artists: 'אמנים', albums: 'אלבומים', favs: 'אהובים' };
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
  const r = h || 'home';
  if (r === S.route && $('#view').dataset.r === r) return;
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
  S.after = null;
  let html;
  try { html = view(r); } catch (e) { console.error(e); html = `<div class="pg empty"><p>לא הצלחנו להציג את הדף.</p></div>`; }
  v.innerHTML = html;
  v.dataset.r = r;
  for (const b of $$('#nav > [data-to]')) b.classList.toggle('on', b.dataset.to === tabOf(r));
  hydrate(v);
  markNow();
  renderNavPls();
  arrows(v);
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
    case 'playlists': return vPlaylists();
    case 'artists': return vArtists();
    case 'albums': return vAlbums();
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
function ctx(list) { S.ctx.push(list.map(t => t.id)); return S.ctx.length - 1; }

function badge(t) {
  if (t.src === 'itunes') return ytOn() ? '' : '<span class="bd">קטע</span>';
  if (t.src === 'yt') return '<span class="bd gold">YouTube</span>';
  if (t.src === 'audius') return '<span class="bd gold">Audius</span>';
  if (t.src === 'demo') return '<span class="bd">דוגמה</span>';
  return '';
}
function row(t, c, i, o = {}) {
  const sub = o.sub !== undefined ? o.sub : [t.artist, o.album ? t.album : ''].filter(Boolean).join(' · ');
  return `<div class="row${o.num ? ' num' : ''}" data-act="row" data-c="${c}" data-i="${i}" data-id="${esc(t.id)}"${o.pl ? ` data-pl="${esc(o.pl)}"` : ''} role="button" tabindex="0">
    ${o.num ? `<span class="no">${o.num}</span>` : artHTML(t, 'sm')}
    <span class="tx"><span class="t1" dir="auto">${esc(t.title || 'ללא שם')}${t.explicit ? '<i class="ex" title="תוכן בוטה">E</i>' : ''}</span>${sub ? `<span class="t2" dir="auto">${o.subHTML ? sub : esc(sub)}</span>` : ''}</span>
    ${badge(t)}
    <button type="button" class="ib more" data-act="more" data-id="${esc(t.id)}"${o.pl ? ` data-pl="${esc(o.pl)}"` : ''} aria-label="אפשרויות">${ico('more')}</button>
  </div>`;
}
function tcard(t, c, i) {
  return `<div class="card" data-act="row" data-c="${c}" data-i="${i}" data-id="${esc(t.id)}" role="button" tabindex="0">${artHTML(t)}<span class="t1" dir="auto">${esc(t.title || 'ללא שם')}</span><span class="t2" dir="auto">${esc(t.artist || '')}</span></div>`;
}
function plcard(p) {
  return `<a class="card" href="#pl-${esc(p.id)}">${plArt(p)}<span class="t1" dir="auto">${esc(p.name)}</span><span class="t2">${nSongs(p.items.length)}</span></a>`;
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
  const head = o.more ? `<a href="#${o.more}">${esc(title)}${ico('chev')}</a>` : `<span>${esc(title)}</span>`;
  return `<section class="sec"><h2 class="sh">${head}<span class="sarr"><button type="button" class="ib" data-act="shelf" data-d="-1" aria-label="הקודם">${ico('back')}</button><button type="button" class="ib" data-act="shelf" data-d="1" aria-label="הבא">${ico('chev')}</button></span></h2>${o.sub ? `<p class="sub">${esc(o.sub)}</p>` : ''}<div class="shelf${o.rows ? ' rows' : ''}">${items.join('')}</div></section>`;
}
const playRow = c => `<div class="prow"><button type="button" class="pill solid" data-act="play-ctx" data-c="${c}">${ico('play')}נגן</button><button type="button" class="pill" data-act="shuf-ctx" data-c="${c}">${ico('shuffle')}ערבב</button></div>`;
const addBtn = () => `<button type="button" class="ib" data-act="add-files" aria-label="הוספת שירים מהמכשיר">${ico('plus')}</button>`;
function top(title, actionsHTML = '', lead = '') {
  return `<header class="top"><div class="topbar"><span class="wm" aria-hidden="true">Musicov</span><span class="top-a">${actionsHTML}</span></div><h1 class="lt">${esc(title)}</h1>${lead ? `<p class="lead">${esc(lead)}</p>` : ''}</header>`;
}
function bar(title, to, label, actionsHTML = '') {
  return `<div class="bar"><button type="button" class="back" data-act="back" data-to="${esc(to)}">${ico('back')}<span dir="auto">${esc(backLabel(label))}</span></button><span class="bt" dir="auto">${esc(title)}</span><span class="bar-a">${actionsHTML}</span></div>`;
}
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
const notFound = (to, label) => bar('', to, label) + `<div class="pg empty"><p>הדף הזה לא קיים יותר.</p></div>`;

/* ---------------- welcome illustration ---------------- */
const ILL = `<svg class="ill" viewBox="0 0 420 250" role="img" aria-label="תקליט עם הלוגו של Musicov">
  <defs>
    <radialGradient id="wGlow" cx=".64" cy=".46" r=".56"><stop offset="0" stop-color="#d8bb8b" stop-opacity=".26"/><stop offset="1" stop-color="#d8bb8b" stop-opacity="0"/></radialGradient>
    <radialGradient id="wVin" cx=".4" cy=".36" r=".78"><stop offset="0" stop-color="#2a2a2e"/><stop offset="1" stop-color="#050506"/></radialGradient>
    <linearGradient id="wGold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f5e8cc"/><stop offset=".5" stop-color="#d8bb8b"/><stop offset="1" stop-color="#9a7542"/></linearGradient>
  </defs>
  <rect width="420" height="250" fill="url(#wGlow)"/>
  <g transform="translate(266 124)">
    <circle r="106" fill="url(#wVin)"/>
    <g fill="none" stroke="#f4efe6" stroke-opacity=".06"><circle r="96"/><circle r="86"/><circle r="76"/><circle r="66"/><circle r="56"/></g>
    <path d="M-72-62a96 96 0 0 1 64-31" fill="none" stroke="#f4efe6" stroke-opacity=".22" stroke-width="4" stroke-linecap="round"/>
    <path d="M62 70a96 96 0 0 1-40 22" fill="none" stroke="#f4efe6" stroke-opacity=".1" stroke-width="3" stroke-linecap="round"/>
    <circle r="40" fill="url(#wGold)"/>
    <use href="#i-logo" x="-29" y="-29" width="58" height="58" fill="#17130d"/>
  </g>
  <g transform="translate(36 28)">
    <rect width="194" height="194" rx="14" fill="#111113"/>
    <rect x=".5" y=".5" width="193" height="193" rx="13.5" fill="none" stroke="url(#wGold)" stroke-opacity=".6"/>
    <rect x="12" y="12" width="170" height="170" rx="7" fill="none" stroke="#d8bb8b" stroke-opacity=".16"/>
    <use href="#i-logo" x="44" y="30" width="106" height="106" fill="url(#wGold)"/>
    <text x="97" y="166" text-anchor="middle" font-family="Great Vibes, cursive" font-size="30" fill="url(#wGold)">Musicov</text>
  </g>
  <g fill="#f5e8cc"><circle cx="376" cy="34" r="2"/><circle cx="396" cy="58" r="1.2"/><circle cx="22" cy="214" r="1.6"/></g>
</svg>`;

function welcome() {
  return `<section class="welcome">${ILL}<div class="wt"><h2>ברוכים הבאים ל־Musicov</h2><p>מוסיפים שירים מהטלפון, בונים פלייליסטים עם תמונה משלך ורואים את המילים זזות עם השיר.${S.sandbox ? '' : ' בחיפוש מוצאים כל שיר מכל העולם.'}</p><div class="acts"><button type="button" class="pill solid" data-act="add-files">${ico('upload')}הוספת שירים</button><button type="button" class="pill" data-act="demo">${ico('play')}לשמוע שיר לדוגמה</button></div></div></section>`;
}

/* ---------------- views ---------------- */
function greet() {
  const h = new Date().getHours();
  return h < 5 ? 'לילה טוב' : h < 12 ? 'בוקר טוב' : h < 17 ? 'צהריים טובים' : h < 21 ? 'ערב טוב' : 'לילה טוב';
}
const today = () => new Intl.DateTimeFormat('he-IL', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
function homeActions() {
  return `${!S.sandbox && !standalone() ? `<button type="button" class="ib" data-act="install" aria-label="התקנה על הטלפון">${ico('install')}</button>` : ''}${addBtn()}<button type="button" class="ib" data-act="settings" aria-label="הגדרות">${ico('gear')}</button>`;
}
function feat() {
  const t = P.track;
  if (!t) return '';
  const on = player.playing();
  return `<section class="feat"><button type="button" class="art" data-act="np-open" aria-label="פתיחת הנגן">${artImg(t)}${ico('note')}</button><span class="tx"><span class="lbl">${on ? 'מתנגן עכשיו' : 'המשך האזנה'}</span><span class="t1" dir="auto">${esc(t.title || 'ללא שם')}</span><span class="t2" dir="auto">${esc(t.artist || '')}</span></span><button type="button" class="play" data-act="toggle" aria-label="${on ? 'השהיה' : 'נגן'}"><svg class="i pi"><use href="#i-${on ? 'pause' : 'play'}"/></svg></button></section>`;
}
function refreshFeat() {
  const f = $('.feat');
  if (!f) return;
  if (!P.track) { f.remove(); return; }
  f.outerHTML = feat();
  hydrate($('.feat'));
}
function ytCard() {
  if (S.sandbox || S.set.ytKey || !net.enabled()) return '';
  return `<div class="card-note"><h3>שירים מלאים מכל העולם</h3><p>חיבור חד־פעמי ל־YouTube, ואז כל שיר שמחפשים מתנגן מההתחלה ועד הסוף. לוקח בערך 5 דקות.</p><button type="button" class="pill solid" data-act="yt-setup">${ico('key')}חיבור YouTube</button></div>`;
}
function vHome() {
  let h = top(greet(), homeActions(), today());
  const L = lib();
  if (!L.length && !S.pls.size) {
    h += welcome() + `<div class="pg">${ytCard()}`;
    if (net.enabled()) { h += `<div id="charts"></div><div id="trend"></div>`; S.after = loadHomeOnline; }
    else h += sandboxNote();
    return h + '</div>';
  }
  h += '<div class="pg">' + feat() + ytCard();
  const rec = S.recent.map(T).filter(Boolean).slice(0, 16);
  if (rec.length) { const c = ctx(rec); h += shelf('הושמעו לאחרונה', rec.map((t, i) => tcard(t, c, i))); }
  const pls = [...S.pls.values()].sort((a, b) => (b.updated || 0) - (a.updated || 0));
  h += shelf('הפלייליסטים שלך', [newPlCard(), ...pls.map(plcard)], { more: 'playlists' });
  const added = sortTracks(L, 'added').slice(0, 16);
  if (added.length) { const c = ctx(added); h += shelf('נוספו לאחרונה', added.map((t, i) => tcard(t, c, i)), { more: 'songs' }); }
  const top5 = L.filter(t => t.plays > 0).sort((a, b) => b.plays - a.plays).slice(0, 5);
  if (top5.length >= 3) { const c = ctx(top5); h += `<section class="sec"><h2 class="sh"><span>הכי מושמעים אצלך</span></h2><div class="list">${top5.map((t, i) => row(t, c, i)).join('')}</div></section>`; }
  if (net.enabled()) { h += `<div id="charts"></div><div id="trend"></div>`; S.after = loadHomeOnline; }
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
  const [ch, tr] = await Promise.allSettled([
    cached('charts' + net.state.country, 3 * 3600e3, net.charts),
    cached('trend', 3600e3, () => net.audiusTrending()),
  ]);
  if (S.route !== r) return;
  const a = $('#charts'), b = $('#trend');
  if (a && ch.status === 'fulfilled' && ch.value.length) {
    const list = ch.value.slice(0, 20);
    list.forEach(t => S.remote.set(t.id, t));
    const c = ctx(list);
    a.innerHTML = shelf('הכי מושמעים ' + (CC[net.state.country] || ''), list.map((t, i) => row(t, c, i, { num: i + 1 })), { rows: true, sub: ytOn() ? 'השירים המובילים, במלואם דרך YouTube' : 'בלי חיבור ל־YouTube מתנגן קטע של 30 שניות' });
  }
  if (b && tr.status === 'fulfilled' && tr.value.length) {
    const list = tr.value.slice(0, 16);
    list.forEach(t => S.remote.set(t.id, t));
    const c = ctx(list);
    b.innerHTML = shelf('מוזיקה חופשית · פופולרי השבוע', list.map((t, i) => tcard(t, c, i)), { sub: 'שירים מלאים מאמנים עצמאיים ב־Audius' });
  }
  hydrate($('#view'));
  markNow();
  arrows();
}

function vLibrary() {
  const L = lib();
  const { ar, al } = groups();
  const favN = [...S.tracks.values()].filter(t => t.fav).length;
  const rows = [['playlists', 'playlist', 'פלייליסטים', S.pls.size], ['songs', 'note', 'שירים', L.length], ['artists', 'artist', 'אמנים', ar.size], ['albums', 'album', 'אלבומים', al.size], ['favs', 'heart', 'אהובים', favN]];
  let h = top('הספרייה', `${addBtn()}<button type="button" class="ib" data-act="settings" aria-label="הגדרות">${ico('gear')}</button>`);
  h += `<div class="pg"><nav class="tiles2" aria-label="הספרייה">${rows.map(([r, i, l, n]) => `<a href="#${r}" class="ltile">${ico(i)}<b>${l}</b><em>${n}</em></a>`).join('')}</nav>`;
  if (!L.length) h += emptyLib();
  else {
    const recent = sortTracks(L, 'added').slice(0, 12);
    const c = ctx(recent);
    h += `<section class="sec"><h2 class="sh"><span>נוספו לאחרונה</span></h2><div class="grid">${recent.map((t, i) => tcard(t, c, i)).join('')}</div></section>`;
  }
  return h + '</div>';
}
function emptyLib() {
  return `<div class="empty"><p>עוד אין כאן שירים. אפשר להוסיף קבצי MP3, M4A, FLAC, WAV או OGG מהטלפון, יחד עם קבצי מילים ‎.lrc.</p><button type="button" class="pill solid" data-act="add-files">${ico('upload')}הוספת שירים</button><button type="button" class="pill" data-act="demo">${ico('play')}לשמוע שיר לדוגמה</button></div>`;
}

function vSongs() {
  const L = sortTracks(lib(), S.set.sort);
  let h = bar('שירים', 'library', 'ספרייה', addBtn()) + `<div class="sub-top"><h1 class="lt">שירים</h1></div><div class="pg">`;
  if (!L.length) return h + emptyLib() + '</div>';
  const c = ctx(L);
  h += playRow(c);
  h += `<div class="chips">${[['added', 'נוספו לאחרונה'], ['title', 'שם השיר'], ['artist', 'אמן']].map(([k, l]) => `<button type="button" class="chip${S.set.sort === k ? ' on' : ''}" data-act="sort" data-k="${k}">${l}</button>`).join('')}</div>`;
  h += `<div class="list">${L.map((t, i) => row(t, c, i)).join('')}</div>`;
  return h + `<p class="hm" style="text-align:center;margin:18px 0">${nSongs(L.length)}</p></div>`;
}

function vPlaylists() {
  const pls = [...S.pls.values()].sort((a, b) => (b.updated || 0) - (a.updated || 0));
  return bar('פלייליסטים', 'library', 'ספרייה') + `<div class="sub-top"><h1 class="lt">פלייליסטים</h1></div><div class="pg"><div class="grid" style="margin-top:8px">${newPlCard()}${pls.map(plcard).join('')}</div></div>`;
}

function vPlaylist(id) {
  const p = S.pls.get(id);
  if (!p) return notFound('playlists', 'פלייליסטים');
  const items = p.items.map(T).filter(Boolean);
  const c = ctx(items);
  const dur = items.reduce((s, t) => s + (t.duration || 0), 0);
  let h = bar(p.name, 'playlists', 'פלייליסטים', `<button type="button" class="ib" data-act="pl-more" data-id="${esc(p.id)}" aria-label="אפשרויות לפלייליסט">${ico('more')}</button>`);
  h += `<div class="pg"><div class="hero"><button type="button" class="cover" data-act="pl-cover" data-id="${esc(p.id)}" aria-label="שינוי תמונת הפלייליסט">${plArt(p)}<span class="cover-edit">${ico('image')}</span></button><div class="hinfo"><h1 class="ht" dir="auto">${esc(p.name)}</h1>${p.desc ? `<p class="hd" dir="auto">${esc(p.desc)}</p>` : ''}<p class="hm">${nSongs(items.length)}${dur ? ' · ' + fmtLong(dur) : ''}</p>${items.length ? playRow(c) : ''}</div></div>`;
  h += `<div class="tools"><button type="button" class="chip" data-act="pl-add" data-id="${esc(p.id)}">${ico('plus')}הוספת שירים</button>${items.length > 1 || S.edit ? `<button type="button" class="chip${S.edit ? ' on' : ''}" data-act="pl-edit">${ico(S.edit ? 'check' : 'edit')}${S.edit ? 'סיום עריכה' : 'עריכת סדר'}</button>` : ''}</div>`;
  if (!items.length) h += `<div class="empty"><p>הפלייליסט עדיין ריק.</p><button type="button" class="pill solid" data-act="pl-add" data-id="${esc(p.id)}">${ico('plus')}הוספת שירים</button></div>`;
  else if (S.edit) h += `<div class="list">${items.map((t, i) => `<div class="row ed" data-id="${esc(t.id)}">${artHTML(t, 'sm')}<span class="tx"><span class="t1" dir="auto">${esc(t.title)}</span><span class="t2" dir="auto">${esc(t.artist || '')}</span></span><button type="button" class="ib" data-act="pl-move" data-pl="${esc(p.id)}" data-i="${i}" data-d="-1" aria-label="הזזה למעלה"${i ? '' : ' disabled'}>${ico('up')}</button><button type="button" class="ib" data-act="pl-move" data-pl="${esc(p.id)}" data-i="${i}" data-d="1" aria-label="הזזה למטה"${i < items.length - 1 ? '' : ' disabled'}>${ico('dn')}</button><button type="button" class="ib rm" data-act="pl-rm" data-pl="${esc(p.id)}" data-i="${i}" aria-label="הסרה מהפלייליסט">${ico('remove')}</button></div>`).join('')}</div>`;
  else h += `<div class="list">${items.map((t, i) => row(t, c, i, { pl: p.id })).join('')}</div>`;
  return h + '</div>';
}

function vArtists() {
  const list = [...groups().ar.values()].sort((a, b) => coll.compare(a.name, b.name));
  let h = bar('אמנים', 'library', 'ספרייה') + `<div class="sub-top"><h1 class="lt">אמנים</h1></div><div class="pg">`;
  if (!list.length) return h + emptyLib() + '</div>';
  h += `<div class="list">${list.map(a => `<a class="row" href="#ar-${a.key}">${artHTML(firstArt(a.tracks), 'sm round')}<span class="tx"><span class="t1" dir="auto">${esc(a.name)}</span><span class="t2">${nSongs(a.tracks.length)}</span></span>${ico('chev', 'chev')}</a>`).join('')}</div>`;
  return h + '</div>';
}
function vArtist(key) {
  const { ar, al } = groups();
  const a = ar.get(key);
  if (!a) return notFound('artists', 'אמנים');
  const songs = sortTracks(a.tracks, 'artist');
  const c = ctx(songs);
  const albums = [...al.values()].filter(x => x.tracks.some(t => a.tracks.includes(t)));
  let h = bar(a.name, 'artists', 'אמנים') + `<div class="pg"><div class="hero"><span class="cover round">${artHTML(firstArt(a.tracks), 'round')}</span><div class="hinfo"><h1 class="ht" dir="auto">${esc(a.name)}</h1><p class="hm">${nSongs(songs.length)}</p>${playRow(c)}</div></div>`;
  h += `<section class="sec"><h2 class="sh"><span>שירים</span></h2><div class="list">${songs.map((t, i) => row(t, c, i, { sub: t.album || '' })).join('')}</div></section>`;
  if (albums.length) h += shelf('אלבומים', albums.map(x => `<a class="card" href="#al-${x.key}">${artHTML(firstArt(x.tracks))}<span class="t1" dir="auto">${esc(x.name)}</span><span class="t2">${esc(x.year || '')}</span></a>`));
  return h + '</div>';
}
function vAlbums() {
  const list = [...groups().al.values()].sort((a, b) => coll.compare(a.name, b.name));
  let h = bar('אלבומים', 'library', 'ספרייה') + `<div class="sub-top"><h1 class="lt">אלבומים</h1></div><div class="pg">`;
  if (!list.length) return h + `<div class="empty"><p>אלבומים מופיעים כאן לפי הפרטים שבתוך קבצי השירים.</p></div></div>`;
  return h + `<div class="grid" style="margin-top:8px">${list.map(x => `<a class="card" href="#al-${x.key}">${artHTML(firstArt(x.tracks))}<span class="t1" dir="auto">${esc(x.name)}</span><span class="t2" dir="auto">${esc(x.artist)}</span></a>`).join('')}</div></div>`;
}
function vAlbum(key) {
  const x = groups().al.get(key);
  if (!x) return notFound('albums', 'אלבומים');
  const songs = x.tracks.slice().sort((a, b) => (a.trackNo || 999) - (b.trackNo || 999) || coll.compare(a.title, b.title));
  const c = ctx(songs);
  const dur = songs.reduce((s, t) => s + (t.duration || 0), 0);
  const akey = hash(norm(x.artist) || x.artist);
  let h = bar(x.name, 'albums', 'אלבומים') + `<div class="pg"><div class="hero"><span class="cover">${artHTML(firstArt(songs))}</span><div class="hinfo"><h1 class="ht" dir="auto">${esc(x.name)}</h1>${x.artist ? `<a class="ha" dir="auto" href="#ar-${akey}">${esc(x.artist)}</a>` : ''}<p class="hm">${esc([x.genre, x.year].filter(Boolean).join(' · '))}</p>${playRow(c)}</div></div>`;
  h += `<div class="list">${songs.map((t, i) => row(t, c, i, { num: t.trackNo || i + 1, sub: t.artist !== x.artist ? t.artist : '' })).join('')}</div><p class="hm" style="margin:16px 0">${nSongs(songs.length)} · ${fmtLong(dur)}</p></div>`;
  return h;
}
function vFavs() {
  const list = [...S.tracks.values()].filter(t => t.fav).sort((a, b) => (b.favAt || 0) - (a.favAt || 0));
  let h = bar('אהובים', 'library', 'ספרייה') + `<div class="sub-top"><h1 class="lt">אהובים</h1></div><div class="pg">`;
  if (!list.length) return h + `<div class="empty"><p>שירים שתסמן בלב יופיעו כאן.</p></div></div>`;
  const c = ctx(list);
  return h + playRow(c) + `<div class="list" style="margin-top:12px">${list.map((t, i) => row(t, c, i)).join('')}</div></div>`;
}

/* ---------------- search ---------------- */
const GENRES = [['Electronic', 'אלקטרוני', '#0a5fd1'], ['Hip-Hop/Rap', 'היפ הופ', '#c2410c'], ['Pop', 'פופ', '#d1144a'], ['R&B/Soul', 'R&B וסול', '#7c3a9e'], ['Lo-Fi', 'לו־פיי', '#1f6f8b'], ['Rock', 'רוק', '#a1271d'], ['House', 'האוס', '#3949ab'], ['Alternative', 'אלטרנטיבי', '#5b6b18'], ['Ambient', 'אמביינט', '#2f5d8a'], ['Latin', 'לטיני', '#b45309'], ['Jazz', 'ג׳אז', '#7a5530'], ['Acoustic', 'אקוסטי', '#8c4a2f']];

function sandboxNote() {
  return `<div class="card-note"><h3>חיפוש בכל העולם</h3><p>בתוך חלון של Claude לאפליקציה אין גישה לאינטרנט, אז כאן היא מחפשת רק בשירים שהוספת. בגרסה המותקנת של Musicov יש חיפוש של כל שיר בעולם, שירים מלאים דרך YouTube ומילים מהאינטרנט.</p></div>`;
}

function vSearch() {
  const online = net.enabled();
  if (!S.seg || (!online && S.seg === 'cat')) S.seg = online ? 'cat' : 'lib';
  let h = top('חיפוש');
  h += `<div class="sbox"><label class="sf">${ico('search')}<input id="q" type="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${online ? 'שירים, אמנים, אלבומים' : 'חיפוש בשירים שלך ובמילים'}" value="${esc(S.q)}" aria-label="חיפוש"><button type="button" class="ib" data-act="q-clear" aria-label="ניקוי החיפוש"${S.q ? '' : ' hidden'}>${ico('close')}</button></label>`;
  if (online) h += `<div class="seg" role="tablist"><button type="button" role="tab" data-act="seg" data-s="cat" class="${S.seg === 'cat' ? 'on' : ''}">כל העולם</button><button type="button" role="tab" data-act="seg" data-s="lib" class="${S.seg === 'lib' ? 'on' : ''}">הספרייה שלך</button></div>`;
  h += `</div><div class="pg" id="sres"></div>`;
  S.after = () => {
    const q = $('#q');
    q.addEventListener('input', () => { S.q = q.value; $('[data-act=q-clear]').hidden = !S.q; runSearch(); });
    q.addEventListener('keydown', e => { if (e.key === 'Enter') { q.blur(); rememberSearch(); doSearch(); } });
    doSearch();
  };
  return h;
}
const runSearch = debounce(() => doSearch(), 450);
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
  box.innerHTML = '<div class="spin" role="status" aria-label="מחפש"></div>';
  const [it, au] = await Promise.allSettled([
    cached('s:' + net.state.country + ':' + q.toLowerCase(), 600e3, () => net.searchSongs(q)),
    cached('a:' + q.toLowerCase(), 600e3, () => net.audiusSearch(q)),
  ]);
  if (my !== S.sq || !$('#sres')) return;
  box.innerHTML = catResults(q, it.status === 'fulfilled' ? it.value : null, au.status === 'fulfilled' ? au.value : null);
  hydrate(box);
  markNow();
}

function searchHome() {
  let h = '';
  if (S.searches.length) h += `<section class="sec" style="margin-top:12px"><h2 class="sh"><span>חיפושים אחרונים</span><button type="button" class="lnk" data-act="clear-searches">ניקוי</button></h2><div>${S.searches.map(s => `<button type="button" class="srow" data-act="recent-q" data-q="${esc(s)}">${ico('search')}<span dir="auto">${esc(s)}</span></button>`).join('')}</div></section>`;
  if (net.enabled()) h += `<section class="sec"><h2 class="sh"><span>מוזיקה מלאה בחינם לפי סגנון</span></h2><p class="sub">שירים שלמים שאמנים עצמאיים פרסמו ב־Audius</p><div class="tiles">${GENRES.map(([, l, c], i) => `<a class="tile" href="#gen-${i}" style="--c:${c}">${esc(l)}</a>`).join('')}</div></section>`;
  else h += sandboxNote();
  return h;
}

function libResults(q) {
  const n = norm(q);
  if (!n) return '';
  const L = lib();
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
  if (songs.length) { const c = ctx(songs); h += `<section class="sec" style="margin-top:8px"><h2 class="sh"><span>שירים</span></h2><div class="list">${songs.slice(0, 60).map((t, i) => row(t, c, i, { album: true })).join('')}</div></section>`; }
  if (arts.length) h += `<section class="sec"><h2 class="sh"><span>אמנים</span></h2><div class="list">${arts.map(a => `<a class="row" href="#ar-${a.key}">${artHTML(firstArt(a.tracks), 'sm round')}<span class="tx"><span class="t1" dir="auto">${esc(a.name)}</span><span class="t2">${nSongs(a.tracks.length)}</span></span></a>`).join('')}</div></section>`;
  if (albs.length) h += shelf('אלבומים', albs.map(x => `<a class="card" href="#al-${x.key}">${artHTML(firstArt(x.tracks))}<span class="t1" dir="auto">${esc(x.name)}</span><span class="t2" dir="auto">${esc(x.artist)}</span></a>`));
  if (pls.length) h += shelf('פלייליסטים', pls.map(plcard));
  if (lyr.length) { const lt = lyr.map(x => x[0]), c = ctx(lt); h += `<section class="sec"><h2 class="sh"><span>מופיע במילים</span></h2><div class="list">${lyr.map(([t, line], i) => row(t, c, i, { sub: '„' + line.trim() + '”' })).join('')}</div></section>`; }
  if (!h) h = `<div class="empty"><p>לא מצאנו בספרייה שלך תוצאות עבור „${esc(q)}”.</p>${net.enabled() ? `<button type="button" class="pill" data-act="seg" data-s="cat">${ico('search')}חיפוש בכל העולם</button>` : ''}</div>`;
  return h;
}

function uniq(list, key) {
  const seen = new Set(), out = [];
  for (const t of list) { const k = key(t); if (k && !seen.has(k)) { seen.add(k); out.push(t); } }
  return out;
}
function catResults(q, songs, au) {
  if (!songs && !au) return `<div class="empty"><p>לא הצלחנו להתחבר לקטלוג. כדאי לבדוק את החיבור לאינטרנט ולנסות שוב.</p><button type="button" class="pill" data-act="seg" data-s="lib">חיפוש בספרייה שלך</button></div>`;
  let h = '';
  const s = songs || [];
  s.forEach(t => S.remote.set(t.id, t));
  (au || []).forEach(t => S.remote.set(t.id, t));
  if (s.length) {
    const c = ctx(s);
    const note = ytOn() ? 'כל שיר מתנגן במלואו דרך YouTube.' : 'בלי חיבור ל־YouTube מתנגן רק קטע של 30 שניות.';
    h += `<section class="sec" style="margin-top:8px"><h2 class="sh"><span>שירים</span></h2><p class="note">${ico('info')}<span>${note}${ytOn() ? '' : ` <button type="button" class="lnk" data-act="yt-setup">לחיבור YouTube</button>`}</span></p><div class="list">${s.slice(0, 30).map((t, i) => row(t, c, i, { album: true })).join('')}</div></section>`;
    const artists = uniq(s, t => t.aid).slice(0, 10);
    h += shelf('אמנים', artists.map(t => `<a class="card circ" href="#car-${esc(t.aid)}">${artHTML(t, 'round')}<span class="t1" dir="auto">${esc(t.artist)}</span></a>`));
    const albums = uniq(s, t => t.cid).slice(0, 14);
    h += shelf('אלבומים', albums.map(t => `<a class="card" href="#cal-${esc(t.cid)}">${artHTML(t)}<span class="t1" dir="auto">${esc(t.album)}</span><span class="t2" dir="auto">${esc(t.artist)}</span></a>`));
  }
  if (ytOn()) h += `<section class="sec" id="ytsec">${S.ytRes?.q === q ? ytResults(S.ytRes.list) : `<button type="button" class="pill" data-act="yt-search" style="width:100%">${ico('video')}${s.length ? 'לא מצאת? חיפוש ישיר ב־YouTube' : 'חיפוש ב־YouTube'}</button>`}</section>`;
  if (au?.length) { const c = ctx(au); h += `<section class="sec"><h2 class="sh"><span>מוזיקה חופשית</span></h2><p class="sub">שירים מלאים מאמנים עצמאיים ב־Audius</p><div class="list">${au.slice(0, 12).map((t, i) => row(t, c, i)).join('')}</div></section>`; }
  if (!s.length && !au?.length && !ytOn()) h += `<div class="empty"><p>לא נמצאו תוצאות עבור „${esc(q)}”.</p></div>`;
  if (!ytOn()) h += ytCard();
  return h;
}

function ytResults(list) {
  list.forEach(t => S.remote.set(t.id, t));
  const c = ctx(list);
  return `<h2 class="sh"><span>מ־YouTube</span></h2>${list.length ? `<div class="list">${list.map((t, i) => row(t, c, i)).join('')}</div>` : '<p class="sub">לא נמצאו תוצאות ב־YouTube.</p>'}`;
}

function vCatAlbum(cid) {
  S.after = async () => {
    const box = $('#cat');
    try {
      const a = await cached('al' + cid, 3600e3, () => net.album(cid));
      if (!$('#cat') || S.route !== 'cal-' + cid) return;
      if (!a) { box.innerHTML = '<div class="empty"><p>האלבום לא נמצא.</p></div>'; return; }
      a.tracks.forEach(t => S.remote.set(t.id, t));
      const c = ctx(a.tracks);
      $('.bt').textContent = a.name;
      box.innerHTML = `<div class="hero"><span class="cover">${artHTML({ artUrl: a.artUrl })}</span><div class="hinfo"><h1 class="ht" dir="auto">${esc(a.name)}</h1>${a.aid ? `<a class="ha" dir="auto" href="#car-${esc(a.aid)}">${esc(a.artist)}</a>` : `<p class="ha" dir="auto">${esc(a.artist)}</p>`}<p class="hm">${esc([a.genre, a.year].filter(Boolean).join(' · '))}</p>${a.tracks.length ? playRow(c) : ''}</div></div>
        <p class="note">${ico('info')}<span>${ytOn() ? 'השירים מתנגנים במלואם דרך YouTube.' : `קטעים של 30 שניות. <button type="button" class="lnk" data-act="yt-setup">לשירים מלאים, חיבור YouTube</button>`}</span></p>
        <div class="list">${a.tracks.map((t, i) => row(t, c, i, { num: t.trackNo || i + 1, sub: t.artist !== a.artist ? t.artist : '' })).join('')}</div>`;
      hydrate(box);
      markNow();
    } catch (e) {
      if ($('#cat')) box.innerHTML = '<div class="empty"><p>לא הצלחנו לטעון את האלבום.</p></div>';
    }
  };
  return bar('אלבום', 'search', 'חיפוש') + `<div class="pg" id="cat"><div class="spin" role="status" aria-label="טוען"></div></div>`;
}

function vCatArtist(aid) {
  S.after = async () => {
    const box = $('#cat');
    try {
      const a = await cached('ar' + aid, 3600e3, () => net.artist(aid));
      if (!$('#cat') || S.route !== 'car-' + aid) return;
      a.songs.forEach(t => S.remote.set(t.id, t));
      const c = ctx(a.songs);
      $('.bt').textContent = a.name;
      const face = a.songs[0] || (a.albums[0] && { artUrl: a.albums[0].artUrl });
      let h = `<div class="hero"><span class="cover round">${artHTML(face || {}, 'round')}</span><div class="hinfo"><h1 class="ht" dir="auto">${esc(a.name)}</h1>${a.songs.length ? playRow(c) : ''}</div></div>`;
      if (a.songs.length) h += `<section class="sec"><h2 class="sh"><span>שירים מובילים</span></h2><div class="list">${a.songs.slice(0, 25).map((t, i) => row(t, c, i, { sub: t.album })).join('')}</div></section>`;
      if (a.albums.length) h += shelf('אלבומים', a.albums.map(x => `<a class="card" href="#cal-${esc(x.cid)}">${artHTML({ artUrl: x.artUrl })}<span class="t1" dir="auto">${esc(x.name)}</span><span class="t2">${esc(x.year)}</span></a>`));
      box.innerHTML = h;
      hydrate(box);
      markNow();
    } catch (e) {
      if ($('#cat')) box.innerHTML = '<div class="empty"><p>לא הצלחנו לטעון את האמן.</p></div>';
    }
  };
  return bar('אמן', 'search', 'חיפוש') + `<div class="pg" id="cat"><div class="spin" role="status" aria-label="טוען"></div></div>`;
}

function vGenre(i) {
  const g = GENRES[+i];
  if (!g) return notFound('search', 'חיפוש');
  S.after = async () => {
    const box = $('#cat');
    try {
      const list = await cached('g' + i, 3600e3, () => net.audiusTrending(g[0]));
      if (!$('#cat') || S.route !== 'gen-' + i) return;
      if (!list.length) { box.innerHTML = '<div class="empty"><p>אין כרגע שירים בסגנון הזה.</p></div>'; return; }
      list.forEach(t => S.remote.set(t.id, t));
      const c = ctx(list);
      box.innerHTML = playRow(c) + `<div class="list" style="margin-top:12px">${list.map((t, k) => row(t, c, k)).join('')}</div>`;
      hydrate(box);
      markNow();
    } catch (e) {
      if ($('#cat')) box.innerHTML = '<div class="empty"><p>לא הצלחנו לטעון שירים. נסה שוב עוד מעט.</p></div>';
    }
  };
  return bar(g[1], 'search', 'חיפוש') + `<div class="sub-top"><h1 class="lt">${esc(g[1])}</h1><p class="sub" style="margin:4px 0 0">שירים מלאים בחינם · פופולרי השבוע ב־Audius</p></div><div class="pg" id="cat"><div class="spin" role="status" aria-label="טוען"></div></div>`;
}

/* ---------------- nav playlists (wide screens) ---------------- */
function renderNavPls() {
  const el = $('#navPls');
  const pls = [...S.pls.values()].sort((a, b) => coll.compare(a.name, b.name));
  el.innerHTML = pls.length ? `<h4>פלייליסטים</h4>${pls.map(p => `<a href="#pl-${esc(p.id)}" dir="auto" class="${S.route === 'pl-' + p.id ? 'on' : ''}">${esc(p.name)}</a>`).join('')}` : '';
}

/* ---------------- now-playing marks ---------------- */
function markNow() {
  for (const e of $$('.row.now')) e.classList.remove('now');
  const id = P.track?.id;
  if (!id) return;
  for (const e of $$('.row[data-id]')) if (e.dataset.id === id) e.classList.add('now');
}

/* ---------------- import ---------------- */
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
  const newOnes = [];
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
      if (tag.pic) {
        try { t.art = await saveArt(await cropSquare(tag.pic, 600), true); } catch { /* picture unreadable */ }
      }
      if (tag.synced) t.lyrics = { synced: tag.synced, src: 'file' };
      else if (tag.lyrics) t.lyrics = isLRC(tag.lyrics) ? { synced: tag.lyrics, src: 'file' } : { plain: tag.lyrics, src: 'file' };
      await store.put('blobs', f, t.id);
      await store.put('tracks', t);
      S.tracks.set(t.id, t);
      newOnes.push(t);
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
  return newOnes;
}

async function addDemo() {
  if (S.tracks.has('demo1')) { const t = S.tracks.get('demo1'); player.playList([t], 0, 'play'); openNP('ly'); return; }
  toast('מכין שיר לדוגמה…', 8000);
  const { makeDemoSong } = await import('./demo.js');
  const d = await makeDemoSong();
  const t = { id: 'demo1', src: 'demo', title: 'שיר הדגמה', artist: 'Musicov', album: 'דוגמאות', albumArtist: 'Musicov', genre: 'דוגמה', year: String(new Date().getFullYear()), duration: d.duration, added: Date.now(), plays: 0, lyrics: { synced: d.lrc, src: 'demo' }, fileName: 'musicov-demo.wav', size: d.audio.size };
  try { if (d.cover) t.art = await saveArt(d.cover, false); } catch { /* no cover */ }
  await store.put('blobs', d.audio, t.id);
  await store.put('tracks', t);
  S.tracks.set(t.id, t);
  toast('השיר לדוגמה נוסף לספרייה');
  render();
  player.playList([t], 0, 'play');
  openNP('ly');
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
  if (x.fav) await saveTrack(x); else { await saveTrack(x); await forgetIfUnused(x); }
  toast(x.fav ? 'נוסף לאהובים' : 'הוסר מהאהובים');
  updateFavButtons();
  if (S.route === 'favs' || S.route === 'library') render();
}
function updateFavButtons() {
  const on = isFav(P.track);
  for (const b of $$('#np .fav')) { b.classList.toggle('on', on); b.innerHTML = ico(on ? 'heartf' : 'heart'); b.setAttribute('aria-pressed', on); }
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
  if (S.route === 'pl-' + p.id || S.route === 'home' || S.route === 'playlists') render(); else renderNavPls();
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
  const L = sortTracks(lib(), 'title');
  const sel = new Set();
  if (!L.length) {
    sheet(`<div class="empty"><p>כדי להוסיף לפלייליסט צריך קודם שירים בספרייה. אפשר גם למצוא שירים בחיפוש ולהוסיף מהתפריט שלהם.</p><button type="button" class="pill solid" data-act="add-files">${ico('upload')}הוספת שירים מהמכשיר</button></div>`);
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
    { icon: 'plus', label: 'הוספת שירים', fn: () => pickSongs(p) },
    items.length && { icon: 'playnext', label: 'נגן הבא', fn: () => { items.slice().reverse().forEach(t => player.playNext(t)); toast('השירים יתנגנו הבאים בתור'); } },
    items.length && { icon: 'shuffle', label: 'ערבוב', fn: () => player.playList(items, 0, 'shuffle') },
    { icon: 'trash', label: 'מחיקת הפלייליסט', danger: true, fn: async () => {
      if (!(await ask('למחוק את הפלייליסט?', `„${p.name}” יימחק. השירים עצמם יישארו בספרייה.`, 'מחיקה'))) return;
      S.pls.delete(p.id);
      await store.del('playlists', p.id);
      if (p.cover) await dropArt(p.cover);
      for (const id of p.items) await forgetIfUnused(S.tracks.get(id));
      toast('הפלייליסט נמחק');
      go('playlists');
    } },
  ]);
}

/* ---------------- track menu & edits ---------------- */
function trackMenu(t, plId) {
  const saved = S.tracks.get(t.id);
  const local = t.src === 'local' || t.src === 'demo';
  const p = plId && S.pls.get(plId);
  actions(trackHead(t), [
    { icon: 'playnext', label: 'נגן הבא', fn: () => { player.playNext(t); toast('יתנגן הבא בתור'); } },
    { icon: 'queue', label: 'הוספה לסוף התור', fn: () => { player.addToQueue(t); toast('נוסף לתור'); } },
    { icon: 'pladd', label: 'הוספה לפלייליסט…', fn: () => addToPlaylistSheet([t]) },
    { icon: isFav(t) ? 'heartf' : 'heart', label: isFav(t) ? 'הסרה מהאהובים' : 'אהבתי', fn: () => toggleFav(t) },
    t.artist && { icon: 'artist', label: 'מעבר לאמן', fn: () => goArtist(t) },
    t.album && { icon: 'album', label: 'מעבר לאלבום', fn: () => goAlbum(t) },
    saved && { icon: 'lyrics', label: t.lyrics ? 'עריכת מילים' : 'הוספת מילים', fn: () => lyricsEditor(saved) },
    local && { icon: 'edit', label: 'עריכת פרטי השיר', fn: () => editTrack(saved) },
    p && { icon: 'remove', label: 'הסרה מהפלייליסט', fn: async () => { p.items = p.items.filter(x => x !== t.id); p.updated = Date.now(); await savePl(p); await forgetIfUnused(S.tracks.get(t.id)); render(); } },
    t.link && t.link.startsWith('https://') && { icon: 'open', label: { itunes: 'פתיחה ב־Apple Music', yt: 'פתיחה ב־YouTube', audius: 'פתיחה ב־Audius' }[t.src] || 'פתיחה באתר', href: t.link },
    local && { icon: 'trash', label: 'מחיקה מהספרייה', danger: true, fn: () => deleteTrack(saved) },
  ]);
}
function goArtist(t) {
  if (t.src === 'itunes' && t.aid) return go('car-' + t.aid);
  if (t.src === 'local' || t.src === 'demo') return go('ar-' + hash(norm(t.artist) || t.artist));
  go('search');
  setTimeout(() => setQuery(t.artist), 0);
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
    <div class="frm-a"><button type="button" class="pill" data-act="sheet-close">ביטול</button><button type="submit" class="pill solid">שמירה</button></div></form>`, { cls: '' });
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
    if (v) t.lyrics = isLRC(v) ? { synced: v, src: 'user' } : { plain: v, src: 'user' };
    else { delete t.lyrics; t.noLyrics = true; }
    await saveTrack(t);
    closeSheet();
    toast(v ? 'המילים נשמרו' : 'המילים נמחקו');
    if (P.track?.id === t.id) resetLyrics();
  };
}

/* ---------------- settings ---------------- */
function ytSection() {
  const key = S.set.ytKey || '';
  return `<h4 class="sh-sec" id="ytsecTitle">${ico('video')}שירים מלאים מ־YouTube</h4>
    <p class="sub" style="margin:0">${key ? '<b class="ok">YouTube מחובר.</b> כל שיר מהקטלוג מתנגן במלואו.' : 'כדי לשמוע כל שיר מהקטלוג במלואו, מדביקים כאן מפתח חינמי של YouTube. המפתח נשמר רק במכשיר הזה.'}</p>
    <label class="fld"><span>מפתח YouTube</span><input id="ytKey" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" dir="ltr" placeholder="AIza…" value="${esc(key)}"></label>
    <div class="frm-row"><button type="button" class="chip" id="ytSave">${ico('check')}<span>שמירה ובדיקה</span></button>${key ? `<button type="button" class="chip danger" id="ytDel">${ico('remove')}ניתוק</button>` : ''}</div>
    <details class="how"${key ? '' : ' open'}><summary>איך משיגים מפתח בחינם</summary><ol class="steps">
      <li>פותחים את <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">Google Cloud</a> עם חשבון Google, נותנים לפרויקט שם (למשל Musicov) ולוחצים Create.</li>
      <li>פותחים את <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener">YouTube Data API v3</a> ולוחצים Enable.</li>
      <li>עוברים ל־<a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Credentials</a>, לוחצים Create credentials ובוחרים API key.</li>
      <li>מעתיקים את המפתח, שמתחיל ב־AIza, ומדביקים אותו כאן למעלה.</li>
    </ol><p class="about">חינם, עד כ־100 שירים חדשים ביום (שיר שכבר נוגן לא נספר שוב). YouTube עשוי להציג פרסומות משלו בחלק מהשירים, והשיר מתנגן כשהנגן מוצג על המסך.</p></details>`;
}
async function settings(focus) {
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const persisted = await navigator.storage?.persisted?.().catch(() => false);
  const L = lib();
  const size = L.reduce((s, t) => s + (t.size || 0), 0);
  const inst = S.sandbox
    ? `<h4 class="sh-sec">${ico('install')}התקנה על הטלפון</h4><p class="sub" style="margin:0">את Musicov מתקינים מהאתר שלה, לא מתוך Claude.</p>`
    : standalone() ? '' : `<h4 class="sh-sec">${ico('install')}התקנה על הטלפון</h4><button type="button" class="pill" data-act="install">${ico('install')}התקנת Musicov</button>`;
  const panel = sheet(`<div class="frm"><h3 class="sh-t">הגדרות</h3>
    ${S.sandbox ? '' : ytSection()}
    ${inst}
    <h4 class="sh-sec">${ico('library')}הספרייה במכשיר</h4>
    <div><div class="kv"><span>שירים בספרייה</span><b>${L.length}</b></div>
    <div class="kv"><span>גודל השירים</span><b>${mb(size)}</b></div>
    ${est && est.quota ? `<div class="kv"><span>מקום שהדפדפן מאפשר</span><b>${mb(est.quota)}</b></div>` : ''}
    <div class="kv"><span>שמירה קבועה במכשיר</span><b>${!store.persistent ? 'לא זמינה' : persisted ? 'פעילה' : 'רגילה'}</b></div></div>
    ${S.sandbox ? '' : `<label class="fld"><span>חנות לחיפוש בקטלוג</span><select id="cc">${Object.keys(CC).map(k => `<option value="${k}"${net.state.country === k ? ' selected' : ''}>${{ IL: 'ישראל', US: 'ארצות הברית', GB: 'בריטניה', FR: 'צרפת', DE: 'גרמניה' }[k]}</option>`).join('')}</select></label>`}
    <p class="sub" style="margin:0">${S.sandbox ? 'השירים נשמרים רק בדפדפן של המכשיר הזה. אם מנקים את נתוני הדפדפן, צריך להוסיף אותם מחדש.' : 'השירים שלך נשמרים רק במכשיר הזה. אין שרת, אין חשבון ואין פרסומות של Musicov.'}</p>
    <button type="button" class="act danger" id="wipe">${ico('trash')}<span>מחיקת כל הספרייה</span></button>
    <p class="about">Musicov 2.0 · קטלוג: iTunes Search API · שירים מלאים: YouTube · מוזיקה חופשית: Audius · מילים: LRCLIB</p>
    <button type="button" class="pill" data-act="sheet-close">סגירה</button></div>`, { cls: 'tall' });
  const cc = $('#cc', panel);
  if (cc) cc.onchange = () => { S.set.country = net.state.country = cc.value; saveSettings(); S.cache.clear(); toast('החנות עודכנה'); };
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
      saveSettings();
      closeSheet();
      toast('YouTube מחובר. עכשיו כל שיר מהקטלוג מתנגן במלואו', 4500);
      render();
    } catch (e) {
      toast(/quota/i.test(e?.reason || '') ? 'המכסה של המפתח נגמרה להיום. נסה שוב מחר' : e?.status ? 'המפתח לא עבד. צריך לבדוק שהעתקת אותו במלואו ושהפעלת את YouTube Data API v3' : 'לא הצלחנו לבדוק את המפתח. צריך חיבור לאינטרנט', 6000);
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
  const panel = sheet(`<div class="frm"><h3 class="sh-t">שירים מלאים מכל העולם</h3><p class="sub" style="margin:0">Musicov מנגנת כל שיר מהקטלוג במלואו דרך הנגן הרשמי של YouTube. בשביל זה מחברים פעם אחת מפתח חינמי של Google. זה לוקח בערך 5 דקות, וההסבר בהגדרות מפורט צעד אחר צעד.</p><button type="button" class="pill solid" id="fsGo">${ico('key')}חיבור YouTube</button><button type="button" class="pill" id="fsPv">${ico('play')}בינתיים, קטע של 30 שניות</button></div>`);
  $('#fsGo', panel).onclick = () => { closeSheet(); settings('yt'); };
  $('#fsPv', panel).onclick = () => { S.set.previewOk = true; saveSettings(); closeSheet(); onPreview(); };
}
function playCtx(list, i, mode) {
  list = list.filter(Boolean);
  const check = mode === 'keep' ? [list[i]] : list;
  if (!S.sandbox && net.enabled() && !S.set.ytKey && !S.set.previewOk && check.some(t => t?.src === 'itunes')) {
    fullSongsSheet(() => player.playList(list, i, mode));
    return;
  }
  player.playList(list, i, mode);
}

/* install on the phone */
let installEvt = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });
addEventListener('appinstalled', () => { installEvt = null; toast('Musicov הותקנה במכשיר'); if (S.route === 'home') render(); });
async function install() {
  if (S.sandbox) { sheet(`<div class="frm"><h3 class="sh-t">התקנה על הטלפון</h3><p class="sub" style="margin:0">את Musicov מתקינים מהאתר שלה, לא מתוך Claude. פותחים את הכתובת של Musicov בדפדפן של הטלפון ומשם מתקינים.</p><button type="button" class="pill" data-act="sheet-close">הבנתי</button></div>`); return; }
  if (standalone()) { toast('Musicov כבר מותקנת במכשיר הזה'); return; }
  if (installEvt) {
    const e = installEvt;
    installEvt = null;
    try { await e.prompt(); const r = await e.userChoice; if (r?.outcome === 'accepted') toast('מתקינים את Musicov…'); } catch { /* dismissed */ }
    return;
  }
  const ios = isIOS();
  sheet(`<div class="frm"><h3 class="sh-t">התקנה על הטלפון</h3><ol class="steps">${ios
    ? '<li>פותחים את Musicov ב־Safari.</li><li>לוחצים על כפתור השיתוף (ריבוע עם חץ למעלה).</li><li>בוחרים „הוספה למסך הבית” ולוחצים „הוספה”.</li>'
    : '<li>פותחים את Musicov ב־Chrome.</li><li>פותחים את התפריט (שלוש הנקודות למעלה).</li><li>בוחרים „התקנת אפליקציה” או „הוספה למסך הבית”.</li>'}</ol><p class="sub" style="margin:0">אחרי זה Musicov נפתחת מהאייקון שלה במסך הבית, במסך מלא, כמו כל אפליקציה.</p><button type="button" class="pill" data-act="sheet-close">הבנתי</button></div>`);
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
  $('#mRing').style.strokeDashoffset = String(125.66 * (1 - (d ? Math.min(1, t / d) : 0)));
  if (S.np && S.mode === 'ly') syncLyrics();
}
function updatePlayState() {
  const on = player.playing();
  document.body.classList.toggle('playing', on);
  $('#np').classList.toggle('paused', !on);
  for (const b of $$('[data-act=toggle]')) { b.querySelector('.pi use')?.setAttribute('href', on ? '#i-pause' : '#i-play'); b.setAttribute('aria-label', on ? 'השהיה' : 'נגן'); }
  const l = $('.feat .lbl');
  if (l) l.textContent = on ? 'מתנגן עכשיו' : 'המשך האזנה';
}
function updateNote() {
  const t = P.track, note = $('#npNote');
  let h = '';
  if (t && P.kind === 'yt') { const v = player.ytId(); h = `מתנגן מ־YouTube${v ? ` · <a href="https://www.youtube.com/watch?v=${encodeURIComponent(v)}" target="_blank" rel="noopener">פתיחה ב־YouTube</a>` : ''}`; }
  else if (t && P.preview) h = `קטע של 30 שניות${S.sandbox ? '' : ' · <button type="button" data-act="yt-setup">לשמוע את השיר המלא</button>'}`;
  else if (t && t.src === 'audius') h = 'שיר מלא בחינם מ־Audius';
  note.hidden = !h;
  note.innerHTML = h;
}

/* the YouTube player sits over the artwork while the player is open, and floats when it is closed */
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
  const sh = $('#bSh'), rp = $('#bRp');
  sh.classList.toggle('on', P.shuffle);
  sh.setAttribute('aria-pressed', P.shuffle);
  rp.classList.toggle('on', P.repeat !== 'off');
  rp.innerHTML = ico(P.repeat === 'one' ? 'repeat1' : 'repeat');
  rp.setAttribute('aria-label', P.repeat === 'one' ? 'חזרה על השיר' : P.repeat === 'all' ? 'חזרה על הכל' : 'חזרה כבויה');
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
  const art = artHTML(t);
  $('#mArt').outerHTML = `<span class="art sm" id="mArt">${artImg(t)}${ico('note')}</span>`;
  $('#mT').textContent = t.title || 'ללא שם';
  $('#mA').textContent = t.artist || '';
  $('#npArt').innerHTML = art;
  $('#npArtS').outerHTML = `<span class="art sm" id="npArtS">${artImg(t)}${ico('note')}</span>`;
  for (const id of ['npT', 'npT2']) $('#' + id).textContent = t.title || 'ללא שם';
  for (const id of ['npA', 'npA2']) $('#' + id).textContent = [t.artist, t.album].filter(Boolean).join(' — ');
  updateNote();
  hydrate($('#mini'));
  hydrate($('#np'));
  updateFavButtons();
  updateTime();
  updatePlayState();
  paintNP(t);
  if (t.art && !artURLs.has(t.art)) artURL(t.art).then(() => player.meta(t));
}

/* colors from the artwork */
async function artColors(src) {
  return new Promise(res => {
    const im = new Image();
    if (!src.startsWith('blob:') && !src.startsWith('data:')) im.crossOrigin = 'anonymous';
    im.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 12;
        const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(im, 0, 0, 12, 12);
        const d = x.getImageData(0, 0, 12, 12).data;
        const avg = (x0, y0) => { let r = 0, g = 0, b = 0; for (let y = y0; y < y0 + 6; y++) for (let k = x0; k < x0 + 6; k++) { const i = (y * 12 + k) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; } return [r / 36, g / 36, b / 36]; };
        res([avg(6, 0), avg(0, 6), avg(3, 3)]);
      } catch { res(null); }
    };
    im.onerror = () => res(null);
    im.src = src;
  });
}
function deepen([r, g, b], maxL) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let h = 0, s = 0, l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return `hsl(${Math.round(h)} ${Math.round(Math.min(0.75, s * 1.15) * 100)}% ${Math.round(Math.min(l, maxL) * 100)}%)`;
}
async function paintNP(t) {
  const np = $('#np');
  const id = t.id;
  let src = artSync(t);
  if (!src && t.art) src = await artURL(t.art);
  const cols = src ? await artColors(src) : null;
  if (P.track?.id !== id) return;
  if (cols) {
    np.style.setProperty('--c1', deepen(cols[0], 0.34));
    np.style.setProperty('--c2', deepen(cols[1], 0.24));
    np.style.setProperty('--c3', deepen(cols[2], 0.1));
  } else {
    np.style.removeProperty('--c1');
    np.style.removeProperty('--c2');
    np.style.removeProperty('--c3');
  }
}

/* now playing sheet */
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
  placeYT(460);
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
  box.innerHTML = '<div class="lmsg"><div class="spin" style="border-color:rgba(255,255,255,.2);border-top-color:#fff"></div></div>';
  const L = await getLyrics(t);
  if (P.track !== t || S.lyFor !== t.id) return;
  const canEdit = S.tracks.has(t.id);
  if (!L || !(L.synced || L.plain)) {
    box.innerHTML = `<div class="lmsg"><p>${L?.instrumental ? 'זה קטע אינסטרומנטלי, בלי מילים.' : 'אין מילים זמינות לשיר הזה.'}</p>${canEdit ? `<button type="button" class="pill" data-act="lyr-edit">${ico('edit')}הוספת מילים</button>` : ''}</div>`;
    return;
  }
  const lines = L.synced && !P.preview ? parseLRC(L.synced) : null;
  const all = lines?.length ? lines.map(l => l.x).join(' ') : (L.plain || '');
  const rtl = isRTL(all);
  box.style.textAlign = rtl ? 'right' : 'left';
  box.style.setProperty('--lo', rtl ? 'right' : 'left');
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
  const els = box.children;
  if (S.lyIdx >= 0 && els[S.lyIdx]) els[S.lyIdx].classList.remove('on');
  S.lyIdx = idx;
  const el = idx >= 0 ? els[idx] : null;
  if (el) el.classList.add('on');
  if (Date.now() < S.lyUser) return;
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
  let h = `<h3><span>הבא בתור</span></h3>`;
  if (!up.length) h += `<p class="qsub">${P.repeat === 'all' ? 'בסוף התור הוא יתחיל מההתחלה.' : 'אין שירים נוספים בתור.'}</p>`;
  else h += `<p class="qsub">${nSongs(up.length)}</p><div class="list">${up.map((t, k) => `<div class="row" data-act="q-jump" data-i="${P.i + 1 + k}" data-id="${esc(t.id)}" role="button" tabindex="0">${artHTML(t, 'sm')}<span class="tx"><span class="t1" dir="auto">${esc(t.title)}</span><span class="t2" dir="auto">${esc(t.artist || '')}</span></span><button type="button" class="ib" data-act="q-rm" data-i="${P.i + 1 + k}" aria-label="הסרה מהתור">${ico('remove')}</button></div>`).join('')}</div>`;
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
    refreshFeat();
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
  } else if (type === 'state') { updatePlayState(); kickRaf(); saveSessionSoon(); }
  else if (type === 'time') updateTime();
  else if (type === 'meta') {
    updateTime();
    const t = P.track, d = player.dur();
    if (t && S.tracks.has(t.id) && d && Math.abs((t.duration || 0) - d) > 1 && !P.preview && (t.src !== 'itunes' || P.kind === 'yt')) { t.duration = d; saveTrack(t); }
  } else if (type === 'queue' || type === 'mode') { if (S.np && S.mode === 'q') renderQueue(); updateModes(); saveSessionSoon(); }
  else if (type === 'error') toast(x?.src && x.src !== 'local' && x.src !== 'demo' ? 'לא הצלחנו לנגן את השיר הזה מהרשת, ממשיכים לבא' : 'לא הצלחנו לנגן את השיר הזה');
  else if (type === 'blocked') toast('הדפדפן חסם ניגון אוטומטי. לחץ על נגן.');
  else if (type === 'start') {
    S.recent = [x.id, ...S.recent.filter(id => id !== x.id)].slice(0, 40);
    if (!S.tracks.has(x.id)) S.remote.set(x.id, x);
    saveRecent();
    const saved = S.tracks.get(x.id);
    if (saved) { saved.plays = (saved.plays || 0) + 1; saved.last = Date.now(); saveTrack(saved); }
  }
});
setInterval(() => { if (player.playing()) saveSession(); }, 10000);
addEventListener('pagehide', saveSession);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveSession(); });

/* ---------------- actions ---------------- */
const ACT = {
  tab: el => { const to = el.dataset.to; if (tabOf(S.route) === to && S.route !== to) go(to); else if (S.route === to) $('#main').scrollTo({ top: 0, behavior: 'smooth' }); else go(to); },
  back: el => back(el.dataset.to),
  row: el => {
    const ids = S.ctx[+el.dataset.c];
    if (!ids) return;
    const list = ids.map(T);
    if (S.route === 'search' && S.q) rememberSearch();
    playCtx(list, +el.dataset.i, 'keep');
  },
  more: el => { const t = T(el.dataset.id); if (t) trackMenu(t, el.dataset.pl); },
  'play-ctx': el => { const ids = S.ctx[+el.dataset.c]; if (ids) playCtx(ids.map(T), 0, 'play'); },
  'shuf-ctx': el => { const ids = S.ctx[+el.dataset.c]; if (ids) playCtx(ids.map(T), 0, 'shuffle'); },
  'add-files': () => { closeSheet(true); $('#fileIn').click(); },
  demo: () => addDemo(),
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
  'sheet-close': () => closeSheet(),
  settings: () => settings(),
  sort: el => { S.set.sort = el.dataset.k; saveSettings(); render(); },
  seg: el => { S.seg = el.dataset.s; for (const b of $$('.seg button')) b.classList.toggle('on', b.dataset.s === S.seg); doSearch(); },
  'q-clear': () => { setQuery(''); $('#q')?.focus(); },
  'recent-q': el => { setQuery(el.dataset.q); rememberSearch(); },
  'clear-searches': () => { S.searches = []; store.put('kv', [], 'searches').catch(() => {}); doSearch(); },
  shelf: el => { const s = el.closest('.sec')?.querySelector('.shelf'); if (s) s.scrollBy({ left: -(+el.dataset.d) * s.clientWidth * 0.85, behavior: reduceMotion ? 'auto' : 'smooth' }); },
  'np-open': () => openNP(),
  'np-close': () => closeNP(),
  'np-more': () => { if (P.track) trackMenu(P.track); },
  'np-mode': el => { S.mode = S.mode === el.dataset.m ? '' : el.dataset.m; applyMode(); kickRaf(); },
  toggle: () => { S.ytHidden = false; player.toggle(); placeYT(); },
  'yt-close': () => { S.ytHidden = true; player.pause(); placeYT(); },
  'yt-setup': () => settings('yt'),
  install: () => install(),
  'yt-search': async el => {
    const q = S.q.trim();
    const sec = el.closest('#ytsec');
    if (!q || !sec) return;
    sec.innerHTML = '<div class="spin" role="status" aria-label="מחפש ב־YouTube"></div>';
    try {
      const items = await cached('y:' + q.toLowerCase(), 3600e3, () => net.ytSearch(q, S.set.ytKey, 15));
      S.ytRes = { q, list: items.map(net.ytTrack) };
      const box = sec.isConnected ? sec : $('#ytsec');
      if (!box || S.q.trim() !== q) return;
      box.innerHTML = ytResults(S.ytRes.list);
      hydrate(box);
      markNow();
    } catch (e) {
      ytFail(e);
      if (sec.isConnected) sec.innerHTML = `<button type="button" class="pill" data-act="yt-search" style="width:100%">${ico('video')}לנסות שוב</button>`;
    }
  },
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
  if (b) b.classList.toggle('solid', $('#main').scrollTop > 40);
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
  // the floating YouTube window can be dragged to any corner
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
  const [tracks, pls, recent, searches, set, session, ym] = await Promise.all([
    store.all('tracks').catch(() => []), store.all('playlists').catch(() => []),
    store.get('kv', 'recent').catch(() => null), store.get('kv', 'searches').catch(() => null),
    store.get('kv', 'settings').catch(() => null), store.get('kv', 'session').catch(() => null),
    store.get('kv', 'ytmap').catch(() => null),
  ]);
  if (Array.isArray(ym)) for (const [k, v] of ym) if (Array.isArray(v)) ytMap.set(k, v);
  for (const t of tracks || []) S.tracks.set(t.id, t);
  for (const p of pls || []) { p.items = (p.items || []).filter(id => S.tracks.has(id)); S.pls.set(p.id, p); }
  S.recent = Array.isArray(recent) ? recent.filter(id => S.tracks.has(id)) : [];
  S.searches = Array.isArray(searches) ? searches : [];
  if (set) Object.assign(S.set, set);
  net.state.country = S.set.country || 'IL';
  player.setVolume(S.set.vol ?? 1);
  for (const r of [$('#vol'), $('#mVol')]) setRange(r, Math.round((S.set.vol ?? 1) * 100), 100);
  bindStatic();
  if (session?.ids?.length) {
    const list = session.ids.map(id => S.tracks.get(id)).filter(Boolean);
    if (list.length) player.restore(list, Math.min(session.i, list.length - 1), session.at, session.shuffle, session.repeat);
  }
  addEventListener('hashchange', route);
  route();
  updateModes();
  if (!store.persistent) toast('האחסון בדפדפן לא זמין, השירים יישמרו רק עד סגירת הדף', 6000);
  if (!S.sandbox && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}
start().catch(e => {
  console.error(e);
  $('#view').innerHTML = '<div class="pg empty"><p>Musicov לא הצליח להיפתח. נסה לרענן את הדף.</p></div>';
});
