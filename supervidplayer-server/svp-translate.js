'use strict';
// Auto-translated captions. A viewer picks a language in the player (Captions › Auto-translate); the published
// source track is translated once on the processing worker with local models that allow commercial use (Opus-MT,
// Apache 2.0, for the main languages and M2M-100, MIT, for every other one; through @huggingface/transformers on CPU,
// see svp-models.js; captions never go to a third-party service) and kept as a
// 'caption-translation' record. The record is keyed by a hash of the source cues, so every viewer of that version
// shares one translation and an edited track is translated again.
//
// Timings come from the source. Dialogue is translated a sentence at a time (better than cue by cue) and the
// translated words are spread back over the sentence's cues by length. Sound tags ([Music] [Applause]) are
// translated tag by tag, so a cue with any number of tags keeps them all.
const { createHash } = require('node:crypto');
const models = require('./svp-models');
const { enqueue } = require('./svp-jobs');
const { readTrack } = require('./svp-media');
const { captionsHaveProfanity } = require('./svp-caption-safety');
const { isTag } = require('../supervidplayer/svp-captions');
const { knownTag } = require('./svp-sound-tags');

const OpenCC = require('opencc-js');

// Viewer language code -> NLLB-200 (FLORES-200) code, used only when SVP_TRANSLATION_MODEL is an NLLB model
const flores = {
  af: 'afr_Latn', am: 'amh_Ethi', ar: 'arb_Arab', az: 'azj_Latn', be: 'bel_Cyrl', bg: 'bul_Cyrl', bn: 'ben_Beng',
  bs: 'bos_Latn', ca: 'cat_Latn', cs: 'ces_Latn', cy: 'cym_Latn', da: 'dan_Latn', de: 'deu_Latn', el: 'ell_Grek',
  en: 'eng_Latn', eo: 'epo_Latn', es: 'spa_Latn', et: 'est_Latn', eu: 'eus_Latn', fa: 'pes_Arab', fi: 'fin_Latn',
  fil: 'tgl_Latn', fr: 'fra_Latn', ga: 'gle_Latn', gl: 'glg_Latn', gu: 'guj_Gujr', ha: 'hau_Latn', he: 'heb_Hebr',
  hi: 'hin_Deva', hr: 'hrv_Latn', ht: 'hat_Latn', hu: 'hun_Latn', hy: 'hye_Armn', id: 'ind_Latn', ig: 'ibo_Latn',
  is: 'isl_Latn', it: 'ita_Latn', ja: 'jpn_Jpan', jv: 'jav_Latn', ka: 'kat_Geor', kk: 'kaz_Cyrl', km: 'khm_Khmr',
  kn: 'kan_Knda', ko: 'kor_Hang', lb: 'ltz_Latn', lo: 'lao_Laoo', lt: 'lit_Latn', lv: 'lvs_Latn', mk: 'mkd_Cyrl',
  ml: 'mal_Mlym', mn: 'khk_Cyrl', mr: 'mar_Deva', ms: 'zsm_Latn', mt: 'mlt_Latn', my: 'mya_Mymr', ne: 'npi_Deva',
  nl: 'nld_Latn', no: 'nob_Latn', pa: 'pan_Guru', pl: 'pol_Latn', ps: 'pbt_Arab', pt: 'por_Latn', ro: 'ron_Latn',
  ru: 'rus_Cyrl', si: 'sin_Sinh', sk: 'slk_Latn', sl: 'slv_Latn', so: 'som_Latn', sq: 'als_Latn', sr: 'srp_Cyrl',
  su: 'sun_Latn', sv: 'swe_Latn', sw: 'swh_Latn', ta: 'tam_Taml', te: 'tel_Telu', th: 'tha_Thai', tl: 'tgl_Latn',
  tr: 'tur_Latn', uk: 'ukr_Cyrl', ur: 'urd_Arab', uz: 'uzn_Latn', vi: 'vie_Latn', xh: 'xho_Latn', yo: 'yor_Latn',
  'zh-Hans': 'zho_Hans', 'zh-Hant': 'zho_Hant', zu: 'zul_Latn', 'pt-PT': 'por_Latn',
};
// Viewer language code -> M2M-100 code (the default model). It has one Chinese, written in Simplified characters:
// Traditional Chinese is translated to it and converted with OpenCC (Taiwan wording). Corsican, Basque, Esperanto,
// Maltese and Telugu aren't in the model.
const m2m100 = {
  af: 'af', am: 'am', ar: 'ar', az: 'az', be: 'be', bg: 'bg', bn: 'bn', bs: 'bs', ca: 'ca', cs: 'cs', cy: 'cy', da: 'da',
  de: 'de', el: 'el', en: 'en', es: 'es', et: 'et', fa: 'fa', fi: 'fi', fil: 'tl', fr: 'fr', ga: 'ga', gl: 'gl', gu: 'gu',
  ha: 'ha', he: 'he', hi: 'hi', hr: 'hr', ht: 'ht', hu: 'hu', hy: 'hy', id: 'id', ig: 'ig', is: 'is', it: 'it', ja: 'ja',
  jv: 'jv', ka: 'ka', kk: 'kk', km: 'km', kn: 'kn', ko: 'ko', lb: 'lb', lo: 'lo', lt: 'lt', lv: 'lv', mk: 'mk', ml: 'ml',
  mn: 'mn', mr: 'mr', ms: 'ms', my: 'my', ne: 'ne', nl: 'nl', no: 'no', pa: 'pa', pl: 'pl', ps: 'ps', pt: 'pt', ro: 'ro',
  ru: 'ru', si: 'si', sk: 'sk', sl: 'sl', so: 'so', sq: 'sq', sr: 'sr', su: 'su', sv: 'sv', sw: 'sw', ta: 'ta', th: 'th',
  tl: 'tl', tr: 'tr', uk: 'uk', ur: 'ur', uz: 'uz', vi: 'vi', xh: 'xh', yo: 'yo', 'zh-Hans': 'zh', 'zh-Hant': 'zh', zu: 'zu',
  'pt-PT': 'pt',
};
// Opus-MT directions (svp-models.js TRANSLATION_PAIRS). Out of English: [model, target tag]; the Romance model picks
// Brazilian or European Portuguese by tag. Into English: model. Other pairs go through English when both halves exist.
const FROM_ENGLISH = { es: ['en-es'], fr: ['en-fr'], de: ['en-de'], it: ['en-it'], 'zh-Hans': ['en-zh'], 'zh-Hant': ['en-zh'], ar: ['en-ar'], hi: ['en-hi'],
  pt: ['en-ROMANCE', '>>pt_br<< '], 'pt-PT': ['en-ROMANCE', '>>pt<< '] };
const INTO_ENGLISH = { es: 'es-en', fr: 'fr-en', de: 'de-en', it: 'it-en', 'zh-Hans': 'zh-en', 'zh-Hant': 'zh-en', ar: 'ar-en', hi: 'hi-en', ko: 'ko-en',
  pt: 'ROMANCE-en', 'pt-PT': 'ROMANCE-en' };
const chinese = code => code === 'zh-Hans' || code === 'zh-Hant';
// Which model family is configured: its language codes, and a short tag that keeps each model's translations apart
const family = () => /nllb/i.test(String(process.env.SVP_TRANSLATION_MODEL || '')) ? 'nllb' : 'm2m100';
const codes = () => family() === 'nllb' ? flores : m2m100;
// The models in use, part of each translation's id (svp-models.js translationPairs)
const engine = () => family() + (models.configured('translationPairs') ? '-opus' : '');
let toTraditional = null, toSimplified = null;
// Taiwan Traditional characters and wording (the models write Simplified Chinese), and back
const traditional = text => (toTraditional ||= OpenCC.Converter({ from: 'cn', to: 'twp' }))(text);
const simplified = text => (toSimplified ||= OpenCC.Converter({ from: 'twp', to: 'cn' }))(text);
// Brazilian and European Portuguese captions are close enough to read as they are; translating between them through
// another language would only lose meaning
const sameLanguage = (a, b) => a === b || (a.split('-')[0] === 'pt' && b.split('-')[0] === 'pt');

// How a text goes from one language to another: OpenCC between the two Chinese scripts, Opus-MT models (through
// English if needed), or null for the general model
function route(from, to) {
  if (chinese(from) && chinese(to)) return { convert: true };
  if (!models.configured('translationPairs')) return null;
  const legs = [];
  if (from !== 'en') { if (!INTO_ENGLISH[from]) return null; legs.push({ pair: INTO_ENGLISH[from], tag: '' }); }
  if (to !== 'en') { if (!FROM_ENGLISH[to]) return null; legs.push({ pair: FROM_ENGLISH[to][0], tag: FROM_ENGLISH[to][1] || '' }); }
  return { legs };
}
// "maintenant.Prenez" -> "maintenant. Prenez": the model sometimes drops the space between sentences
const spaced = (text, to) => spaceless.has(to) ? text : text.replace(/(\p{Ll}[.!?…])(?=\p{Lu})/gu, '$1 ');

// Scripts written without spaces between words: translated text is spread over cues by character
const spaceless = new Set(['ja', 'zh-Hans', 'zh-Hant', 'th', 'lo', 'km', 'my']);

// 'zh-TW' -> 'zh-Hant', 'pt-BR' -> 'pt', 'nb' -> 'no'; null when the model doesn't know the language
function normalize(code) {
  const value = String(code || '').trim();
  if (!value) return null;
  const [base, ...rest] = value.split(/[-_]/);
  const lower = base.toLowerCase();
  if (lower === 'zh') {
    const region = rest.join('-').toLowerCase();
    return /hant|tw|hk|mo/.test(region) ? 'zh-Hant' : 'zh-Hans';
  }
  if (lower === 'pt') return /^pt$/i.test(rest[0] || '') ? 'pt-PT' : 'pt';
  const aliases = { nb: 'no', nn: 'no', iw: 'he', in: 'id', tl: 'tl' };
  const result = aliases[lower] || lower;
  return codes()[result] ? result : null;
}
const languages = () => Object.keys(codes()).filter(code => code !== 'tl'); // tl and fil are the same model language

const hashCues = cues => createHash('sha256').update(JSON.stringify((cues || []).map(cue => [cue.start, cue.end, cue.text, Boolean(cue.event)]))).digest('hex').slice(0, 16);
// The model family is part of the id, so changing models translates again instead of reusing the old model's text
const recordId = (videoId, language, kind, to, hash) => [videoId, language, kind, to, hash, engine()].join(':');

// Sentences: consecutive dialogue cues until one ends a sentence, the speaker changes or there's a pause.
// The size bound keeps each input inside the model's context; it isn't a limit on the captions.
function sentences(cues) {
  const groups = [];
  let current = null;
  cues.forEach((cue, index) => {
    if (cue.event || isTag(cue.text)) { current = null; return; }
    const previous = current && cues[current.at(-1)];
    const length = current ? current.reduce((sum, at) => sum + cues[at].text.length, 0) : 0;
    const joins = previous && !/[.!?…。！？؟।]["'”’)\]]*\s*$/.test(previous.text.trim()) && cue.start - previous.end <= 2 &&
      (cue.speaker || '') === (previous.speaker || '') && length + cue.text.length <= 400;
    if (joins) current.push(index); else groups.push(current = [index]);
  });
  return groups;
}

function tokens(text, to) {
  if (!spaceless.has(to)) return text.split(/\s+/).filter(Boolean);
  if (typeof Intl.Segmenter === 'function') return [...new Intl.Segmenter(to, { granularity: 'grapheme' }).segment(text)].map(part => part.segment).filter(part => part.trim());
  return [...text].filter(part => part.trim());
}

// Spreads a translated sentence over its cues in proportion to each source cue's length
function spread(translation, group, cues, to) {
  const parts = tokens(translation, to);
  const joiner = spaceless.has(to) ? '' : ' ';
  const weights = group.map(at => Math.max(1, cues[at].text.replace(/\s+/g, ' ').trim().length));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const out = [];
  let used = 0, cumulative = 0;
  group.forEach((at, index) => {
    cumulative += weights[index];
    const end = index === group.length - 1 ? parts.length : Math.round(parts.length * cumulative / total);
    out.push({ at, text: parts.slice(used, Math.max(used, end)).join(joiner) });
    used = Math.max(used, end);
  });
  return out;
}

const copyLayout = (cue, result) => {
  if (cue.speaker) result.speaker = cue.speaker;
  for (const field of ['align', 'x', 'y', 'position']) if (cue[field] !== undefined) result[field] = cue[field];
  return result;
};

// The model, one sentence at a time: batched inputs of different lengths get padded, and the model in transformers.js
// then keeps generating past the translation. The output is capped near the input's length for the same reason.
// Progress is reported (and a cancelled job stops) between sentences.
// remote: (text, from, to) => translation, with M2M-100 codes: the model runs elsewhere (Workers AI on Cloudflare,
// svp-edge-jobs.js). OpenCC still converts between the two Chinese scripts here.
async function translateTexts(texts, from, to, { onProgress, isCancelled, remote } = {}) {
  const direct = route(from, to);
  const path = remote ? (direct?.convert ? direct : null) : direct;
  const general = path || remote ? null : await models.translationModel();
  const limit = text => Math.min(512, Math.ceil(text.length / 2) + 24);
  const read = output => String((Array.isArray(output) ? output[0] : output)?.translation_text ?? '').trim();
  const results = [];
  let reported = 0;
  for (let index = 0; index < texts.length; index++) {
    if (isCancelled?.()) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
    const text = texts[index];
    let result;
    if (path?.convert) result = to === 'zh-Hant' ? traditional(text) : simplified(text);
    else if (path) {
      result = text;
      for (const leg of path.legs) result = read(await (await models.translationPairModel(leg.pair))(leg.tag + result, { max_new_tokens: limit(result) })) || result;
    } else if (remote) {
      result = String(await remote(text, m2m100[from], m2m100[to]) || '').trim();
    } else {
      const table = codes();
      result = read(await general(text, { src_lang: table[from], tgt_lang: table[to], max_new_tokens: limit(text) }));
    }
    result = spaced(result, to);
    // The models write Simplified Chinese (NLLB has its own Traditional)
    if (to === 'zh-Hant' && !path?.convert && (path || remote || family() === 'm2m100')) result = traditional(result);
    results.push(result || text);
    // Every 2% at most, so a long track doesn't write its progress for every sentence
    const fraction = (index + 1) / texts.length;
    if (fraction - reported >= 0.02 || fraction === 1) { reported = fraction; await onProgress?.(fraction); }
  }
  return results;
}

async function translateCues(cues, from, to, options = {}) {
  const translate = options.translateTexts || translateTexts;
  const groups = sentences(cues);
  // Tags: SuperVidPlayer's own have fixed wording (svp-sound-tags.js); others go to the model in lower case, which
  // it reads as a word rather than the start of a sentence
  const allLabels = [...new Set(cues.filter(cue => cue.event || isTag(cue.text)).flatMap(cue => [...cue.text.matchAll(/\[([^[\]]+)\]/g)].map(match => match[1].trim())))];
  const tagNames = new Map();
  for (const label of allLabels) {
    const fixed = knownTag(label, to);
    if (fixed) tagNames.set(label, fixed);
    else if (to === 'en' && knownTag(label, 'es')) tagNames.set(label, label);
  }
  const labels = allLabels.filter(label => !tagNames.has(label));
  const sources = [...groups.map(group => group.map(at => cues[at].text.replace(/\s+/g, ' ').trim()).join(' ')), ...labels.map(label => label.toLowerCase())];
  const translated = sources.length ? await translate(sources, from, to, options) : [];
  const capital = value => spaceless.has(to) ? value : value.charAt(0).toLocaleUpperCase(to) + value.slice(1);
  labels.forEach((label, index) => tagNames.set(label, capital(String(translated[groups.length + index] || label).replace(/[.!?。！？]+$/, '').trim()) || label));
  const result = new Array(cues.length).fill(null);
  groups.forEach((group, index) => {
    for (const { at, text } of spread(translated[index] || '', group, cues, to)) result[at] = text;
  });
  const out = [];
  cues.forEach((cue, index) => {
    if (cue.event || isTag(cue.text)) {
      const text = cue.text.replace(/\[([^[\]]+)\]/g, (whole, label) => '[' + (tagNames.get(label.trim()) || label).replace(/[[\]]/g, '').trim() + ']');
      out.push(copyLayout(cue, { start: cue.start, end: cue.end, text, ...(cue.event ? { event: true } : {}) }));
      return;
    }
    // A cue left without words gives its time to the cue before it
    if (!result[index]) { if (out.length && !out.at(-1).event && !isTag(out.at(-1).text)) out.at(-1).end = Math.max(out.at(-1).end, cue.end); return; }
    out.push(copyLayout(cue, { start: cue.start, end: cue.end, text: result[index] }));
  });
  return out;
}

function translationTrack(record) {
  return { language: record.to, kind: 'translated', translated: true, from: record.from, sourceKind: record.sourceKind, origin: 'translated',
    renderMode: record.renderMode || 'instant', autoLabel: false, status: 'published', version: 1, cues: record.cues || [], profanity: Boolean(record.profanity) };
}

// Background job (svp-processing.js handlers)
function createTranslationHandlers(store, { remote } = {}) {
  async function translate(job, { isCancelled }) {
    const { id, language, kind, to } = job.payload;
    const video = await store.get('video', job.videoId);
    const track = video && await readTrack(store, video, language, kind);
    const record = await store.get('caption-translation', id);
    if (!record) return;
    if (!track || track.status === 'draft' || hashCues(track.cues) !== record.hash) { await store.remove('caption-translation', id); return; }
    const from = normalize(language);
    await store.change('caption-translation', id, current => { current.state = 'processing'; current.progress = 0; });
    const cues = await translateCues(track.cues || [], from, to, {
      isCancelled, remote,
      onProgress: fraction => store.change('caption-translation', id, current => { current.state = 'processing'; current.progress = fraction; }),
    });
    await store.change('caption-translation', id, current => {
      Object.assign(current, { state: 'ready', progress: 1, cues, profanity: captionsHaveProfanity(cues), translatedAt: new Date().toISOString() });
    });
  }
  return {
    translate,
    'translate:failed': job => store.change('caption-translation', job.payload.id, current => { current.state = 'failed'; current.failedAt = new Date().toISOString(); }).catch(() => {}),
  };
}

// Removes a video's translations (after an edit moves its captions to a new timeline)
async function removeTranslations(store, videoId) {
  for (;;) {
    const page = await store.list('caption-translation', { parent: String(videoId), limit: 1000 }).catch(() => []);
    if (!page.length) return;
    for (const record of page) await store.remove('caption-translation', record.id);
  }
}

function installTranslations(router, { store, route, access, failure, text }) {
  async function source(req, values) {
    const video = await access('video', text(values.video, 160), req);
    const language = text(values.language, 35), kind = values.kind === 'auto' ? 'auto' : 'manual';
    const to = normalize(values.to);
    if (!to) throw failure('unsupported_language', 422);
    const from = normalize(language);
    if (!from) throw failure('unsupported_language', 422);
    if (sameLanguage(from, to)) throw failure('same_language', 422);
    if (!(video.captions || []).some(track => track.language === language && track.kind === kind)) throw failure('not_found', 404);
    const track = await readTrack(store, video, language, kind);
    if (!track || track.status === 'draft' || !(track.cues || []).length) throw failure('not_found', 404);
    const hash = hashCues(track.cues);
    return { video, track, language, kind, to, from, hash, id: recordId(video.id, language, kind, to, hash) };
  }
  const reply = record => record.state === 'ready' ? { state: 'ready', track: translationTrack(record) } : { state: record.state, progress: Number(record.progress) || 0 };

  router.get('/captions/translate/languages', route(async (req, res) => {
    res.set('Cache-Control', 'public, max-age=3600').json({ available: models.configured('translation'), languages: languages() });
  }));
  // Poll: the translation, or how far along it is
  router.get('/captions/translate', route(async (req, res) => {
    const { id } = await source(req, req.query);
    const record = await store.get('caption-translation', id);
    res.set('Cache-Control', 'private, no-store').json(record ? reply(record) : { state: 'none' });
  }));
  // Start (or, after a failure, try again)
  router.post('/captions/translate', route(async (req, res) => {
    const { video, track, language, kind, to, from, hash, id } = await source(req, req.body || {});
    const existing = await store.get('caption-translation', id);
    if (existing && existing.state !== 'failed') return res.json(reply(existing));
    if (!models.configured('translation')) throw failure('translation_unavailable', 503);
    const record = { id, videoId: video.id, from: language, sourceKind: kind, to, hash, renderMode: track.renderMode || (kind === 'auto' ? 'progressive' : 'instant'), state: 'queued', progress: 0, requestedAt: new Date().toISOString() };
    await store.transaction(async connection => {
      await store.put('caption-translation', record, { owner: video.ownerAccountId, parent: String(video.id) }, connection);
      await enqueue(store, 'translate', video.id, { id, language, kind, to, from }, { key: [to, language, kind].join(':'), connection });
    });
    res.status(202).json(reply(record));
  }));
}

module.exports = { installTranslations, createTranslationHandlers, removeTranslations, translateCues, translateTexts, sentences, normalize, languages, hashCues, flores, m2m100, family, engine, route, recordId };
