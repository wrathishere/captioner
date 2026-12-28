// Pure caption editing operations. Every function returns new objects.
export const newId = () => Math.random().toString(16).slice(2, 12);

export function cueText(cue) {
  return cue.words
    .map((w, i) => (i ? (w.br ? '\n' : w.sp === false ? '' : ' ') : '') + w.text)
    .join('');
}

const round = (v) => Math.round(v * 1000) / 1000;

function tokenize(text) {
  const out = [];
  text.split('\n').forEach((line) => {
    line.split(/\s+/).filter(Boolean).forEach((token, i) => {
      out.push({ text: token, br: out.length > 0 && i === 0 });
    });
  });
  return out;
}

// Longest common subsequence: which words are unchanged and keep their timing.
function matches(a, b) {
  const table = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const pairs = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (table[i + 1][j] >= table[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

export function editText(cue, text) {
  if (text === cueText(cue)) return cue;
  // Text without spaces (Japanese, Chinese) keeps the old pieces where they match.
  if (cue.words.some((w) => w.sp === false) && !/\s/.test(text.trim())) {
    return { ...cue, words: spread([{ text: text.trim() }], cue.start, cue.end) };
  }
  const tokens = tokenize(text);
  const old = cue.words;
  if (tokens.length === old.length) {
    return { ...cue, words: tokens.map((t, i) => ({ ...old[i], text: t.text, br: t.br || undefined })) };
  }
  const pairs = [[-1, -1], ...matches(old.map((w) => w.text), tokens.map((t) => t.text)), [old.length, tokens.length]];
  const words = [];
  for (let p = 1; p < pairs.length; p++) {
    const [oi, ti] = pairs[p - 1];
    const [oj, tj] = pairs[p];
    const fresh = tokens.slice(ti + 1, tj);
    if (fresh.length) {
      let from = oi >= 0 ? old[oi].end : cue.start;
      let to = oj < old.length ? old[oj].start : cue.end;
      const replaced = old.slice(oi + 1, oj);
      if (replaced.length) [from, to] = [replaced[0].start, replaced[replaced.length - 1].end];
      // No free time between neighbours: borrow half of an adjacent word.
      if (to - from < 0.05 * fresh.length) {
        if (words.length) {
          const prev = words[words.length - 1];
          from = round((prev.start + prev.end) / 2);
          words[words.length - 1] = { ...prev, end: from };
          to = Math.max(to, from + 0.05 * fresh.length);
        } else to = from + 0.05 * fresh.length;
      }
      words.push(...spread(fresh, from, to));
    }
    if (tj < tokens.length) words.push({ ...old[oj], br: tokens[tj].br || undefined });
  }
  return { ...cue, words };
}

export function spread(tokens, start, end) {
  const total = tokens.reduce((n, t) => n + t.text.length + 1, 0) || 1;
  let cursor = start;
  return tokens.map((t) => {
    const share = ((end - start) * (t.text.length + 1)) / total;
    const word = { ...t, br: t.br || undefined, start: round(cursor), end: round(cursor + share) };
    cursor += share;
    return word;
  });
}

// Move or stretch a cue. Moving shifts words; trimming rescales them.
export function retime(cue, start, end) {
  start = Math.max(0, round(start));
  end = Math.max(start + 0.1, round(end));
  const scale = (end - start) / Math.max(0.001, cue.end - cue.start);
  const map = (t) => round(start + (t - cue.start) * scale);
  return { ...cue, start, end, words: cue.words.map((w) => ({ ...w, start: map(w.start), end: map(w.end) })) };
}

// Clamp a requested range so captions on a track never overlap.
export function fitRange(cues, id, start, end, duration, mode) {
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  const index = sorted.findIndex((c) => c.id === id);
  const low = index > 0 ? sorted[index - 1].end : 0;
  const high = index < sorted.length - 1 ? sorted[index + 1].start : duration || Infinity;
  if (mode === 'move') {
    const length = end - start;
    const s = Math.max(low, Math.min(start, high - length));
    return [s, Math.min(s + length, high)];
  }
  const cue = sorted[index];
  if (mode === 'start') return [Math.max(low, Math.min(start, cue.end - 0.1)), cue.end];
  return [cue.start, Math.min(high, Math.max(end, cue.start + 0.1))];
}

export function split(cues, id, time) {
  return cues.flatMap((cue) => {
    if (cue.id !== id || cue.words.length < 2) return [cue];
    let at = cue.words.findIndex((w) => (w.start + w.end) / 2 > time);
    if (at < 0) at = cue.words.length;
    if (at === 0 || at === cue.words.length) at = Math.ceil(cue.words.length / 2);
    const left = cue.words.slice(0, at);
    const right = cue.words.slice(at).map((w, i) => (i ? w : { ...w, br: undefined }));
    return [
      { ...cue, words: left, end: left[left.length - 1].end },
      { id: newId(), words: right, start: right[0].start, end: cue.end },
    ];
  });
}

export function mergeNext(cues, id) {
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  const i = sorted.findIndex((c) => c.id === id);
  if (i < 0 || i === sorted.length - 1) return cues;
  const [a, b] = [sorted[i], sorted[i + 1]];
  sorted.splice(i, 2, { ...a, end: b.end, words: [...a.words, ...b.words] });
  return sorted;
}

export function addCue(cues, time, duration) {
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  if (sorted.some((c) => time >= c.start && time < c.end)) return null;
  const next = sorted.find((c) => c.start > time);
  const end = Math.min(time + 2, next ? next.start : duration || time + 2);
  if (end - time < 0.1) return null;
  const cue = { id: newId(), start: round(time), end: round(end), words: [{ text: 'New caption', start: round(time), end: round(end) }] };
  return { cue, cues: [...sorted, cue].sort((a, b) => a.start - b.start) };
}

export function formatTime(t) {
  const ms = Math.max(0, Math.round(t * 1000));
  const m = Math.floor(ms / 60000);
  return `${m}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}

export function parseTime(text) {
  const match = /^\s*(?:(\d+):)?(\d+(?:\.\d+)?)\s*$/.exec(text);
  return match ? Number(match[1] || 0) * 60 + Number(match[2]) : null;
}
