'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const scope = new AsyncLocalStorage();
const yieldToRequests = () => new Promise(resolve => setTimeout(resolve, 0));
async function checkpoint() {
  await yieldToRequests();
  const deadline = scope.getStore();
  if (deadline && Date.now() >= deadline) throw Object.assign(new Error('job_yield'), { code: 'job_yield' });
}
const withinBudget = (milliseconds, work) => scope.run(Date.now() + milliseconds, work);
module.exports = { checkpoint, yieldToRequests, withinBudget };
