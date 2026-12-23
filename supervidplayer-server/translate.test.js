'use strict';
// Auto-translate routing: Opus-MT pairs (through English when needed), M2M-100 for other languages, OpenCC between
// the Chinese scripts, and Brazilian/European Portuguese kept apart. The models are stand-ins that record their calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const models = require('./svp-models');
const translate = require('./svp-translate');

function stubModels() {
  const calls = [];
  const original = { pair: models.translationPairModel, general: models.translationModel };
  models.translationPairModel = async pair => async (text, options) => { calls.push({ model: pair, text, options }); return [{ translation_text: '<' + pair + '>' + text.replace(/^>>\w+<< /, '') }]; };
  models.translationModel = async () => async (text, options) => { calls.push({ model: 'general', text, options }); return [{ translation_text: options.tgt_lang === 'zh' ? '谢谢你看这段视频' : '[' + options.src_lang + '>' + options.tgt_lang + ']' + text }]; };
  return { calls, restore() { models.translationPairModel = original.pair; models.translationModel = original.general; } };
}

test('languages: Taiwan Chinese, European Portuguese, unsupported Corsican', () => {
  assert.equal(translate.normalize('zh-TW'), 'zh-Hant');
  assert.equal(translate.normalize('zh-CN'), 'zh-Hans');
  assert.equal(translate.normalize('pt-BR'), 'pt');
  assert.equal(translate.normalize('pt-PT'), 'pt-PT');
  assert.equal(translate.normalize('es-419'), 'es');
  assert.equal(translate.normalize('co'), null);
  assert.ok(translate.languages().includes('pt-PT'));
  assert.ok(translate.languages().includes('ko'));
});

test('routes: direct pairs, through English, the general model, and OpenCC', () => {
  assert.deepEqual(translate.route('en', 'es').legs.map(leg => leg.pair), ['en-es']);
  assert.deepEqual(translate.route('ko', 'en').legs.map(leg => leg.pair), ['ko-en']);
  assert.deepEqual(translate.route('fr', 'de').legs.map(leg => leg.pair), ['fr-en', 'en-de']);
  assert.deepEqual(translate.route('en', 'pt').legs, [{ pair: 'en-ROMANCE', tag: '>>pt_br<< ' }]);
  assert.deepEqual(translate.route('en', 'pt-PT').legs, [{ pair: 'en-ROMANCE', tag: '>>pt<< ' }]);
  // No Opus-MT model out of English into Korean, or for Japanese at all
  assert.equal(translate.route('en', 'ko'), null);
  assert.equal(translate.route('ja', 'en'), null);
  assert.deepEqual(translate.route('zh-Hans', 'zh-Hant'), { convert: true });
});

test('translateTexts uses the right model, tags and script', async () => {
  const stub = stubModels();
  try {
    assert.deepEqual(await translate.translateTexts(['Hello there.'], 'fr', 'es'), ['<en-es><fr-en>Hello there.']);
    assert.deepEqual(stub.calls.map(call => call.model), ['fr-en', 'en-es']);
    stub.calls.length = 0;
    await translate.translateTexts(['Subscribe.'], 'en', 'pt-PT');
    assert.equal(stub.calls[0].text, '>>pt<< Subscribe.');
    stub.calls.length = 0;
    // Korean target: the general model with its own codes
    assert.deepEqual(await translate.translateTexts(['Hi.'], 'en', 'ko'), ['[en>ko]Hi.']);
    assert.deepEqual(stub.calls.map(call => [call.model, call.options.src_lang, call.options.tgt_lang]), [['general', 'en', 'ko']]);
    // Traditional Chinese from the general model's Simplified output (Taiwan wording)
    assert.deepEqual(await translate.translateTexts(['Thanks for watching.'], 'ja', 'zh-Hant'), ['謝謝你看這段影片']);
    // Between the Chinese scripts no model runs at all
    stub.calls.length = 0;
    assert.deepEqual(await translate.translateTexts(['谢谢你看这段视频。'], 'zh-Hans', 'zh-Hant'), ['謝謝你看這段影片。']);
    assert.deepEqual(await translate.translateTexts(['謝謝你看這段影片。'], 'zh-Hant', 'zh-Hans'), ['谢谢你看这段视频。']);
    assert.equal(stub.calls.length, 0);
  } finally { stub.restore(); }
});

test('a missing space between sentences is put back, abbreviations are left alone', async () => {
  const original = models.translationPairModel;
  models.translationPairModel = async () => async () => [{ translation_text: 'La fête commence maintenant.Prenez du pop-corn. Aux U.S.A. aussi.' }];
  try {
    assert.deepEqual(await translate.translateTexts(['x'], 'en', 'fr'), ['La fête commence maintenant. Prenez du pop-corn. Aux U.S.A. aussi.']);
  } finally { models.translationPairModel = original; }
});

test('translations are kept per model setup, so switching models translates again', () => {
  assert.equal(translate.engine(), 'm2m100-opus');
  assert.match(translate.recordId('v1', 'en', 'manual', 'es', 'abc'), /:m2m100-opus$/);
  const previous = process.env.SVP_TRANSLATION_PAIRS;
  process.env.SVP_TRANSLATION_PAIRS = 'off';
  try {
    assert.equal(translate.engine(), 'm2m100');
    assert.equal(translate.route('en', 'es'), null);
  } finally { if (previous === undefined) delete process.env.SVP_TRANSLATION_PAIRS; else process.env.SVP_TRANSLATION_PAIRS = previous; }
});
