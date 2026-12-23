'use strict';

// Ask (signed in, from the search bar): answers a question with the moments in SuperVidPlayer videos where it is
// spoken about. No AI model: the question becomes key terms (question and filler words dropped, simple word endings
// folded), and each caption track is scanned for the short stretch of speech (up to 3 neighboring cues) that covers
// the most of them. The route in supervidplayer.js applies the same visibility and Safe Video rules as
// "Search inside videos".

const { readTrack } = require('./svp-media');
const { isTag } = require('../supervidplayer/svp-captions');

const clean = value => String(value || '').replace(/<[^>]*>|\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
const normalize = value => clean(value).normalize('NFKC').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

// Question and filler words in the Latin-script locales SuperVidPlayer ships (en, es, fr, de, it, pt, co)
const STOP = new Set(`
a an the and or but if of to in on at by for with from into about as is are was were be been being am do does did done
have has had can could should would will shall may might must it its this that these those there here what which who whom
whose why how when where i me my we our you your he she they them their his her him us so not no yes than then too very
just also any some all more most such own same other only out up down over under again once off both each few
tell show explain please know want need get make mean means way ways thing things something someone video videos
supervidplayer svp
que qui quoi quand comment pourquoi ou est sont etre avoir fait faire le la les un une des du de et en dans sur pour par
avec sans ce cette ces mon ma mes ton ta tes son sa ses nous vous ils elles il elle on je tu au aux ne pas plus
el los las unos unas del al y o es son ser estar esta este estos estas como cual cuales quien quienes cuando donde por
para con sin su sus mi mis tu tus se lo le les muy mas pero porque hay hacer hace puedo puede
der die das ein eine einer eines einem einen und oder ist sind war wie was wer wann wo warum mit von zu im ins auf fur
uber unter nicht kein keine ich du er sie es wir ihr mein dein sein auch noch nur so
il lo gli uno una di da con su per tra fra che chi cosa come quando dove perche sono essere ho hai ha non piu
o os um uma uns umas do da dos das no na nos nas e sao ser estar como qual quais quem onde porque com sem seu sua
`.trim().split(/\s+/));

const SPACELESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

// Simple folding so "premieres", "premiered" and "premiering" all reach "premier"
function stem(word) {
  if (word.length <= 4) return word;
  for (const ending of ['ing', 'edly', 'ed', 'es', 's', 'ly']) {
    if (word.endsWith(ending) && word.length - ending.length >= 4) return word.slice(0, -ending.length);
  }
  return word;
}

function terms(question) {
  const words = normalize(question).match(/[\p{L}\p{N}]+/gu) || [];
  const found = new Set();
  for (const word of words) {
    if (SPACELESS.test(word)) {
      // Chinese, Japanese and Thai are written without spaces: two-character pieces stand in for words
      if (word.length <= 2) found.add(word);
      else for (let index = 0; index < word.length - 1; index++) found.add(word.slice(index, index + 2));
      continue;
    }
    if (STOP.has(word) || word.length < 2 && !/\p{N}/u.test(word)) continue;
    found.add(stem(word));
  }
  return [...found];
}

// How many terms a stretch of speech needs: about half of the question (at least one); covering more ranks higher
const needed = count => Math.max(1, Math.ceil(count * 0.45));

function matches(textValue, list) {
  const value = normalize(textValue);
  const words = value.match(/[\p{L}\p{N}]+/gu) || [];
  const hits = new Map();
  for (const term of list) {
    let count = 0;
    if (SPACELESS.test(term)) {
      for (let at = value.indexOf(term); at >= 0; at = value.indexOf(term, at + term.length)) count++;
    } else {
      for (const word of words) if (word.startsWith(term) && word.length - term.length <= 4) count++;
    }
    if (count) hits.set(term, Math.min(count, 3));
  }
  return hits;
}

// A quote of about 240 characters around the first matching word
function excerpt(textValue, list) {
  const value = clean(textValue);
  if (value.length <= 240) return value;
  const lower = normalize(value);
  let first = -1;
  for (const term of list) {
    const at = lower.search(new RegExp('(^|[^\\p{L}\\p{N}])' + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'u'));
    if (at >= 0 && (first < 0 || at < first)) first = at;
  }
  const start = Math.max(0, Math.min(first - 60, value.length - 240));
  let piece = value.slice(start, start + 240);
  if (start > 0) piece = '…' + piece.replace(/^\S*\s/, '');
  if (start + 240 < value.length) piece = piece.replace(/\s\S*$/, '') + '…';
  return piece;
}

// The best stretch of speech in one caption track, or null
function bestMoment(cues, list) {
  if (!list.length) return null;
  const rows = (Array.isArray(cues) ? cues : []).filter(cue => Number.isFinite(cue.start) && cue.start >= 0 && !cue.event && !isTag(cue.text) && clean(cue.text))
    .sort((a, b) => a.start - b.start);
  let best = null;
  for (let index = 0; index < rows.length; index++) {
    let quote = '';
    for (let next = index; next < rows.length && next < index + 3; next++) {
      if (next > index && rows[next].start > (rows[next - 1].end ?? rows[next - 1].start) + 2) break;
      quote = quote ? quote + ' ' + clean(rows[next].text) : clean(rows[next].text);
      const hits = matches(quote, list);
      if (hits.size < needed(list.length)) continue;
      // More of the question wins, then more mentions, then the tighter stretch
      const score = hits.size * 10 + [...hits.values()].reduce((sum, count) => sum + count, 0) - (next - index);
      if (!best || score > best.score) {
        // Start at the first cue of the stretch that mentions a term
        let start = rows[index].start;
        for (let at = index; at <= next; at++) if (matches(rows[at].text, list).size) { start = rows[at].start; break; }
        best = { start: Math.floor(start), quote: excerpt(quote, list), score, matched: [...hits.keys()] };
      }
    }
  }
  return best;
}

// The best moment across a video's published caption tracks; the title adds weight but never makes a moment alone
async function askVideo(store, video, list) {
  let best = null;
  for (const metadata of video.captions || []) {
    if (metadata.status === 'draft') continue;
    const track = await readTrack(store, video, metadata.language, metadata.kind);
    if (!track || track.status === 'draft' || !Array.isArray(track.cues)) continue;
    const moment = bestMoment(track.cues, list);
    if (moment && (!best || moment.score > best.score)) best = { ...moment, language: track.language || metadata.language };
  }
  if (best) best.score += matches(video.title, list).size * 3;
  return best;
}

module.exports = { terms, bestMoment, askVideo, excerpt };
