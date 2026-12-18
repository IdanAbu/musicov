// Musicov — online sources: iTunes Search API (catalog + 30s previews),
// Audius (free full-length tracks from independent artists) and LRCLIB (lyrics).
import { norm } from './util.js';

const APP = 'Musicov';
const AU = 'https://api.audius.co/v1';
export const state = { allowed: true, blocked: false, country: 'IL' };

export function setAllowed(v) { state.allowed = !!v; }
export const enabled = () => state.allowed && !state.blocked && navigator.onLine !== false;

addEventListener('securitypolicyviolation', e => {
  if (/itunes|lrclib|audius|applemarketingtools/.test(e.blockedURI || '')) state.blocked = true;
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

async function itunes(path) {
  const url = 'https://itunes.apple.com/' + path;
  try { return await json(url); } catch (e) { return await jsonp(url); }
}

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

const songsOf = d => (d?.results || []).filter(r => r.wrapperType === 'track' && r.kind === 'song' && r.previewUrl).map(itTrack);

export async function searchSongs(q) {
  const d = await itunes(`search?term=${enc(q)}&media=music&entity=song&limit=60&country=${state.country}`);
  return songsOf(d);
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
    artUrl: big(col?.artworkUrl100) || tracks[0]?.artUrl || '', link: col?.collectionViewUrl || '', tracks,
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
  return { name: info?.artistName || songs[0]?.artist || '', link: info?.artistLinkUrl || '', songs, albums };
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

/* Audius: full songs that artists published for free */
function auTrack(t) {
  return {
    id: 'au' + t.id, src: 'audius', full: true,
    title: t.title || '', artist: t.user?.name || '', album: '',
    artUrl: t.artwork?.['480x480'] || t.artwork?.['1000x1000'] || t.artwork?.['150x150'] || '',
    duration: t.duration || 0, url: `${AU}/tracks/${enc(t.id)}/stream?app_name=${APP}`,
    genre: t.genre || '', link: t.permalink ? 'https://audius.co' + t.permalink : '',
  };
}
const auList = d => (d?.data || []).filter(t => t && t.id && t.is_streamable !== false && !t.is_stream_gated).map(auTrack);

export async function audiusSearch(q) {
  return auList(await json(`${AU}/tracks/search?query=${enc(q)}&app_name=${APP}`)).slice(0, 20);
}
export async function audiusTrending(genre) {
  return auList(await json(`${AU}/tracks/trending?app_name=${APP}&time=week${genre ? '&genre=' + enc(genre) : ''}`)).slice(0, 40);
}

/* LRCLIB lyrics */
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

/* YouTube: search with the person's own free API key; playback uses the official embedded player */
const YTA = 'https://www.googleapis.com/youtube/v3/';
const decode = v => (v && /[&<]/.test(v) ? new DOMParser().parseFromString(v, 'text/html').documentElement.textContent : v || '');

async function gapi(url, ms = 10000) {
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
    return d;
  } finally {
    clearTimeout(t);
  }
}

export async function ytCheckKey(key) {
  await gapi(`${YTA}videos?part=id&id=jNQXAC9IVRw&key=${enc(key)}`);
  return true;
}

export async function ytSearch(q, key, max = 12) {
  const d = await gapi(`${YTA}search?part=snippet&type=video&videoEmbeddable=true&videoCategoryId=10&maxResults=${max}&q=${enc(q)}&key=${enc(key)}`);
  return (d?.items || []).filter(i => i.id?.videoId).map(i => {
    const th = i.snippet?.thumbnails || {};
    return { vid: i.id.videoId, title: decode(i.snippet?.title), channel: decode(i.snippet?.channelTitle), thumb: th.maxres?.url || th.medium?.url || th.high?.url || th.default?.url || '' };
  });
}

const OFF = /\b(live|cover|karaoke|instrumental|remix|8d|slowed|sped ?up|reverb|nightcore|reaction|lyrics? video)\b|הופעה|קריוקי|קאבר|רמיקס/i;
// Finds the official recording of a catalog song; best matches first.
export async function ytResolve(t, key) {
  const q = [t.artist, t.title].filter(Boolean).join(' ');
  const items = await ytSearch(q, key, 6);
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
  return items.map((it, i) => [score(it, i), it]).sort((a, b) => b[0] - a[0]).slice(0, 4).map(x => x[1].vid);
}

export function ytTrack(it) {
  let title = it.title || '';
  let artist = (it.channel || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  title = title
    .replace(/\s*[([][^)\]]*(official|video|audio|lyric|visuali[sz]er|clip|קליפ|רשמי|\bhd\b|4k|m\/v)[^)\]]*[)\]]/gi, '')
    .replace(/\s*\|.*$/, '')
    .trim();
  const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m) { artist = m[1].trim(); title = m[2].trim(); }
  return { id: 'yt' + it.vid, src: 'yt', vid: it.vid, title: title || it.title, artist, album: '', artUrl: it.thumb, duration: 0, link: 'https://www.youtube.com/watch?v=' + it.vid };
}
