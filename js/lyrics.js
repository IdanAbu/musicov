// Musicov — lyrics helpers (LRC parsing, plain text)
const STAMP = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;

export function isLRC(t) {
  return ((t || '').match(STAMP) || []).length >= 3;
}

export function parseLRC(src) {
  let offset = 0;
  const out = [];
  for (const raw of String(src || '').split(/\r?\n/)) {
    const off = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
    if (off) { offset = Number(off[1]) / 1000; continue; }
    const re = new RegExp(STAMP.source, 'g');
    const times = [];
    let mt, last = 0;
    const line = raw.trimStart();
    while ((mt = re.exec(line)) && mt.index === last) {
      times.push(Number(mt[1]) * 60 + parseFloat(mt[2].replace(':', '.')));
      last = re.lastIndex;
    }
    if (!times.length) continue;
    const x = line.slice(last).replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').trim();
    for (const t of times) out.push({ t: Math.max(0, t - offset), x });
  }
  out.sort((a, b) => a.t - b.t);
  // drop a trailing run of empty lines
  while (out.length && !out[out.length - 1].x) out.pop();
  return out;
}

export function lrcToPlain(src) {
  return parseLRC(src).map(l => l.x).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function plainOf(ly) {
  if (!ly) return '';
  return ly.plain || (ly.synced ? lrcToPlain(ly.synced) : '');
}

// index of the line that is playing at time t
export function lineAt(lines, t) {
  let lo = 0, hi = lines.length - 1, idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].t <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return idx;
}
