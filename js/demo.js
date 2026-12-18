// Musicov — builds a short demo song in the browser (synth music + synced lyrics + cover)
export const DEMO_LRC = `[00:01.00]
[00:03.00]ברוכים הבאים ל־Musicov
[00:07.00]כאן המוזיקה שלך מתנגנת
[00:11.00]בלי פרסומות ובלי הפרעות
[00:15.00]מעלים שירים מהטלפון
[00:19.00]בונים פלייליסט עם תמונה משלך
[00:23.00]המילים זזות יחד עם השיר
[00:27.00]נגיעה בשורה קופצת אליה
[00:31.00]
[00:33.00]עכשיו תורך להוסיף שירים
[00:37.00]`;

export async function makeDemoSong() {
  const sr = 32000, len = 40;
  const ctx = new OfflineAudioContext(1, sr * len, sr);
  const out = ctx.createGain();
  out.gain.setValueAtTime(0, 0);
  out.gain.linearRampToValueAtTime(0.9, 1.2);
  out.gain.setValueAtTime(0.9, len - 4);
  out.gain.linearRampToValueAtTime(0, len - 0.3);
  out.connect(ctx.destination);

  const echo = ctx.createDelay();
  echo.delayTime.value = 0.375;
  const fb = ctx.createGain(); fb.gain.value = 0.3;
  const wet = ctx.createGain(); wet.gain.value = 0.3;
  echo.connect(fb); fb.connect(echo); echo.connect(wet); wet.connect(out);

  const f = m => 440 * 2 ** ((m - 69) / 12);
  const note = (m, t, d, type, vol, att = 0.01, send = false) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.value = f(m);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + att);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g); g.connect(out);
    if (send) g.connect(echo);
    o.start(t); o.stop(t + d + 0.05);
  };
  const noise = ctx.createBuffer(1, sr * 0.06, sr);
  const nd = noise.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  const hat = t => {
    const s = ctx.createBufferSource(), hp = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise; hp.type = 'highpass'; hp.frequency.value = 7000;
    g.gain.setValueAtTime(0.05, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    s.connect(hp); hp.connect(g); g.connect(out); s.start(t);
  };
  const kick = t => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(0.55, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.32);
  };

  // Am – F – C – G, one chord every 2 seconds
  const prog = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
  const lead = [[76, 72, 69, 72], [77, 72, 69, 72], [76, 72, 67, 72], [74, 71, 67, 71]];
  const arp = [0, 1, 2, 1, 2, 0, 2, 1];
  const bars = 19;
  for (let b = 0; b < bars; b++) {
    const t0 = 1 + b * 2, ch = prog[b % 4];
    ch.forEach(m => note(m, t0, 2.2, 'triangle', 0.045, 0.35));
    note(ch[0] - 12, t0, 0.95, 'sine', 0.24);
    note(ch[0] - 12, t0 + 1, 0.95, 'sine', 0.2);
    if (b >= 1) for (let s = 0; s < 8; s++) note(ch[arp[s]] + 12, t0 + s * 0.25, 0.22, 'triangle', 0.05, 0.005, true);
    if (b >= 3 && b < bars - 1) for (let k = 0; k < 4; k++) { kick(t0 + k * 0.5); hat(t0 + k * 0.5 + 0.25); }
    if (b >= 5 && b < bars - 2) {
      const ln = lead[b % 4];
      [[0, 0.5], [0.5, 0.5], [1, 0.75], [1.75, 0.25]].forEach(([at, d], k) => note(ln[k], t0 + at, d + 0.2, 'sine', 0.09, 0.02, true));
    }
  }
  const buf = await ctx.startRendering();
  return { audio: wav(buf), cover: await cover(), lrc: DEMO_LRC, duration: len };
}

function wav(buf) {
  const data = buf.getChannelData(0), n = data.length;
  const ab = new ArrayBuffer(44 + n * 2), v = new DataView(ab);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, data[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return new Blob([ab], { type: 'audio/wav' });
}

async function cover() {
  try { await Promise.all([document.fonts.load('64px "Great Vibes"'), document.fonts.load('500 36px "Frank Ruhl Libre"')]); } catch { /* fallback fonts */ }
  const c = document.createElement('canvas');
  c.width = c.height = 600;
  const x = c.getContext('2d');
  const bg = x.createRadialGradient(300, 160, 40, 300, 300, 520);
  bg.addColorStop(0, '#2a241d'); bg.addColorStop(0.55, '#111012'); bg.addColorStop(1, '#050506');
  x.fillStyle = bg; x.fillRect(0, 0, 600, 600);
  const gold = x.createLinearGradient(120, 80, 480, 520);
  gold.addColorStop(0, '#f5e8cc'); gold.addColorStop(0.5, '#d8bb8b'); gold.addColorStop(1, '#9a7542');
  x.strokeStyle = gold;
  for (const [r, a] of [[250, 0.32], [222, 0.16], [194, 0.1]]) { x.globalAlpha = a; x.lineWidth = 2; x.beginPath(); x.arc(300, 270, r, 0, Math.PI * 2); x.stroke(); }
  x.globalAlpha = 1;
  const d = document.querySelector('#i-logo path')?.getAttribute('d');
  if (d && self.Path2D) {
    x.save(); x.translate(150, 110); x.scale(3, 3); x.fillStyle = gold; x.fill(new Path2D(d)); x.restore();
  }
  x.fillStyle = gold;
  x.textAlign = 'center';
  x.font = '64px "Great Vibes", cursive';
  x.fillText('Musicov', 300, 488);
  x.font = '500 34px "Frank Ruhl Libre", serif';
  x.globalAlpha = 0.85;
  x.fillText('שיר הדגמה', 300, 546);
  return await new Promise(res => c.toBlob(res, 'image/jpeg', 0.9));
}
