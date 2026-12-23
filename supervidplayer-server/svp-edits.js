'use strict';
// Studio's Editor: trim, cut out sections and blur parts of the picture after upload.
// Edits are kept in the original video's timeline (video.edits). The first edit keeps the untouched upload as
// original.mp4 (only the channel's managers can fetch it), so every later edit, and Revert to original, renders
// from it without losing quality. Manual captions, chapters and end screens are moved to the new timeline.
//   edits = { trimStart, trimEnd, cuts: [{ start, end }], blurs: [{ x, y, w, h, start, end }] }
//   blur x/y/w/h are percentages of the picture; every time is in seconds of the original video.

const MIN_LENGTH = 1;     // the edited video lasts at least a second
const MIN_PIECE = 0.05;   // pieces shorter than this are dropped
const round = value => Math.round(value * 100) / 100;
const invalid = code => Object.assign(new Error(code), { code, status: 422 });

// Checks and tidies edits from Studio. Throws invalid_edit / edit_too_short.
function normalize(raw, duration) {
  if (!(duration > 0)) throw invalid('invalid_edit');
  const edits = raw && typeof raw === 'object' ? raw : {};
  const time = (value, fallback) => {
    if (value === undefined || value === null || value === '') return fallback;
    const number = Number(value);
    if (!Number.isFinite(number)) throw invalid('invalid_edit');
    return round(Math.min(duration, Math.max(0, number)));
  };
  const list = value => (Array.isArray(value) ? value : []);
  const trimStart = time(edits.trimStart, 0), trimEnd = time(edits.trimEnd, duration);
  if (trimEnd - trimStart < MIN_LENGTH) throw invalid('edit_too_short');
  const cuts = list(edits.cuts).map(cut => {
    const start = time(cut?.start, NaN), end = time(cut?.end, NaN);
    if (!(end > start)) throw invalid('invalid_edit');
    return { start, end };
  }).sort((a, b) => a.start - b.start);
  const percent = (value, minimum) => {
    const number = Number(value);
    if (!Number.isFinite(number)) throw invalid('invalid_edit');
    return round(Math.min(100, Math.max(minimum, number)));
  };
  const blurs = list(edits.blurs).map(blur => {
    const w = percent(blur?.w, 2), h = percent(blur?.h, 2);
    const x = Math.min(percent(blur?.x, 0), round(100 - w)), y = Math.min(percent(blur?.y, 0), round(100 - h));
    const start = time(blur?.start, 0), end = time(blur?.end, duration);
    if (!(end > start)) throw invalid('invalid_edit');
    return { x, y, w, h, start, end };
  });
  const result = { trimStart, trimEnd, cuts, blurs };
  if (length(keepRanges(result, duration)) < MIN_LENGTH) throw invalid('edit_too_short');
  return result;
}

const unchanged = (edits, duration) => !edits || (edits.trimStart <= 0 && edits.trimEnd >= duration && !edits.cuts?.length && !edits.blurs?.length);

// The parts of the original that stay, in order: [[start, end], ...]
function keepRanges(edits, duration) {
  if (!edits) return [[0, duration]];
  let ranges = [[edits.trimStart ?? 0, edits.trimEnd ?? duration]];
  for (const cut of edits.cuts || []) {
    ranges = ranges.flatMap(([a, b]) => (cut.end <= a || cut.start >= b ? [[a, b]] : [[a, Math.min(b, cut.start)], [Math.max(a, cut.end), b]]));
    ranges = ranges.filter(([a, b]) => b - a > MIN_PIECE);
  }
  return ranges.filter(([a, b]) => b - a > MIN_PIECE);
}
const length = ranges => ranges.reduce((sum, [a, b]) => sum + b - a, 0);

// Original time → edited time (null when that moment was removed)
function forward(ranges, t) {
  let offset = 0;
  for (const [a, b] of ranges) {
    if (t < a) return null;
    if (t <= b) return offset + t - a;
    offset += b - a;
  }
  return null;
}
// Edited time → original time
function inverse(ranges, t) {
  let offset = 0;
  for (const [a, b] of ranges) {
    if (t <= offset + (b - a)) return a + Math.max(0, t - offset);
    offset += b - a;
  }
  return ranges.length ? ranges.at(-1)[1] : t;
}
// An original-timeline span → the edited span covering what's left of it (null when all of it was removed)
function mapSpan(ranges, start, end) {
  let offset = 0, from = null, to = null;
  for (const [a, b] of ranges) {
    const low = Math.max(a, start), high = Math.min(b, end);
    if (high > low) { if (from === null) from = offset + low - a; to = offset + high - a; }
    offset += b - a;
  }
  return from === null ? null : [from, to];
}

// Moves times from the timeline of the edits in effect (previous) to the new one, through the original timeline
function retimer(previousRanges, nextRanges) {
  return {
    span(start, end) { return mapSpan(nextRanges, inverse(previousRanges, start), inverse(previousRanges, end)); },
    // A moment that was cut moves to the next moment that stays (null when nothing stays after it)
    point(t) {
      const original = inverse(previousRanges, t);
      const mapped = forward(nextRanges, original);
      if (mapped !== null) return mapped;
      let offset = 0;
      for (const [a, b] of nextRanges) { if (original < a) return offset; offset += b - a; }
      return null;
    },
  };
}

function retimeCues(cues, timer) {
  const result = [];
  for (const cue of cues || []) {
    const span = timer.span(Number(cue.start), Number(cue.end));
    if (!span || span[1] - span[0] < MIN_PIECE) continue;
    const next = { ...cue, start: round(span[0]), end: round(span[1]) };
    if (Array.isArray(cue.words)) {
      next.words = cue.words.map(word => {
        const mapped = timer.span(Number(word.start), Number(word.end));
        return mapped ? { ...word, start: round(mapped[0]), end: round(mapped[1]) } : null;
      }).filter(Boolean);
    }
    result.push(next);
  }
  return result;
}

// A caption track through an edit. Cues that end up fully removed are kept on the original timeline (removed),
// so a later edit or Revert to original that brings their part back brings them back too.
function retimeTrack(cues, removed, previousRanges, nextRanges) {
  const toOriginal = (start, end) => [inverse(previousRanges, start), inverse(previousRanges, end)];
  const candidates = [
    ...(cues || []).map(cue => ({ cue, span: toOriginal(Number(cue.start), Number(cue.end)), words: Array.isArray(cue.words) ? cue.words.map(word => ({ word, span: toOriginal(Number(word.start), Number(word.end)) })) : null })),
    ...(removed || []).map(cue => ({ cue, span: [Number(cue.start), Number(cue.end)], words: Array.isArray(cue.words) ? cue.words.map(word => ({ word, span: [Number(word.start), Number(word.end)] })) : null })),
  ];
  const kept = [], gone = [];
  for (const { cue, span, words } of candidates) {
    const mapped = mapSpan(nextRanges, span[0], span[1]);
    if (!mapped || mapped[1] - mapped[0] < MIN_PIECE) {
      gone.push({ ...cue, start: round(span[0]), end: round(span[1]), ...(words ? { words: words.map(({ word, span: w }) => ({ ...word, start: round(w[0]), end: round(w[1]) })) } : {}) });
      continue;
    }
    const next = { ...cue, start: round(mapped[0]), end: round(mapped[1]) };
    if (words) next.words = words.map(({ word, span: w }) => { const m = mapSpan(nextRanges, w[0], w[1]); return m ? { ...word, start: round(m[0]), end: round(m[1]) } : null; }).filter(Boolean);
    kept.push(next);
  }
  kept.sort((a, b) => a.start - b.start || a.end - b.end);
  return { cues: kept, removed: gone };
}

// Chapters keep their order; the first starts at 0 and they stay at least a second apart
function retimeChapters(chapters, timer) {
  const moved = (chapters || []).map(chapter => ({ ...chapter, start: timer.point(Number(chapter.start)) }))
    .filter(chapter => chapter.start !== null).sort((a, b) => a.start - b.start);
  const result = [];
  for (const chapter of moved) {
    const start = result.length ? round(chapter.start) : 0;
    if (result.length && start - result.at(-1).start < 1) continue;
    result.push({ ...chapter, start });
  }
  return result;
}

// End screens are timed from the end of the video, so they keep their distance from it
function retimeEndScreens(items, oldDuration, newDuration) {
  return (items || []).map(item => {
    const start = Number(item.start), end = Number(item.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return item;
    const fromEnd = oldDuration - start, length = end - start;
    const next = round(Math.max(0, newDuration - fromEnd));
    return { ...item, start: next, end: round(Math.min(newDuration, next + length)) };
  });
}

// FFmpeg -filter_complex for the edits: blurs first (on the original timeline), then the kept parts joined.
// Every audio stream is trimmed and joined the same way, so videos with several audio tracks keep all of them.
function filterGraph(edits, { width, height, duration, hasAudio, audioStreams }) {
  const ranges = keepRanges(edits, duration);
  const audioCount = Number.isInteger(audioStreams) ? audioStreams : hasAudio ? 1 : 0;
  const even = value => Math.max(2, Math.floor(value / 2) * 2);
  const parts = [];
  let video = '[0:v:0]';
  (edits?.blurs || []).forEach((blur, index) => {
    const w = Math.min(even(width * blur.w / 100), even(width)), h = Math.min(even(height * blur.h / 100), even(height));
    const x = Math.min(even(width * blur.x / 100), even(width) - w), y = Math.min(even(height * blur.y / 100), even(height) - h);
    parts.push(`${video}split=2[base${index}][copy${index}]`);
    parts.push(`[copy${index}]crop=${w}:${h}:${Math.max(0, x)}:${Math.max(0, y)},boxblur=luma_radius='max(1,min(w,h)/5)':luma_power=3:chroma_radius='max(1,min(cw,ch)/5)':chroma_power=3[blur${index}]`);
    parts.push(`[base${index}][blur${index}]overlay=${Math.max(0, x)}:${Math.max(0, y)}:enable='between(t,${blur.start},${blur.end})'[blurred${index}]`);
    video = `[blurred${index}]`;
  });
  const count = ranges.length;
  const labels = prefix => ranges.map((_, index) => `[${prefix}${index}]`).join('');
  parts.push(`${video}split=${count}${labels('vs')}`);
  ranges.forEach(([a, b], index) => parts.push(`[vs${index}]trim=start=${a}:end=${b},setpts=PTS-STARTPTS[vt${index}]`));
  parts.push(`${labels('vt')}concat=n=${count}:v=1:a=0[outv]`);
  for (let track = 0; track < audioCount; track++) {
    parts.push(`[0:a:${track}]asplit=${count}${labels('as' + track + '_')}`);
    ranges.forEach(([a, b], index) => parts.push(`[as${track}_${index}]atrim=start=${a}:end=${b},asetpts=PTS-STARTPTS[at${track}_${index}]`));
    parts.push(`${labels('at' + track + '_')}concat=n=${count}:v=0:a=1[outa${track}]`);
  }
  const maps = ['-map', '[outv]'];
  for (let track = 0; track < audioCount; track++) maps.push('-map', `[outa${track}]`);
  return { graph: parts.join(';'), maps, duration: length(ranges) };
}

module.exports = { normalize, unchanged, keepRanges, length, forward, inverse, mapSpan, retimer, retimeCues, retimeTrack, retimeChapters, retimeEndScreens, filterGraph, MIN_LENGTH };
