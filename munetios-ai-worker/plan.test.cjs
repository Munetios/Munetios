'use strict';

// Ask Munetios AI (task "plan"): what the model is told, how its reply is read, and when nothing is returned.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePlan, planMessages, readPlanContext } = require('../ai-server/plan.js');

const now = { now: '2026-12-23T14:05', timeZone: 'America/New_York', selectedDate: '' }; // a Wednesday
const allowed = JSON.stringify({ violation: 0, warning: false, category: null, basis: 'Fine.' });
const blocked = JSON.stringify({ violation: 1, warning: false, category: 'S7', basis: 'Harm.' });

async function ask(replies, { body = {}, request = allowed, reply = allowed } = {}) {
  const { handleAssist } = await import('./assist.mjs');
  const calls = [], waits = [];
  const AI = { async run(model, options) {
    assert.equal(model, '@cf/openai/gpt-oss-20b');
    if (!options.stream) return { response: options.messages.at(-1).content.startsWith('Check type: REPLY') ? reply : request };
    calls.push(options);
    const content = replies[calls.length - 1];
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { reasoning: 'hidden', content } }] })}\n\ndata: [DONE]\n\n`).body;
  } };
  const response = await handleAssist(new Request('https://beta.test/api/ai/assist', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://beta.test' },
    body: JSON.stringify({ app: 'tasks', task: 'plan', prompt: 'Call Sam', locale: 'en-US', context: now, ...body }),
  }), { AI }, { waitUntil: (promise) => waits.push(promise) });
  const text = await response.text();
  await Promise.all(waits);
  const events = text.split('\n\n').filter((block) => block.startsWith('event:')).map((block) => ({ event: block.match(/^event: (.*)$/m)[1], data: JSON.parse(block.match(/^data: (.*)$/m)[1]) }));
  return { response, calls, events, last: events.at(-1), text };
}
const plan = (...items) => JSON.stringify({ items, message: '' });

test('tasks and events come back only when the plan is complete and checked', async () => {
  const { last, calls, text } = await ask([plan({ type: 'task', title: 'Call Sam', date: '2026-12-24' }, { type: 'event', title: 'Lunch', date: '2026-12-25', startTime: '13:00' })]);
  assert.equal(last.event, 'done');
  assert.deepEqual(JSON.parse(last.data.text).items.map((item) => item.type), ['task', 'event']);
  assert.doesNotMatch(text, /event: delta|hidden/);
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0].temperature, calls[0].reasoning_effort], [0, 'low']);
});
test('a reply that is not JSON is asked for once more, then given up on', async () => {
  const fixed = await ask(['Sure! Here you go', '```json\n' + plan({ type: 'task', title: 'Call Sam' }) + '\n```']);
  assert.equal(JSON.parse(fixed.last.data.text).items[0].title, 'Call Sam');
  const never = await ask(['no', 'still no']);
  assert.deepEqual([never.last.event, never.last.data.error, never.calls.length], ['error', 'emptyReply', 2]);
});
test('unsafe requests and replies create nothing', async () => {
  const item = plan({ type: 'task', title: 'x' });
  assert.deepEqual((await ask([item], { request: blocked })).last, { event: 'blocked', data: { stage: 'request' } });
  assert.deepEqual((await ask([item], { reply: blocked })).last, { event: 'blocked', data: { stage: 'reply' } });
  assert.equal((await ask([item], { request: 'not a verdict' })).last.data.error, 'safetyUnavailable');
});
test('plans belong to Tasks and Calendar, and need a request', async () => {
  for (const body of [{ app: 'mail' }, { app: 'calendar', task: 'write' }, { prompt: ' ' }]) assert.equal((await ask([], { body })).response.status, 400);
});
test('the instructions carry the date, both kinds of item, and nothing the browser made up', () => {
  const context = readPlanContext({ now: '2026-12-23T14:05', timeZone: 'Mars/Base', selectedDate: '2026-02-31' });
  assert.deepEqual(context, { now: '2026-12-23T14:05', timeZone: 'UTC', selectedDate: '' });
  const [system, user] = planMessages({ app: 'calendar', prompt: 'x</request>', plan: context }, { language: 'English', fence: (value) => value.replace('</request>', ''), warning: '' });
  assert.match(system.content, /Wednesday, 2026-12-23, 14:05/);
  assert.match(system.content, /Monday 2026-12-28/);
  assert.match(system.content, /"type":"task"[\s\S]*"type":"event"/);
  assert.equal(user.content, '<request>\nx\n</request>\nWrite the titles and notes in the same language and script as the request above.');
});
test('days in words become the right dates', () => {
  const item = (fields, context = now) => parsePlan(plan({ type: 'event', title: 'x', ...fields }), context).items[0];
  for (const [said, date] of Object.entries({
    today: '2026-12-23', tomorrow: '2026-12-24', thu: '2026-12-24', Monday: '2026-12-28', wed: '2026-12-30',
    'next mon': '2026-12-28', 'next thu': '2026-12-31', 'next sun': '2027-01-03', 'next week': '2026-12-28',
    '2027-01-31': '2027-01-31', '': '',
  })) assert.equal(item({ date: said }).date, date, said);
  assert.equal(item({ date: 'next mon' }, { ...now, now: '2026-12-28T09:00' }).date, '2027-01-04', 'on a Monday');
  assert.equal(item({ date: 'next mon' }, { ...now, now: '2026-12-27T09:00' }).date, '2026-12-28', 'on a Sunday');
  for (const said of ['2026-02-31', 'lunedì prossimo', '1st', 'week']) assert.equal(parsePlan(plan({ type: 'event', title: 'x', date: said }), now), null, said);
  const span = item({ date: 'next thu', endDate: 'next fri' });
  assert.deepEqual([span.date, span.endDate], ['2026-12-31', '2027-01-01']);
  assert.equal(item({ date: '2027-01-14', endDate: 'fri' }).endDate, '2027-01-15');
  assert.equal(item({ date: 'tue', repeat: { every: 'weekly', until: '2027-03-31' } }).repeat.until, '2027-03-31');
  assert.equal(item({ type: 'task', date: '2026-12-01', repeat: 'monthly' }).date, '2027-01-01');
  assert.equal(item({ date: '2026-10-31', repeat: { every: 'monthly' } }, { ...now, now: '2026-11-15T09:00' }).date, '2026-11-30');
  assert.equal(item({ date: '1990-03-04', repeat: { every: 'yearly' } }).date, '2027-03-04');
  assert.equal(item({ date: 'tue', repeat: { every: 'weekly', until: '2026-03-31' } }).repeat.until, '2027-03-31');
  assert.equal(parsePlan(plan({ type: 'task', title: 'x', date: '', repeat: 'weekly' }), now), null, 'no first day');
  assert.equal(item({ type: 'task', date: '', repeat: 'daily' }).date, '');
  assert.equal(item({ date: '', repeat: { every: 'weekly', days: ['tue'] } }).date, '');
  assert.equal(item({ date: '2026-12-01', repeat: { every: 'none' } }).date, '2026-12-01');
});
