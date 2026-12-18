// Musicov — read song details (title, artist, album, cover, lyrics) from audio files.
// Supports ID3v2.2/2.3/2.4 + ID3v1 (MP3), MP4/M4A atoms, FLAC and Ogg Vorbis/Opus comments.

const dec = enc => { try { return new TextDecoder(enc); } catch { return new TextDecoder('utf-8'); } };
const D = { latin: dec('windows-1252'), heb: dec('windows-1255'), u8: dec('utf-8'), le: dec('utf-16le'), be: dec('utf-16be') };

const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const be24 = (b, o) => (b[o] << 16) | (b[o + 1] << 8) | b[o + 2];
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const syncsafe = (b, o) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
const str4 = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

async function bytes(file, a, z) {
  return new Uint8Array(await file.slice(a, Math.min(z, file.size)).arrayBuffer());
}

// Many Israeli MP3s carry Hebrew in Windows-1255 while claiming Latin-1.
function latinOrHebrew(b) {
  let hi = 0, heb = 0, asc = 0;
  for (const x of b) {
    if (x >= 0x80) { hi++; if (x >= 0xe0 && x <= 0xfa) heb++; }
    else if ((x >= 65 && x <= 90) || (x >= 97 && x <= 122)) asc++;
  }
  if (heb >= 2 && heb >= hi * 0.8 && heb > asc) return D.heb.decode(b);
  if (hi) { try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { /* not utf-8 */ } }
  return D.latin.decode(b);
}

function text(b, enc) {
  let s;
  if (enc === 1 || enc === 2) {
    let end = b.length - (b.length % 2);
    while (end >= 2 && b[end - 1] === 0 && b[end - 2] === 0) end -= 2;
    b = b.subarray(0, end);
    if (enc === 1 && b[0] === 0xff && b[1] === 0xfe) s = D.le.decode(b.subarray(2));
    else if (enc === 1 && b[0] === 0xfe && b[1] === 0xff) s = D.be.decode(b.subarray(2));
    else s = enc === 2 ? D.be.decode(b) : D.le.decode(b);
  } else {
    let end = b.length;
    while (end && b[end - 1] === 0) end--;
    b = b.subarray(0, end);
    s = enc === 3 ? D.u8.decode(b) : latinOrHebrew(b);
  }
  return s.replace(/\uFEFF/g, '').split('\u0000').map(x => x.trim()).filter(Boolean).join(', ');
}

// Read a null-terminated string; returns [bytes, indexAfterTerminator]
function readZ(b, p, enc) {
  if (enc === 1 || enc === 2) {
    for (let i = p; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return [b.subarray(p, i), i + 2];
    return [b.subarray(p), b.length];
  }
  for (let i = p; i < b.length; i++) if (b[i] === 0) return [b.subarray(p, i), i + 1];
  return [b.subarray(p), b.length];
}

function unsync(b) {
  const out = new Uint8Array(b.length);
  let j = 0;
  for (let i = 0; i < b.length; i++) { out[j++] = b[i]; if (b[i] === 0xff && b[i + 1] === 0) i++; }
  return out.subarray(0, j);
}

export function sniffImage(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp';
  return '';
}

function setPic(m, data, type, mime) {
  if (data.length < 100) return;
  if (m.pic && !(type === 3 && m.picType !== 3)) return;
  m.pic = new Blob([data], { type: sniffImage(data) || mime || 'image/jpeg' });
  m.picType = type;
}

const lrcStamp = t => {
  const mm = Math.floor(t / 60), ss = t - mm * 60;
  return String(mm).padStart(2, '0') + ':' + ss.toFixed(2).padStart(5, '0');
};

/* ---------- ID3v2 ---------- */
const ID3T = { TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album', TPE2: 'albumArtist', TP2: 'albumArtist', TCON: 'genre', TCO: 'genre', TRCK: 'track', TRK: 'track', TYER: 'year', TYE: 'year', TDRC: 'year', TDOR: 'year' };

function validId(b, o, n) {
  if (o + n > b.length) return false;
  for (let i = 0; i < n; i++) { const c = b[o + i]; if (!((c >= 65 && c <= 90) || (c >= 48 && c <= 57))) return false; }
  return true;
}

async function id3v2(file, head, m) {
  const ver = head[3], flags = head[5], size = syncsafe(head, 6);
  if (ver < 2 || ver > 4) return 10 + size;
  let b = await bytes(file, 10, 10 + Math.min(size, 48e6));
  if (ver < 4 && flags & 0x80) b = unsync(b);
  let p = 0;
  if (flags & 0x40) p = ver === 4 ? syncsafe(b, 0) : be32(b, 0) + 4;
  const n = ver === 2 ? 3 : 4, hl = ver === 2 ? 6 : 10;
  while (p + hl <= b.length) {
    if (b[p] === 0 || !validId(b, p, n)) break;
    const id = String.fromCharCode(...b.subarray(p, p + n));
    let sz = ver === 2 ? be24(b, p + 3) : ver === 4 ? syncsafe(b, p + 4) : be32(b, p + 4);
    if (ver === 4) {
      const raw = be32(b, p + 4);
      if (raw !== sz) {
        const ok = q => q >= b.length || b[q] === 0 || validId(b, q, 4);
        if (!ok(p + hl + sz) && ok(p + hl + raw)) sz = raw;
      }
    }
    const fl = ver === 2 ? 0 : b[p + 9];
    let d = b.subarray(p + hl, p + hl + sz);
    p += hl + sz;
    if (ver === 3) { if (fl & 0xc0) continue; if (fl & 0x20) d = d.subarray(1); }
    if (ver === 4) { if (fl & 0x0c) continue; if (fl & 0x40) d = d.subarray(1); if (fl & 0x01) d = d.subarray(4); if (fl & 0x02) d = unsync(d); }
    try { id3frame(id, d, m); } catch (e) { /* skip broken frame */ }
  }
  return 10 + size + (flags & 0x10 ? 10 : 0);
}

function id3frame(id, d, m) {
  if (!d.length) return;
  const key = ID3T[id];
  if (key) { if (!m[key]) m[key] = text(d.subarray(1), d[0]); return; }
  if (id === 'APIC' || id === 'PIC') {
    const enc = d[0];
    let p, mime;
    if (id === 'PIC') { mime = 'image/' + String.fromCharCode(d[1], d[2], d[3]).toLowerCase(); p = 4; }
    else { const [mb, np] = readZ(d, 1, 0); mime = D.latin.decode(mb).toLowerCase(); p = np; }
    if (mime && !mime.includes('/')) mime = 'image/' + mime;
    mime = (mime || '').replace('image/jpg', 'image/jpeg');
    const type = d[p];
    const [, np2] = readZ(d, p + 1, enc);
    setPic(m, d.subarray(np2), type, mime);
    return;
  }
  if (id === 'USLT' || id === 'ULT') {
    const enc = d[0];
    const [, np] = readZ(d, 4, enc);
    const t = text(d.subarray(np), enc);
    if (t && !m.lyrics) m.lyrics = t;
    return;
  }
  if (id === 'SYLT' || id === 'SLT') { const s = sylt(d); if (s && !m.synced) m.synced = s; return; }
  if (id === 'TXXX' || id === 'TXX') {
    const enc = d[0];
    const [db, np] = readZ(d, 1, enc);
    if (/lyric/i.test(text(db, enc)) && !m.lyrics) m.lyrics = text(d.subarray(np), enc);
  }
}

function sylt(d) {
  const enc = d[0], format = d[4];
  if (format !== 2) return null; // only millisecond stamps
  let [, p] = readZ(d, 6, enc);
  const out = [];
  while (p < d.length) {
    const [tb, np] = readZ(d, p, enc);
    if (np + 4 > d.length) break;
    out.push([be32(d, np) / 1000, text(tb, enc).replace(/^[\r\n]+/, '')]);
    p = np + 4;
  }
  if (out.length < 2) return null;
  return out.map(([t, s]) => '[' + lrcStamp(t) + ']' + s).join('\n');
}

async function id3v1(file, m) {
  if (file.size < 128) return;
  const b = await bytes(file, file.size - 128, file.size);
  if (b[0] !== 84 || b[1] !== 65 || b[2] !== 71) return;
  const f = (a, l) => { const s = b.subarray(a, a + l); const z = s.indexOf(0); return latinOrHebrew(z >= 0 ? s.subarray(0, z) : s).trim(); };
  m.title ||= f(3, 30);
  m.artist ||= f(33, 30);
  m.album ||= f(63, 30);
  m.year ||= f(93, 4);
}

/* ---------- MP4 / M4A ---------- */
async function mp4(file, m) {
  let pos = 0;
  for (let guard = 0; pos + 8 <= file.size && guard < 64; guard++) {
    const h = await bytes(file, pos, pos + 16);
    let len = be32(h, 0), hdr = 8;
    const type = str4(h, 4);
    if (len === 1) { len = be32(h, 8) * 4294967296 + be32(h, 12); hdr = 16; }
    else if (len === 0) len = file.size - pos;
    if (len < 8) break;
    if (type === 'moov') {
      const b = await bytes(file, pos + hdr, pos + Math.min(len, 64e6));
      walk(b, 0, b.length, m);
      return;
    }
    pos += len;
  }
}

function walk(b, s, e, m) {
  let p = s;
  while (p + 8 <= e) {
    let len = be32(b, p), hdr = 8;
    const type = str4(b, p + 4);
    if (len === 1) { len = be32(b, p + 12); hdr = 16; }
    else if (len === 0) len = e - p;
    if (len < 8 || p + len > e) break;
    const cs = p + hdr, ce = p + len;
    if (type === 'udta') walk(b, cs, ce, m);
    else if (type === 'meta') walk(b, str4(b, cs + 4) === 'hdlr' ? cs : cs + 4, ce, m);
    else if (type === 'ilst') ilst(b, cs, ce, m);
    p = ce;
  }
}

function ilst(b, s, e, m) {
  let p = s;
  while (p + 8 <= e) {
    const len = be32(b, p);
    if (len < 8 || p + len > e) break;
    const key = D.latin.decode(b.subarray(p + 4, p + 8));
    let q = p + 8;
    while (q + 16 <= p + len) {
      const dl = be32(b, q);
      if (dl < 8) break;
      if (str4(b, q + 4) === 'data') { mp4item(key, be32(b, q + 8) & 0xffffff, b.subarray(q + 16, q + dl), m); break; }
      q += dl;
    }
    p += len;
  }
}

function mp4item(k, kind, v, m) {
  const s = () => D.u8.decode(v).replace(/\0+$/, '').trim();
  switch (k) {
    case '©nam': m.title ||= s(); break;
    case '©ART': m.artist ||= s(); break;
    case 'aART': m.albumArtist ||= s(); break;
    case '©alb': m.album ||= s(); break;
    case '©day': m.year ||= s().slice(0, 4); break;
    case '©gen': m.genre ||= s(); break;
    case '©lyr': m.lyrics ||= s(); break;
    case 'trkn': if (v.length >= 4) m.track ||= String((v[2] << 8) | v[3]); break;
    case 'covr': setPic(m, v, 3, kind === 14 ? 'image/png' : 'image/jpeg'); break;
  }
}

/* ---------- FLAC / Vorbis comments ---------- */
const VC = { TITLE: 'title', ARTIST: 'artist', ALBUM: 'album', ALBUMARTIST: 'albumArtist', 'ALBUM ARTIST': 'albumArtist', GENRE: 'genre', DATE: 'year', YEAR: 'year', TRACKNUMBER: 'track', LYRICS: 'lyrics', UNSYNCEDLYRICS: 'lyrics', UNSYNCED_LYRICS: 'lyrics' };

function vorbis(d, o, m) {
  let p = o;
  p += 4 + le32(d, p);
  const n = le32(d, p);
  p += 4;
  for (let i = 0; i < n && p + 4 <= d.length; i++) {
    const l = le32(d, p);
    p += 4;
    const s = D.u8.decode(d.subarray(p, p + l));
    p += l;
    const eq = s.indexOf('=');
    if (eq < 1) continue;
    const k = s.slice(0, eq).toUpperCase(), v = s.slice(eq + 1).trim();
    if (VC[k]) { if (!m[VC[k]] && v) m[VC[k]] = k === 'DATE' ? v.slice(0, 4) : v; }
    else if (k === 'METADATA_BLOCK_PICTURE' && !m.pic) {
      try {
        const bin = atob(v.replace(/\s/g, ''));
        const u = new Uint8Array(bin.length);
        for (let j = 0; j < bin.length; j++) u[j] = bin.charCodeAt(j);
        flacPicture(u, m);
      } catch { /* bad picture */ }
    }
  }
}

function flacPicture(d, m) {
  let p = 0;
  const type = be32(d, p); p += 4;
  const ml = be32(d, p); p += 4;
  const mime = D.latin.decode(d.subarray(p, p + ml)); p += ml;
  p += 4 + be32(d, p);
  p += 16;
  const len = be32(d, p); p += 4;
  setPic(m, d.subarray(p, p + len), type, mime);
}

async function flac(file, m, start = 0) {
  let p = start + 4;
  for (let i = 0; i < 128 && p + 4 <= file.size; i++) {
    const h = await bytes(file, p, p + 4);
    const last = h[0] & 0x80, type = h[0] & 0x7f, len = be24(h, 1);
    if (type === 4 || type === 6) {
      const d = await bytes(file, p + 4, p + 4 + len);
      if (type === 4) vorbis(d, 0, m); else flacPicture(d, m);
    }
    p += 4 + len;
    if (last) break;
  }
}

async function ogg(file, m) {
  const b = await bytes(file, 0, 2 * 1024 * 1024);
  const packets = [];
  let cur = [], p = 0, serial = null;
  while (p + 27 <= b.length && packets.length < 2) {
    if (str4(b, p) !== 'OggS') break;
    const ser = le32(b, p + 14), nseg = b[p + 26];
    const segs = b.subarray(p + 27, p + 27 + nseg);
    let q = p + 27 + nseg;
    if (serial === null) serial = ser;
    for (const sl of segs) {
      if (ser === serial) {
        cur.push(b.subarray(q, q + sl));
        if (sl < 255) { packets.push(cur); cur = []; }
      }
      q += sl;
    }
    p = q;
  }
  const parts = packets[1];
  if (!parts) return;
  const total = parts.reduce((s, x) => s + x.length, 0);
  const c = new Uint8Array(total);
  let o = 0;
  for (const x of parts) { c.set(x, o); o += x.length; }
  if (c[0] === 3 && D.latin.decode(c.subarray(1, 7)) === 'vorbis') vorbis(c, 7, m);
  else if (D.latin.decode(c.subarray(0, 8)) === 'OpusTags') vorbis(c, 8, m);
}

/* ---------- public ---------- */
export async function readTags(file) {
  const m = {};
  try {
    const h = await bytes(file, 0, 12);
    if (h[0] === 0x49 && h[1] === 0x44 && h[2] === 0x33) {
      const end = await id3v2(file, h, m);
      const after = await bytes(file, end, end + 4);
      if (str4(after, 0) === 'fLaC') await flac(file, m, end);
    } else if (str4(h, 4) === 'ftyp') await mp4(file, m);
    else if (str4(h, 0) === 'fLaC') await flac(file, m);
    else if (str4(h, 0) === 'OggS') await ogg(file, m);
    if (!m.title) await id3v1(file, m);
  } catch (e) {
    console.warn('tags', file.name, e);
  }
  for (const k of ['title', 'artist', 'album', 'albumArtist', 'genre', 'year', 'track', 'lyrics']) {
    if (typeof m[k] === 'string') m[k] = m[k].replace(/\uFEFF/g, '').trim() || undefined;
  }
  if (m.genre) { m.genre = m.genre.replace(/^\(\d+\)/, '').trim(); if (!m.genre || /^\d+$/.test(m.genre)) delete m.genre; }
  if (m.year && !/^\d{4}/.test(m.year)) delete m.year; else if (m.year) m.year = m.year.slice(0, 4);
  if (m.track) m.track = parseInt(m.track, 10) || undefined;
  return m;
}

export function fromName(name) {
  let base = String(name).replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  base = base.replace(/^\d{1,3}\s*[-.)]\s*/, '');
  const parts = base.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
  return { title: base };
}
