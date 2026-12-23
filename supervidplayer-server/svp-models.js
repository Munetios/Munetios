'use strict';
// Local model loading. Inference always runs on SuperVidPlayer servers (CPU, ONNX via @huggingface/transformers);
// audio, video frames and text are never sent to a third-party service. Model weights are read from
// SVP_MODEL_DIR. With SVP_ALLOW_MODEL_DOWNLOAD=0 a missing model is reported as unavailable instead of fetched.
// Servers get the weights ahead of time with `npm run svp:models` (scripts/svp-models.cjs), so nobody waits for a
// download; the processing worker then loads the translation model into memory as it starts (warmAtStart below).
const path = require('node:path');
const fs = require('node:fs');

// Opus-MT directions kept on every server (svp-translate.js routes through English when there's no direct one)
const TRANSLATION_PAIRS = ['en-es', 'es-en', 'en-fr', 'fr-en', 'en-de', 'de-en', 'en-it', 'it-en', 'en-zh', 'zh-en', 'en-ar', 'ar-en',
  'en-hi', 'hi-en', 'ko-en', 'en-ROMANCE', 'ROMANCE-en'];
// No __dirname in a Cloudflare Worker bundle: the folder is only a default there (nothing is written to disk)
const here = typeof __dirname === 'string' ? __dirname : '/supervidplayer-server';
const modelDirectory = path.resolve(process.env.SVP_MODEL_DIR || path.join(here, 'data', 'models'));
const cache = new Map();

const models = {
  speech: () => process.env.SVP_WHISPER_MODEL || 'onnx-community/whisper-base_timestamped',
  captionSpeech: () => process.env.SVP_CAPTION_WHISPER_MODEL || process.env.SVP_WHISPER_MODEL || 'onnx-community/whisper-small_timestamped',
  // AudioSet classifier for sound events ([Music], [Applause], ...). Set SVP_AUDIO_EVENT_MODEL=off to disable.
  audioEvents: () => process.env.SVP_AUDIO_EVENT_MODEL || 'Xenova/ast-finetuned-audioset-10-10-0.4593',
  // Caption translation (Auto-translate in the player): M2M-100 418M, 100 languages, MIT license (commercial use
  // allowed). Loaded when the worker starts. NLLB-200 also works (svp-translate.js knows both) but its weights are
  // CC BY-NC 4.0, non-commercial only. Set SVP_TRANSLATION_MODEL=off to turn Auto-translate off.
  translation: () => process.env.SVP_TRANSLATION_MODEL || 'Xenova/m2m100_418M',
  // Opus-MT (Helsinki-NLP, Apache 2.0): one small model per direction (~110 MB each) for SuperVidPlayer's main
  // languages; better and faster than the general model, which still covers every other language.
  // Set SVP_TRANSLATION_PAIRS=off to use only the general model.
  translationPairs: () => process.env.SVP_TRANSLATION_PAIRS === 'off' ? 'off' : TRANSLATION_PAIRS.map(pair => 'Xenova/opus-mt-' + pair),
};

// A model name has one id, or several (translationPairs)
const idsOf = name => [models[name]()].flat().filter(id => id && id !== 'off');
function configured(name) {
  return idsOf(name).length > 0;
}
function stored(id) {
  return fs.existsSync(path.join(modelDirectory, ...id.split('/')));
}

async function load(name, task, options = {}) {
  const id = models[name]();
  if (!id || id === 'off') throw Object.assign(new Error('model_unavailable'), { code: 'model_unavailable' });
  return loadId(id, task, options);
}
async function loadId(id, task, options = {}) {
  if (!cache.has(id)) {
    cache.set(id, (async () => {
      const { env, pipeline } = await import('@huggingface/transformers');
      env.cacheDir = modelDirectory;
      env.allowRemoteModels = process.env.SVP_ALLOW_MODEL_DOWNLOAD !== '0';
      if (!env.allowRemoteModels && !stored(id)) throw Object.assign(new Error('model_unavailable'), { code: 'model_unavailable' });
      return pipeline(task, id, { dtype: 'q8', device: 'cpu', ...options });
    })().catch(error => { cache.delete(id); throw Object.assign(error, { code: error.code || 'model_unavailable' }); }));
  }
  return cache.get(id);
}

const speechModel = () => load('speech', 'automatic-speech-recognition');
const captionSpeechModel = () => load('captionSpeech', 'automatic-speech-recognition');
const audioEventModel = () => load('audioEvents', 'audio-classification');
const translationModel = () => load('translation', 'translation');
// One Opus-MT direction, e.g. 'en-es'; rejects when pairs are off or the direction isn't kept
function translationPairModel(pair) {
  if (!configured('translationPairs') || !TRANSLATION_PAIRS.includes(pair)) return Promise.reject(Object.assign(new Error('model_unavailable'), { code: 'model_unavailable' }));
  return loadId('Xenova/opus-mt-' + pair, 'translation');
}
const translationPairModels = () => Promise.all(TRANSLATION_PAIRS.map(translationPairModel));

// Loads models in the background so a job that needs them finds them warm. Loaded pipelines stay cached
// for the life of the process (shared by every job); a failed load is forgotten and retried on next use.
const loaders = { speech: speechModel, captionSpeech: captionSpeechModel, audioEvents: audioEventModel, translation: translationModel, translationPairs: translationPairModels };
function warm(names = Object.keys(loaders)) {
  for (const name of names) {
    if (loaders[name] && configured(name)) loaders[name]().catch(() => {});
  }
}

// Loads one model now and waits for it (the download script and startup use this). Returns where it's stored.
async function prepare(name) {
  if (!loaders[name]) throw new Error('unknown_model ' + name);
  if (!configured(name)) return { name, ids: [], state: 'off' };
  await loaders[name]();
  const ids = idsOf(name);
  return { name, ids, state: 'ready', paths: ids.map(id => path.join(modelDirectory, ...id.split('/'))) };
}
// Which configured models aren't on this server's disk yet
const missing = () => Object.keys(loaders).filter(name => configured(name) && idsOf(name).some(id => !stored(id))).map(name => ({ name, id: idsOf(name).filter(id => !stored(id)).join(', ') }));

// When a processing worker starts: load Auto-translate's model into memory so the first translation doesn't wait.
// SVP_WARM_MODELS lists which models (default "translation", about 1.4 GB of memory; "off" for none). Opus-MT pairs are on
// disk too (npm run svp:models) and each loads in about a second the first time it's needed (about 270 MB each, about
// 5 GB for all 17); servers with the memory can add them: SVP_WARM_MODELS=translation,translationPairs.
// Skipped under node --test.
function warmAtStart() {
  if (process.env.NODE_TEST_CONTEXT) return [];
  const setting = process.env.SVP_WARM_MODELS ?? 'translation';
  const names = setting === 'off' ? [] : setting.split(',').map(name => name.trim()).filter(name => loaders[name]);
  for (const { name, id } of missing().filter(item => names.includes(item.name))) console.warn('SuperVidPlayer model ' + id + ' (' + name + ") isn't on this server yet; run npm run svp:models so nobody waits for it");
  warm(names);
  return names;
}

module.exports = { speechModel, captionSpeechModel, audioEventModel, translationModel, translationPairModel, TRANSLATION_PAIRS, configured, modelDirectory, warm, prepare, missing, warmAtStart, models: Object.keys(loaders) };
