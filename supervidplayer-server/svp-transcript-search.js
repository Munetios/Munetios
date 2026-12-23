'use strict';

const { readTrack } = require('./svp-media');
const { isTag } = require('../supervidplayer/svp-captions');

const clean = value => String(value || '').replace(/<[^>]*>|\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
const normalize = value => clean(value).normalize('NFKC').toLowerCase();

function publicTranscriptVideo(item) {
  const now = Date.now();
  return (item.visibility === 'public' || item.visibility === 'scheduled' &&
    (!item.scheduledVisibility || item.scheduledVisibility === 'public') && Date.parse(item.publishAt) <= now) &&
    item.published !== false && (!item.status || item.status === 'ready' || item.status === 'live') &&
    !item.familyOnly && !item.familyId && !item.ageRestricted && item.rating !== 'mature' && !(item.visibility === 'scheduled' && Date.parse(item.publishAt) > now) &&
    !(Date.parse(item.expiresAt) <= now);
}

function matchingMoment(cues, needle) {
  const rows = cues.filter(cue => Number.isFinite(cue.start) && cue.start >= 0 && !cue.event && !isTag(cue.text) && clean(cue.text))
    .sort((a, b) => a.start - b.start);
  for (let index = 0; index < rows.length; index++) {
    const cue = rows[index];
    let quote = clean(cue.text);
    let match = normalize(quote).indexOf(needle);
    // A phrase can start near a cue boundary and finish in the next line.
    for (let next = index + 1; match < 0 && next < rows.length && rows[next].start <= rows[next - 1].end + 2; next++) {
      const start = normalize(quote).length;
      quote += ' ' + clean(rows[next].text);
      match = normalize(quote).indexOf(needle);
      if (match >= start || start >= normalize(cue.text).length + needle.length) break;
    }
    if (match < 0 || match >= normalize(cue.text).length) continue;
    let start = cue.start;
    let offset = 0;
    for (const word of cue.words || []) {
      const token = normalize(word.text);
      const position = normalize(cue.text).indexOf(token, offset);
      if (!token || position < 0 || position > match) break;
      if (Number.isFinite(word.start) && word.start >= cue.start) start = word.start;
      offset = position + token.length;
    }
    return { start, quote };
  }
  return null;
}

async function matchTranscript(store, video, query) {
  const needle = normalize(query);
  if (!needle) return null;
  for (const metadata of video.captions || []) {
    if (metadata.status === 'draft') continue;
    const track = await readTrack(store, video, metadata.language, metadata.kind);
    if (!track || track.status === 'draft' || !Array.isArray(track.cues)) continue;
    const match = matchingMoment(track.cues, needle);
    if (match) return { ...match, language: track.language || metadata.language };
  }
  return null;
}

module.exports = { matchingMoment, matchTranscript, publicTranscriptVideo };
