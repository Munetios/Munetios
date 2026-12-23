'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { timedWords, completeTranscript, mergeWindowWords } = require('./svp-caption-words');

const word = (text, start, end = start + 0.3) => ({ text, start, end });

test('missing and zero-length timestamps preserve every recognized word', () => {
  const words = timedWords([
    { text: 'First', timestamp: [null, null] },
    { text: 'we', timestamp: [0.5, 0.5] },
    { text: 'build', timestamp: [1, 1.3] },
    { text: 'a wooden', timestamp: [null, null] },
    { text: 'table.', timestamp: [2, null] },
  ], 3, 21);
  assert.deepEqual(words.map(word => word.text), ['First', 'we', 'build', 'a', 'wooden', 'table.']);
  for (const word of words) { assert.ok(word.start >= 21); assert.ok(word.end > word.start); assert.ok(word.end <= 24); }
});

test('partial word timestamps recover missing transcript words using segment anchors', () => {
  const words = completeTranscript('We build a wooden table.', [word('We', 1), word('table.', 3)], 5, 0,
    timedWords([{ text: 'We build a wooden table.', timestamp: [1, 3.5] }], 5));
  assert.deepEqual(words.map(word => word.text), ['We', 'build', 'a', 'wooden', 'table.']);
  assert.equal(words[0].start, 1);
  assert.equal(words.at(-1).start, 3);
  assert.ok(words[1].start >= words[0].end);
});

test('overlapping passes choose the fuller aligned phrase without duplicating anchors', () => {
  const words = [word('we', 22.5), word('build', 23.5), word('a', 24), word('table', 24.4), word('today', 25.5)];
  mergeWindowWords(words, [word('we', 22.6), word('build', 23.7), word('wooden', 24.2), word('table', 24.5), word('today', 25.6), word('outside', 27.1)], 21);
  assert.equal(words.map(word => word.text).join(' '), 'we build a table today outside');
  const missingInFirst = [word('we', 22.5), word('build', 23.5), word('table', 24.4), word('today', 25.5)];
  mergeWindowWords(missingInFirst, [word('we', 22.6), word('build', 23.7), word('a', 24), word('wooden', 24.2), word('table', 24.5), word('today', 25.6), word('outside', 27.1)], 21);
  assert.equal(missingInFirst.map(word => word.text).join(' '), 'we build a wooden table today outside');
});

test('a word recognized only in right-hand context survives when the next pass misses it', () => {
  const words = [word('keep', 23.3), word('every', 24.1), word('word', 25)];
  mergeWindowWords(words, [word('keep', 23.5), word('word', 25.1), word('please', 28)], 21);
  assert.equal(words.map(word => word.text).join(' '), 'keep every word please');
});

test('intentional repetitions and words at the end of audio remain intact', () => {
  const words = [word('very', 23), word('very', 23.5), word('good', 24)];
  mergeWindowWords(words, [word('very', 23.1), word('very', 23.6), word('good', 24.1), word('indeed', 26)], 21);
  assert.equal(words.map(word => word.text).join(' '), 'very very good indeed');
  assert.deepEqual(timedWords([{ text: 'last', timestamp: [3, null] }], 3).map(word => word.text), ['last']);
});

function generator(speech, amplitude = 0.01, silence = 0) {
  const module = { exports: {} };
  const context = vm.createContext({ module, exports: module.exports, console, Buffer, Float32Array, process: { env: {} },
    require(name) {
      if (name === 'node:child_process') return { execFile: async (_, args) => {
        const length = Number(args[args.indexOf('-t') + 1]);
        const offset = Number(args[args.indexOf('-ss') + 1]);
        const samples = new Float32Array(Math.round(length * 16000));
        for (let i = 0; i < samples.length; i++) samples[i] = i / 16000 + offset < silence ? 0 : i % 2 ? amplitude : -amplitude;
        return { stdout: Buffer.from(samples.buffer) };
      } };
      if (name === 'node:util') return { promisify: fn => fn };
      if (name === './svp-models') return { captionSpeechModel: async () => speech, configured: () => false };
      return require(name);
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'supervidplayer-captions.js'), 'utf8'), context);
  return module.exports.generateCaptions;
}

test('generation normalizes quiet speech and recovers partially missing timestamp output', async () => {
  const calls = [];
  const generate = generator(async (audio, options) => {
    calls.push({ amplitude: Math.abs(audio[0]), options });
    return options.return_timestamps === 'word'
      ? { text: 'We build a wooden table.', chunks: [{ text: 'We', timestamp: [0.5, 0.8] }, { text: 'table.', timestamp: [2, 2.4] }] }
      : { text: 'We build a wooden table.', chunks: [{ text: 'We build a wooden table.', timestamp: [0.5, 2.4] }] };
  }, 0.00002);
  const result = await generate('mock.mp4', { duration: 4, language: 'en' });
  assert.equal(result.state, 'done');
  assert.equal(result.cues.map(cue => cue.text).join(' '), 'We build a wooden table.');
  assert.equal(calls.length, 2);
  assert.ok(calls[0].amplitude > 0.02);
  assert.equal(calls[0].options.do_sample, false);
});

test('digital silence does not become captions and cancellation interrupts inference', async () => {
  let calls = 0;
  const generate = generator(async () => { calls++; return {}; }, 0);
  assert.equal((await generate('mock.mp4', { duration: 4 })).state, 'no_speech');
  assert.equal(calls, 0);
  await assert.rejects(generate('mock.mp4', { duration: 4, isCancelled: () => true }), { code: 'cancelled' });
});

test('generation keeps context-only words across consecutive audio windows', async () => {
  let calls = 0;
  const generate = generator(async () => ++calls === 1
    ? { text: 'Keep every word', chunks: [{ text: 'Keep', timestamp: [23.3, 23.6] }, { text: 'every', timestamp: [24.1, 24.4] }, { text: 'word', timestamp: [25, 25.3] }] }
    : { text: 'Keep word please', chunks: [{ text: 'Keep', timestamp: [2.5, 2.8] }, { text: 'word', timestamp: [4.1, 4.4] }, { text: 'please', timestamp: [7, 7.3] }] });
  const result = await generate('mock.mp4', { duration: 32 });
  assert.equal(result.cues.map(cue => cue.text).join(' '), 'Keep every word please');
  assert.equal(calls, 2);
});

test('the first word follows actual speech onset after a long silent introduction', async () => {
  const generate = generator(async () => ({ text: 'Today we build', chunks: [
    { text: 'Today', timestamp: [0, 10.3] }, { text: 'we', timestamp: [10.3, 10.5] }, { text: 'build', timestamp: [10.5, 11] },
  ] }), 0.00002, 10);
  const result = await generate('mock.mp4', { duration: 12 });
  assert.ok(result.cues[0].start >= 9.98);
  assert.equal(result.cues[0].words[0].text, 'Today');
});
