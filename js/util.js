// Musicov — small helpers
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ESC[c]);

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function fmt(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
}

export function fmtLong(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  if (m < 60) return m === 1 ? 'דקה אחת' : m + ' דקות';
  const h = Math.floor(m / 60), r = m % 60;
  const hs = h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : h + ' שעות';
  return r ? hs + ' ו־' + (r === 1 ? 'דקה' : r + ' דקות') : hs;
}

export const nSongs = n => (n === 1 ? 'שיר אחד' : n + ' שירים');

const FINALS = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
export function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0591-\u05C7\u0300-\u036f]/g, '')
    .replace(/[ךםןףץ]/g, c => FINALS[c])
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function hash(str) {
  let h = 0x811c9dc5;
  str = String(str);
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

export function hashBytes(u8) {
  let h = 0x811c9dc5;
  const step = Math.max(1, Math.floor(u8.length / 4096));
  for (let i = 0; i < u8.length; i += step) { h ^= u8[i]; h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + u8.length.toString(36);
}

export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

export const isRTL = s => {
  const he = (String(s).match(/[\u0590-\u05FF\u0600-\u06FF]/g) || []).length;
  const la = (String(s).match(/[A-Za-z]/g) || []).length;
  return he >= la;
};

export function mb(n) {
  if (!n) return '0 MB';
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(1) + ' GB';
  return Math.max(1, Math.round(n / 1024 ** 2)) + ' MB';
}

export function loadImage(blob) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob);
    const im = new Image();
    im.onload = () => { res(im); setTimeout(() => URL.revokeObjectURL(u), 2000); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('image')); };
    im.src = u;
  });
}

// Center-crop an image to a square JPEG no larger than max px.
export async function cropSquare(blob, max = 600) {
  let img = null;
  if (self.createImageBitmap) { try { img = await createImageBitmap(blob); } catch { img = null; } }
  if (!img) img = await loadImage(blob);
  const w = img.width, h = img.height, s = Math.min(w, h);
  if (!s) throw new Error('empty image');
  const d = Math.min(max, s);
  const c = document.createElement('canvas');
  c.width = c.height = d;
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, (w - s) / 2, (h - s) / 2, s, s, 0, 0, d, d);
  img.close?.();
  return await new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('encode'))), 'image/jpeg', 0.86));
}
