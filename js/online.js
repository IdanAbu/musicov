// Musicov — online sources.
// YouTube (main source): search and trending through the YouTube Data API with the person's own key,
// playback through the official embedded player. Nothing is downloaded or stored.
// iTunes Search API: instant song/artist search, album pages and real album covers.
// LRCLIB: lyrics.
import { norm } from './util.js';

export const state = { allowed: true, blocked: false, country: 'IL' };
export function setAllowed(v) { state.allowed = !!v; }
export const enabled = () => state.allowed && !state.blocked && navigator.onLine !== false;

addEventListener('securitypolicyviolation', e => {
  if (/itunes|lrclib|googleapis|youtube|applemarketingtools/.test(e.blockedURI || '')) state.blocked = true;
});

const enc = encodeURIComponent;

async function json(url, ms = 10000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

function jsonp(url, ms = 10000) {
  return new Promise((res, rej) => {
    const cb = '__mcv' + Math.random().toString(36).slice(2);
    const s = document.createElement('script');
    const done = () => { clearTimeout(t); delete window[cb]; s.remove(); };
    const t = setTimeout(() => { done(); rej(new Error('timeout')); }, ms);
    window[cb] = d => { done(); res(d); };
    s.onerror = () => { done(); rej(new Error('jsonp')); };
    s.src = url + (url.includes('?') ? '&' : '?') + 'callback=' + cb;
    document.head.appendChild(s);
  });
}

/* ---------------- iTunes catalog ---------------- */
let itMode = (() => { try { return localStorage.getItem('mcv-it') || 'fetch'; } catch { return 'fetch'; } })();
async function itunes(path) {
  const url = 'https://itunes.apple.com/' + path;
  if (itMode === 'jsonp') return jsonp(url, 7000);
  try { return await json(url, 7000); }
  catch (e) {
    if (!(e instanceof TypeError)) throw e;
    itMode = 'jsonp';
    try { localStorage.setItem('mcv-it', 'jsonp'); } catch { /* private mode */ }
    return jsonp(url, 7000);
  }
}
// Catalog pictures come in any size: small ones for lists load much faster.
export const sz = (u, px) => (u ? u.replace(/\/\d+x\d+(bb)?\.(jpg|png|webp)$/i, `/${px}x${px}bb.jpg`) : '');
const big = u => (u ? u.replace(/\/\d+x\d+(bb)?\.(jpg|png|webp)$/i, '/600x600bb.jpg') : '');

export function itTrack(r) {
  return {
    id: 'it' + r.trackId, src: 'itunes', preview: true,
    title: r.trackName || '', artist: r.artistName || '', album: r.collectionName || '',
    artUrl: big(r.artworkUrl100 || r.artworkUrl60), duration: (r.trackTimeMillis || 0) / 1000,
    url: r.previewUrl, year: (r.releaseDate || '').slice(0, 4), genre: r.primaryGenreName || '',
    explicit: r.trackExplicitness === 'explicit', cid: r.collectionId, aid: r.artistId,
    trackNo: r.trackNumber, disc: r.discNumber, link: r.trackViewUrl || '',
  };
}
const songsOf = d => (d?.results || []).filter(r => r.wrapperType === 'track' && r.kind === 'song').map(itTrack);

export async function searchSongs(q, limit = 40) {
  return songsOf(await itunes(`search?term=${enc(q)}&media=music&entity=song&limit=${limit}&country=${state.country}`));
}

export async function album(cid) {
  const d = await itunes(`lookup?id=${enc(cid)}&entity=song&country=${state.country}`);
  const res = d?.results || [];
  const col = res.find(r => r.wrapperType === 'collection');
  const tracks = songsOf(d).sort((a, b) => (a.disc || 1) - (b.disc || 1) || (a.trackNo || 0) - (b.trackNo || 0));
  if (!col && !tracks.length) return null;
  return {
    name: col?.collectionName || tracks[0]?.album || '', artist: col?.artistName || tracks[0]?.artist || '',
    aid: col?.artistId || tracks[0]?.aid, year: (col?.releaseDate || '').slice(0, 4), genre: col?.primaryGenreName || '',
    artUrl: big(col?.artworkUrl100) || tracks[0]?.artUrl || '', tracks,
  };
}

export async function artist(aid) {
  const [s, a] = await Promise.allSettled([
    itunes(`lookup?id=${enc(aid)}&entity=song&limit=50&country=${state.country}`),
    itunes(`lookup?id=${enc(aid)}&entity=album&limit=40&country=${state.country}`),
  ]);
  const sd = s.status === 'fulfilled' ? s.value : null, ad = a.status === 'fulfilled' ? a.value : null;
  if (!sd && !ad) throw new Error('artist');
  const info = (sd?.results || ad?.results || []).find(r => r.wrapperType === 'artist');
  const songs = songsOf(sd);
  const albums = (ad?.results || []).filter(r => r.wrapperType === 'collection').map(r => ({
    cid: r.collectionId, name: r.collectionName, artist: r.artistName, year: (r.releaseDate || '').slice(0, 4), artUrl: big(r.artworkUrl100),
  }));
  return { name: info?.artistName || songs[0]?.artist || '', songs, albums };
}

export async function charts() {
  const cc = state.country.toLowerCase();
  const d = await json(`https://rss.applemarketingtools.com/api/v2/${cc}/music/most-played/25/songs.json`);
  const ids = (d?.feed?.results || []).map(r => r.id).filter(Boolean);
  if (!ids.length) return [];
  const l = await itunes(`lookup?id=${ids.join(',')}&country=${state.country}`);
  const map = new Map(songsOf(l).map(t => [t.id, t]));
  return ids.map(id => map.get('it' + id)).filter(Boolean);
}

// The real album cover for a song (used for YouTube songs, whose own picture is a video frame).
export async function findCover(artistName, title) {
  const wt = norm(title), wa = norm(artistName);
  if (!wt) return null;
  const list = await searchSongs([artistName, title].filter(Boolean).join(' '), 8);
  const hit = list.find(r => {
    const rt = norm(r.title), ra = norm(r.artist);
    const titleOk = rt === wt || rt.startsWith(wt) || wt.startsWith(rt);
    const artistOk = !wa || ra.includes(wa) || wa.includes(ra);
    return titleOk && artistOk;
  });
  return hit ? { artUrl: hit.artUrl, album: hit.album, year: hit.year } : null;
}

/* ---------------- YouTube ---------------- */
const YTA = 'https://www.googleapis.com/youtube/v3/';
const decode = v => (v && /[&<]/.test(v) ? new DOMParser().parseFromString(v, 'text/html').documentElement.textContent : v || '');
const usage = { add: () => {} };
export function onUsage(f) { usage.add = f; }

async function gapi(url, cost, ms = 12000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal });
    let d = null;
    try { d = await r.json(); } catch { d = null; }
    if (!r.ok) {
      const reason = d?.error?.errors?.[0]?.reason || d?.error?.status || 'HTTP ' + r.status;
      const e = new Error(reason);
      e.reason = reason;
      e.status = r.status;
      throw e;
    }
    usage.add(cost);
    return d;
  } finally {
    clearTimeout(t);
  }
}

const thumb = th => (th?.medium?.url || th?.high?.url || th?.default?.url || '');
export const isoDur = s => {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(s || '');
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
};

export function ytTrack(it) {
  let title = it.title || '';
  let artistName = (it.channel || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  title = title
    .replace(/\s*[([][^)\]]*(official|video|audio|lyric|visuali[sz]er|clip|קליפ|רשמי|\bhd\b|4k|m\/v)[^)\]]*[)\]]/gi, '')
    .replace(/\s*\|\s*[^|]*(official|video|audio|lyric|clip|קליפ|רשמי|prod|\bhd\b|4k)[^|]*$/i, '')
    .trim();
  const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m) { artistName = m[1].trim(); title = m[2].trim(); }
  return {
    id: 'yt' + it.vid, src: 'yt', vid: it.vid, title: title || it.title, artist: artistName, album: '',
    artUrl: it.thumb, duration: it.dur || 0, link: 'https://www.youtube.com/watch?v=' + it.vid,
  };
}

export async function ytCheckKey(key) {
  await gapi(`${YTA}videos?part=id&id=jNQXAC9IVRw&key=${enc(key)}`, 1);
  return true;
}

// Search YouTube (100 quota units). opts: { long: DJ sets over 20 minutes, music: Music category only, page }
export async function ytSearch(q, key, opts = {}) {
  const max = opts.max || 20;
  let u = `${YTA}search?part=snippet&type=video&videoEmbeddable=true&maxResults=${max}&q=${enc(q)}&key=${enc(key)}`;
  if (opts.music) u += '&videoCategoryId=10';
  if (opts.long) u += '&videoDuration=long';
  if (opts.page) u += '&pageToken=' + enc(opts.page);
  if (opts.region) u += '&regionCode=' + enc(opts.region);
  const d = await gapi(u, 100);
  const items = (d?.items || []).filter(i => i.id?.videoId).map(i => ({
    vid: i.id.videoId, title: decode(i.snippet?.title), channel: decode(i.snippet?.channelTitle),
    thumb: thumb(i.snippet?.thumbnails), live: i.snippet?.liveBroadcastContent === 'live',
  })).filter(i => !i.live);
  return { items, next: d?.nextPageToken || '' };
}

// Lengths of up to 50 videos (1 quota unit).
export async function ytDurations(ids, key) {
  const m = new Map();
  if (!ids.length) return m;
  const d = await gapi(`${YTA}videos?part=contentDetails,status&id=${ids.slice(0, 50).map(enc).join(',')}&key=${enc(key)}`, 1);
  for (const v of d?.items || []) m.set(v.id, { dur: isoDur(v.contentDetails?.duration), embeddable: v.status?.embeddable !== false });
  return m;
}

// The most popular music videos right now in a country (1 quota unit).
export async function ytTrending(key, region = 'IL', max = 30) {
  const d = await gapi(`${YTA}videos?part=snippet,contentDetails,status&chart=mostPopular&videoCategoryId=10&regionCode=${enc(region)}&maxResults=${max}&key=${enc(key)}`, 1);
  return (d?.items || []).filter(v => v.status?.embeddable !== false).map(v => ytTrack({
    vid: v.id, title: decode(v.snippet?.title), channel: decode(v.snippet?.channelTitle),
    thumb: thumb(v.snippet?.thumbnails), dur: isoDur(v.contentDetails?.duration),
  }));
}

const OFF = /\b(live|cover|karaoke|instrumental|remix|8d|slowed|sped ?up|reverb|nightcore|reaction|lyrics? video)\b|הופעה|קריוקי|קאבר|רמיקס/i;
// Finds the official recording of a catalog song (100 quota units); best matches first.
export async function ytResolve(t, key) {
  const q = [t.artist, t.title].filter(Boolean).join(' ');
  const { items } = await ytSearch(q, key, { max: 6, music: true });
  return rankFor(t, items).slice(0, 4).map(x => x.vid);
}
export function rankFor(t, items) {
  const wt = norm(t.title), wa = norm(t.artist);
  const score = (it, i) => {
    const ti = norm(it.title), ch = norm(it.channel);
    let s = -i * 0.3;
    if (/\s-\sTopic$/i.test(it.channel)) s += 4;
    if (/official audio|audio oficial|אודיו/i.test(it.title)) s += 2;
    if (wt && ti.includes(wt)) s += 3;
    if (wa && (ti.includes(wa) || ch.includes(wa))) s += 2;
    if (OFF.test(it.title) && !OFF.test(t.title || '')) s -= 5;
    return s;
  };
  return items.map((it, i) => [score(it, i), it]).filter(x => x[0] > -1.5).sort((a, b) => b[0] - a[0]).map(x => x[1]);
}

/* ---------------- LRCLIB lyrics ---------------- */
export async function lrclib(t) {
  const base = 'https://lrclib.net/api/';
  const qs = `artist_name=${enc(t.artist || '')}&track_name=${enc(t.title || '')}`;
  let r = null;
  if (t.artist && t.title) {
    r = await json(base + 'get?' + qs + (t.album ? '&album_name=' + enc(t.album) : '') + (t.duration ? '&duration=' + Math.round(t.duration) : ''));
  }
  if (!r || !(r.syncedLyrics || r.plainLyrics || r.instrumental)) {
    const list = await json(base + 'search?' + (t.artist ? qs : 'q=' + enc(t.title || '')));
    if (Array.isArray(list)) r = list.find(x => x.syncedLyrics) || list.find(x => x.plainLyrics) || null;
  }
  if (!r) return null;
  if (r.instrumental && !r.plainLyrics) return { instrumental: true, src: 'lrclib' };
  return { synced: r.syncedLyrics || '', plain: r.plainLyrics || '', src: 'lrclib' };
}
