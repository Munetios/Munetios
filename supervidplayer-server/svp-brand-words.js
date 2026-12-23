'use strict';
// Brand names in automatic captions. Whisper doesn't know "Munetios" (said moo-neh-tee-ohs), so it writes what it
// hears: "monetreos", "Munetius", "money tios", "Moo neh tee ohs"... These are joined back into the right word.
// Runs when captions are generated and when automatic tracks are read, so older captions are fixed too.

// Letters only, lowercase, accents removed
const letters = text => String(text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

// moo/mu/mo/mew + n + (eh/a/i/ey...) + t (+r) + (ee/i/e/y...) + oh/o/ios/eus + s
// A vowel sound between "t" and the final "os" is required, so real words like "monitors", "monitos" or
// "mosquitos" never match.
const MUNETIOS = /^m(?:oo|ou|u|o|ew|iu|ue|eu)n{1,2}(?:eh|ae|ai|e|a|i|ay|uh|ee|ey|y|ea)?t{1,2}r?(?:ee|ea|ie|i|y|e|ey|eh|ii)(?:oh|o|ow|u|ou)h?(?:s|z|es|ss)$/;

const BRANDS = [{ name: 'Munetios', pattern: MUNETIOS }];
const MAX_PARTS = 4;

// "monetreos's" -> possessive kept; surrounding punctuation kept
function split(text) {
  const match = /^([^\p{L}\p{N}]*)(.*?)((?:['’]s)?)([^\p{L}\p{N}]*)$/u.exec(String(text || ''));
  return { lead: match[1], core: match[2], possessive: match[3], trail: match[4] };
}

function brandFor(parts) {
  const key = parts.map(part => letters(part)).join('');
  if (key.length < 6 || key.length > 16) return null;
  return BRANDS.find(brand => brand.pattern.test(key))?.name || null;
}

// Words with timings ({ text, start, end }), as Whisper returns them: merges up to 4 pieces into one word
function fixBrandWords(words) {
  if (!Array.isArray(words) || !words.length) return words;
  const out = [];
  for (let index = 0; index < words.length; index++) {
    let merged = null;
    for (let size = Math.min(MAX_PARTS, words.length - index); size >= 1 && !merged; size--) {
      const group = words.slice(index, index + size);
      // Pieces of one spoken word never contain sentence punctuation in the middle
      if (group.slice(0, -1).some(word => /[.!?,;:]$/.test(String(word.text).trim()))) continue;
      const first = split(group[0].text), last = split(group.at(-1).text);
      const cores = group.map((word, at) => at === 0 ? first.core : at === group.length - 1 ? last.core : split(word.text).core);
      const name = brandFor(cores);
      if (!name) continue;
      if (size === 1 && first.core === name) break; // already right
      merged = { ...group[0], text: first.lead + name + last.possessive + last.trail, end: group.at(-1).end ?? group[0].end };
      if ('space' in group.at(-1)) merged.space = group.at(-1).space;
      index += size - 1;
    }
    out.push(merged || words[index]);
  }
  return out;
}

// Plain caption text
function fixBrandText(text) {
  const value = String(text || '');
  if (!/m/i.test(value)) return value;
  const words = [...value.matchAll(/(\S+)(\s*)/g)].map(match => ({ text: match[1], space: match[2] }));
  const lead = /^\s*/.exec(value)[0];
  return lead + fixBrandWords(words).map(word => word.text + word.space).join('');
}

// Cues of an automatic track: text and per-word timings
function fixBrandCues(cues) {
  if (!Array.isArray(cues)) return cues;
  return cues.map(cue => {
    if (!cue || cue.event || typeof cue.text !== 'string') return cue;
    const text = fixBrandText(cue.text);
    const words = Array.isArray(cue.words) ? fixBrandWords(cue.words) : cue.words;
    return text === cue.text && words === cue.words ? cue : { ...cue, text, ...(words ? { words } : {}) };
  });
}

module.exports = { fixBrandWords, fixBrandText, fixBrandCues, brandFor };
