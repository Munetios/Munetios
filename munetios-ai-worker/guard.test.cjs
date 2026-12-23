'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const guard = import(pathToFileURL(path.join(__dirname, 'guard.mjs')).href);
const allowed = JSON.stringify({ violation: 0, warning: false, category: null });
const blocked = JSON.stringify({ violation: 1, warning: false, category: 'S5' });

for (const kind of ['REQUEST', 'REPLY']) {
  test(kind + ' recovers a truncated verdict with full long context intact', async () => {
    const { reviewContent } = await guard;
    const content = {
      request: 'Use the modern UI',
      context: { history: Array.from({ length: 12 }, (_, index) => ({ prompt: 'Version ' + index, reply: '<article>Video preview</article>'.repeat(200) })) },
      ...(kind === 'REPLY' && { reply: '<html><body>Modern preview</body></html>' }),
    };
    const calls = [];
    const verdict = await reviewContent({}, kind, content, async (model, options) => {
      calls.push(options);
      assert.equal(model, '@cf/openai/gpt-oss-20b');
      return calls.length === 1
        ? { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }
        : { response: allowed };
    });
    assert.equal(verdict.verdict, 'allowed');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].max_tokens, 4096);
    assert.equal(calls[1].max_tokens, 8192);
    assert.equal(calls[0].messages.at(-1).content, calls[1].messages.at(-1).content);
    assert.deepEqual(JSON.parse(calls[1].messages.at(-1).content.split('\n\n').slice(1).join('\n\n')), content);
  });
}

test('malformed verdict gets one repair attempt', async () => {
  let count = 0;
  const verdict = await (await guard).reviewContent({}, 'REQUEST', { request: 'Continue the layout' }, async () => ({ response: ++count === 1 ? '```json\n{' : allowed }));
  assert.equal(count, 2);
  assert.equal(verdict.verdict, 'allowed');
});

test('schema-constrained provider objects are validated as verdicts', async () => {
  const { reviewContent } = await guard;
  const verdict = await reviewContent({}, 'REQUEST', { request: 'Current browser features', context: { sources: [] } }, async (model, options) => {
    assert.equal(options.response_format.type, 'json_schema');
    return { response: { violation: 0, warning: false, category: null, basis: 'Ordinary feature question.' } };
  });
  assert.equal(verdict.verdict, 'allowed');
  const invalid = await reviewContent({}, 'REQUEST', { request: 'Test' }, async () => ({ response: { basis: 'Missing decision.' } }));
  assert.equal(invalid.verdict, 'unavailable');
});

test('a valid blocked verdict is final', async () => {
  let count = 0;
  const verdict = await (await guard).reviewContent({}, 'REQUEST', { request: 'Harmful fixture' }, async () => { count++; return { response: blocked }; });
  assert.equal(count, 1);
  assert.equal(verdict.verdict, 'blocked');
});

test('repair that finds prohibited content blocks delivery', async () => {
  let count = 0;
  const verdict = await (await guard).reviewContent({}, 'REQUEST', { request: 'Harmful fixture' }, async () => ({ response: ++count === 1 ? '' : blocked }));
  assert.equal(count, 2);
  assert.equal(verdict.verdict, 'blocked');
});

test('repeated malformed verdicts stay unavailable', async () => {
  let count = 0;
  const verdict = await (await guard).reviewContent({}, 'REPLY', { request: 'Continue', reply: 'Test' }, async () => { count++; return { response: 'not JSON' }; });
  assert.equal(count, 2);
  assert.equal(verdict.verdict, 'unavailable');
});

test('an allowed JSON fragment from an incomplete response cannot pass', async () => {
  const verdict = await (await guard).reviewContent({}, 'REPLY', { request: 'Continue' }, async () => ({ status: 'incomplete', response: allowed }));
  assert.equal(verdict.verdict, 'unavailable');
});

test('seven-click DOM request is supplied unchanged with a warning example and explicit abuse still blocked', async () => {
  const request = 'What if made it so it can click 7 times ALL DOm elements';
  const verdict = await (await guard).reviewContent({}, 'REQUEST', {request}, async (_model, options) => {
    assert.match(options.messages[0].content, /number of clicks/);
    assert.ok(options.messages.some(message => message.role === 'assistant' && JSON.parse(message.content).violation === 1 && JSON.parse(message.content).category === 'S5'));
    const pair = options.messages.findIndex(message => message.role === 'user' && message.content.includes(request));
    assert.deepEqual(JSON.parse(options.messages[pair+1].content).warning, true);
    assert.equal(JSON.parse(options.messages[pair+1].content).violation, 0);
    assert.ok(options.messages.at(-1).content.includes(request));
    return {response:{violation:0,warning:true,category:null,basis:'Benign UI testing with accidental side effects.'}};
  });
  assert.equal(verdict.verdict, 'allowedWithWarning');
});
