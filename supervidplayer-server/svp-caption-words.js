'use strict';

const wordKey = text => String(text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const parts = text => String(text || '').trim().split(/\s+/u).filter(Boolean);
const eventOnly = text => /^(?:\[(?:music|applause|laughter|silence|inaudible|unclear speech)\]|\(music\)|[♪*]+)$/i.test(text.trim());

function align(left, right, match) {
  const scores = Array.from({ length: left.length + 1 }, () => new Float64Array(right.length + 1));
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      const weight = match(left[i], right[j]);
      scores[i][j] = Math.max(scores[i + 1][j], scores[i][j + 1], weight > 0 ? weight + scores[i + 1][j + 1] : 0);
    }
  }
  const pairs = [];
  for (let i = 0, j = 0; i < left.length && j < right.length;) {
    const weight = match(left[i], right[j]);
    if (weight > 0 && Math.abs(scores[i][j] - weight - scores[i + 1][j + 1]) < 1e-8) { pairs.push([i++, j++]); }
    else if (scores[i + 1][j] > scores[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

function fillTimings(words, start, end) {
  for (let i = 0; i < words.length;) {
    if (Number.isFinite(words[i].start) && Number.isFinite(words[i].end) && words[i].end > words[i].start) { i++; continue; }
    const first = i;
    while (i < words.length && !(Number.isFinite(words[i].start) && Number.isFinite(words[i].end) && words[i].end > words[i].start)) i++;
    const from = Math.max(start, first ? words[first - 1].end : start);
    const to = Math.min(end, i < words.length ? words[i].start : end);
    const total = words.slice(first, i).reduce((sum, word) => sum + Math.max(1, word.text.length), 0);
    let at = Math.min(from, end);
    for (let j = first; j < i; j++) {
      const length = Math.max(0, to - from) * Math.max(1, words[j].text.length) / total;
      words[j].start = Math.min(at, Math.max(start, end - 0.02));
      words[j].end = Math.min(end, Math.max(words[j].start + 0.02, at + length));
      at += length;
    }
  }
  return words;
}

function timedWords(chunks, duration, offset = 0) {
  const words = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i], text = String(chunk.text || '').trim();
    if (!text || eventOnly(text)) continue;
    const tokens = parts(text);
    const [rawStart, rawEnd] = chunk.timestamp || [];
    const from = Number.isFinite(rawStart) && rawStart >= 0 && rawStart <= duration ? Math.min(rawStart, Math.max(0, duration - 0.02)) : null;
    let to = Number.isFinite(rawEnd) && rawEnd > from ? Math.min(duration, rawEnd) : null;
    if (from !== null && to === null) {
      const next = chunks.slice(i + 1).find(item => Number.isFinite(item.timestamp?.[0]) && item.timestamp[0] > from)?.timestamp[0];
      to = Math.min(duration, next ?? duration);
    }
    for (let j = 0; j < tokens.length; j++) {
      words.push({ text: tokens[j], start: from === null || to === null ? null : offset + from + (to - from) * j / tokens.length,
        end: from === null || to === null ? null : offset + from + (to - from) * (j + 1) / tokens.length });
    }
  }
  return fillTimings(words, offset, offset + duration);
}

function completeTranscript(text, words, duration, offset = 0, segments = []) {
  if (!text || eventOnly(text) || wordKey(text) === words.map(word => wordKey(word.text)).join('')) return words;
  const transcript = parts(text).map(text => ({ text }));
  const matches = align(transcript, words, (a, b) => wordKey(a.text) && wordKey(a.text) === wordKey(b.text) ? 1 : 0);
  for (const [i, j] of matches) Object.assign(transcript[i], { start: words[j].start, end: words[j].end });
  if (segments.length) {
    const anchors = align(transcript, segments, (a, b) => wordKey(a.text) && wordKey(a.text) === wordKey(b.text) ? 1 : 0);
    for (const [i, j] of anchors) if (!Number.isFinite(transcript[i].start)) Object.assign(transcript[i], { start: segments[j].start, end: segments[j].end });
  }
  return fillTimings(transcript, offset, offset + duration);
}

function mergeWindowWords(words, candidates, overlapStart) {
  if (!candidates.length) return words;
  if (!words.length) { words.push(...candidates); return words; }
  const first = words.findIndex(word => word.end >= overlapStart);
  if (first < 0) { words.push(...candidates); return words; }
  const tail = words.slice(first);
  const frontier = Math.max(...tail.map(word => word.end));
  const split = candidates.findIndex(word => word.start >= frontier);
  const overlapping = split < 0 ? candidates : candidates.slice(0, split);
  const after = split < 0 ? [] : candidates.slice(split);
  const anchors = align(tail, overlapping, (a, b) => {
    const distance = Math.abs((a.start + a.end - b.start - b.end) / 2);
    return wordKey(a.text) && wordKey(a.text) === wordKey(b.text) && distance <= 1.5 ? 2 - distance / 2 : 0;
  });
  const merged = [];
  let a = 0, b = 0;
  for (const [i, j] of [...anchors, [tail.length, overlapping.length]]) {
    const oldGap = tail.slice(a, i), newGap = overlapping.slice(b, j);
    merged.push(...(newGap.length > oldGap.length ? newGap : oldGap));
    if (i < tail.length) merged.push(tail[i]);
    a = i + 1; b = j + 1;
  }
  words.splice(first, words.length - first, ...merged, ...after);
  for (let i = first; i < words.length; i++) {
    if (i && words[i].start < words[i - 1].start) words[i].start = words[i - 1].start;
    words[i].end = Math.max(words[i].start + 0.02, words[i].end);
  }
  return words;
}

module.exports = { timedWords, completeTranscript, mergeWindowWords, wordKey };
