'use strict';
// Persistent background job queue for transcoding, captions, SafeVideo, storyboards, waveforms and MP4 exports.
// Jobs are database records (kind 'svp-job'), so they survive restarts. A worker claims one with
// SELECT ... FOR UPDATE, holds a lease it renews while working, and a crashed worker's job is
// requeued when its lease expires. Failed jobs retry with backoff; cancelled jobs stop at the next checkpoint.
// Expensive work never runs inside request handlers: routes only enqueue.
//
// SVP_PROCESSING=inline (default) runs a worker inside the web server; SVP_PROCESSING=off leaves it to
// `node supervidplayer-server/svp-worker.js` on a processing machine with FFmpeg and the local models.
const { randomUUID } = require('node:crypto');

const leaseSeconds = 600;
const retryLimit = Number(process.env.SVP_JOB_RETRIES) || 3;
const field = name => `JSON_UNQUOTE(JSON_EXTRACT(document,'$.${name}'))`;
const jobId = (type, videoId, key = '') => type + ':' + videoId + (key ? ':' + key : '');
const blockingClaims = new WeakSet();

async function enqueue(store, type, videoId, payload = {}, { key = '', delaySeconds = 0, connection } = {}) {
  const id = jobId(type, videoId, key);
  const queue = async connection => {
    const existing = await store.get('svp-job', id, connection, true);
    if (existing?.state === 'running') {
      existing.rerun = { payload }; // run again with the newest input once the current run finishes
      return store.put('svp-job', existing, { parent: String(videoId) }, connection);
    }
    const runAt = new Date(Date.now() + delaySeconds * 1000).toISOString();
    return store.put('svp-job', { id, type, videoId: String(videoId), payload, state: 'queued', attempts: 0, runAt, cancelled: false }, { parent: String(videoId) }, connection);
  };
  return connection ? queue(connection) : store.transaction(queue);
}

async function cancel(store, type, videoId, key = '') {
  const id = jobId(type, videoId, key);
  try { return await store.change('svp-job', id, job => { job.cancelled = true; if (job.state === 'queued') job.state = 'cancelled'; delete job.rerun; }); }
  catch (error) { if (error.status === 404) return null; throw error; }
}

async function claim(store, worker, { leaseMs = leaseSeconds * 1000 } = {}) {
  const now = new Date().toISOString();
  // Requeue work whose worker stopped renewing its lease
  await store.db.execute(`UPDATE munetios_svp_records SET document=JSON_SET(document,'$.state','queued') WHERE kind='svp-job' AND ${field('state')}='running' AND ${field('leaseUntil')}<?`, [now]);
  return store.transaction(async connection => {
    const select = `SELECT id FROM munetios_svp_records WHERE kind='svp-job' AND ${field('state')}='queued' AND ${field('runAt')}<=? ORDER BY created_at, id LIMIT 1 FOR UPDATE`;
    let rows;
    try {
      [rows] = await connection.execute(select + (blockingClaims.has(store) ? '' : ' SKIP LOCKED'), [now]);
    } catch (error) {
      if (blockingClaims.has(store) || !['ER_PARSE_ERROR', 'ER_NOT_SUPPORTED_YET'].includes(error.code)) throw error;
      [rows] = await connection.execute(select, [now]);
      blockingClaims.add(store);
    }
    if (!rows.length) return null;
    const job = await store.get('svp-job', rows[0].id, connection);
    job.state = 'running'; job.worker = worker; job.attempts = (job.attempts || 0) + 1;
    job.leaseUntil = new Date(Date.now() + leaseMs).toISOString();
    return store.put('svp-job', job, { parent: job.videoId }, connection);
  });
}

function startWorker(store, handlers, { concurrency = Number(process.env.SVP_WORKER_CONCURRENCY) || 1, interval = 3000 } = {}) {
  const worker = 'worker-' + randomUUID();
  let active = 0, stopped = false, polling = false;
  async function finish(job, outcome) {
    await store.change('svp-job', job.id, current => {
      if (current.rerun && outcome !== 'failed_permanently') {
        Object.assign(current, { state: 'queued', payload: current.rerun.payload, attempts: 0, runAt: new Date().toISOString(), cancelled: false });
        delete current.rerun;
        return;
      }
      current.state = outcome === 'done' ? 'done' : outcome === 'cancelled' ? 'cancelled' : outcome === 'retry' ? 'queued' : 'failed';
      if (outcome === 'retry') current.runAt = new Date(Date.now() + 30000 * 2 ** (current.attempts - 1)).toISOString();
      current.finishedAt = new Date().toISOString();
    }).catch(error => console.error('SuperVidPlayer job bookkeeping failed:', error.code || error.message));
  }
  async function execute(job) {
    const handler = handlers[job.type];
    const heartbeat = setInterval(() => {
      store.change('svp-job', job.id, current => { current.leaseUntil = new Date(Date.now() + leaseSeconds * 1000).toISOString(); }).catch(() => {});
    }, 60000);
    let cancelled = false;
    const check = setInterval(async () => { cancelled = Boolean((await store.get('svp-job', job.id).catch(() => null))?.cancelled); }, 2000);
    try {
      if (!handler) throw Object.assign(new Error('unknown_job'), { permanent: true });
      await handler(job, { isCancelled: () => cancelled });
      await finish(job, cancelled ? 'cancelled' : 'done');
    } catch (error) {
      if (error.code === 'cancelled' || cancelled) await finish(job, 'cancelled');
      else {
        console.error('SuperVidPlayer job ' + job.type + ' failed:', error.code || error.message);
        const permanent = error.permanent || job.attempts >= retryLimit;
        await finish(job, permanent ? 'failed_permanently' : 'retry');
        if (permanent) await handlers[job.type + ':failed']?.(job, error).catch(() => {});
      }
    } finally { clearInterval(heartbeat); clearInterval(check); }
  }
  async function poll() {
    if (stopped || polling) return;
    polling = true;
    try {
      await store.ready();
      while (!stopped && active < concurrency) {
        const job = await claim(store, worker);
        if (!job) break;
        active++;
        execute(job).finally(() => { active--; setImmediate(poll); });
      }
    } catch (error) { if (error.code !== 'ECONNREFUSED') console.error('SuperVidPlayer job queue:', error.code || error.message); }
    finally { polling = false; }
  }
  const timer = setInterval(poll, interval);
  timer.unref?.();
  setImmediate(poll);
  return { stop() { stopped = true; clearInterval(timer); }, poll };
}

// Runs queued jobs one after another until none are due or `budgetMs` is spent, for hosts without long-lived timers
// (a Cloudflare Durable Object's alarm calls this). Returns { ran, next }: how many ran, and when the next one is due
// (ISO time, or null when nothing is waiting).
async function recoverExpired(store, handlers) {
  const now = new Date().toISOString();
  const [rows] = await store.db.execute(`SELECT id FROM munetios_svp_records WHERE kind='svp-job' AND ${field('state')}='running' AND (${field('leaseUntil')}<? OR ${field('leaseUntil')} IS NULL)`, [now]);
  for (const row of rows) {
    let exhausted = null;
    await store.change('svp-job', row.id, job => {
      if (job.state !== 'running' || job.leaseUntil && job.leaseUntil >= now) return;
      job.state = job.attempts >= retryLimit ? 'failed' : 'queued';
      job.runAt = now;
      if (job.state === 'failed') { job.finishedAt = now; exhausted = { ...job }; }
    });
    if (exhausted) await handlers[exhausted.type + ':failed']?.(exhausted, new Error('job_interrupted')).catch(() => {});
  }
}

async function nextRun(store) {
  const [rows] = await store.db.execute(`SELECT MIN(CASE WHEN ${field('state')}='running' THEN COALESCE(${field('leaseUntil')},${field('runAt')}) ELSE ${field('runAt')} END) AS next FROM munetios_svp_records WHERE kind='svp-job' AND ${field('state')} IN ('queued','running')`);
  return rows[0]?.next || null;
}

async function runDue(store, handlers, { budgetMs = 25000, maxJobs = Infinity, leaseMs = leaseSeconds * 1000, worker = 'alarm-' + randomUUID() } = {}) {
  const started = Date.now();
  let ran = 0;
  await store.ready();
  await recoverExpired(store, handlers);
  while (Date.now() - started < budgetMs && ran < maxJobs) {
    const job = await claim(store, worker, { leaseMs });
    if (!job) break;
    ran++;
    let outcome = 'done', failure = null;
    const heartbeat = setInterval(() => {
      store.change('svp-job', job.id, current => { if (current.state === 'running' && current.worker === worker) current.leaseUntil = new Date(Date.now() + leaseMs).toISOString(); }).catch(() => {});
    }, Math.max(1000, Math.floor(leaseMs / 3)));
    try {
      const handler = handlers[job.type];
      if (!handler) throw Object.assign(new Error('unknown_job'), { permanent: true });
      const cancelled = async () => Boolean((await store.get('svp-job', job.id).catch(() => null))?.cancelled);
      let stopped = false;
      await handler(job, { isCancelled: () => stopped, checkCancelled: async () => (stopped = await cancelled()) });
      if (stopped) outcome = 'cancelled';
    } catch (error) {
      if (error.code === 'job_yield') outcome = 'yield';
      else if (error.code === 'cancelled') outcome = 'cancelled';
      else { failure = error; outcome = error.permanent || job.attempts >= retryLimit ? 'failed_permanently' : 'retry'; console.error('SuperVidPlayer job ' + job.type + ' failed:', error.code || error.message); }
    } finally { clearInterval(heartbeat); }
    await store.change('svp-job', job.id, current => {
      if (current.state !== 'running' || current.worker !== worker) return;
      if (current.rerun && outcome !== 'failed_permanently') {
        Object.assign(current, { state: 'queued', payload: current.rerun.payload, attempts: 0, runAt: new Date().toISOString(), cancelled: false });
        delete current.rerun;
        return;
      }
      current.state = outcome === 'done' ? 'done' : outcome === 'cancelled' ? 'cancelled' : ['retry', 'yield'].includes(outcome) ? 'queued' : 'failed';
      if (outcome === 'yield') { current.attempts = Math.max(0, current.attempts - 1); current.runAt = new Date(Date.now() + 1000).toISOString(); }
      if (outcome === 'retry') current.runAt = new Date(Date.now() + 30000 * 2 ** (current.attempts - 1)).toISOString();
      current.finishedAt = new Date().toISOString();
    }).catch(error => console.error('SuperVidPlayer job bookkeeping failed:', error.code || error.message));
    if (outcome === 'failed_permanently') await handlers[job.type + ':failed']?.(job, failure).catch(() => {});
  }
  return { ran, next: await nextRun(store) };
}

async function jobState(store, type, videoId, key = '') {
  return store.get('svp-job', jobId(type, videoId, key));
}

module.exports = { enqueue, cancel, claim, startWorker, runDue, jobState, jobId, nextRun, recoverExpired };
