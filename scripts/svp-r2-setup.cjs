#!/usr/bin/env node
'use strict';
// SuperVidPlayer R2 setup and check, against the real bucket in .env (SVP_R2_*). Never prints keys.
//
//   npm run svp:r2:setup            creates the bucket if it's missing, adds the CORS rule, then checks everything
//   npm run svp:r2:check            only checks (changes nothing but a test folder it deletes again)
//   ... -- --large                  also uploads a 150 MiB file (the multipart path used for big videos)
//
// Exit codes: 0 ready, 1 a check failed, 2 settings missing in .env.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
require(path.join(root, 'node_modules', 'dotenv')).config({ quiet: true, path: path.join(root, '.env') });
const r2 = require(path.join(root, 'supervidplayer-server', 'svp-r2'));

const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check'), large = args.has('--large');
const TOKENS_LINK = 'https://dash.cloudflare.com/?to=/:account/r2/api-tokens';
const BUCKETS_LINK = 'https://dash.cloudflare.com/?to=/:account/r2/overview';
const DEFAULT_ORIGINS = ['https://beta.munetios.com', 'https://www.munetios.com', 'https://munetios.com', 'http://localhost:3000'];
const origins = (process.env.SVP_R2_CORS_ORIGINS || '').split(',').map(item => item.trim().replace(/\/+$/, '')).filter(Boolean);
const wanted = { origins: origins.length ? origins : DEFAULT_ORIGINS, methods: ['GET', 'HEAD'], headers: ['Range'], expose: ['Content-Length', 'Content-Range', 'ETag'], maxAge: 3600 };

let failed = 0;
const ok = (label, extra = '') => console.log('  ✓ ' + label + (extra ? ' (' + extra + ')' : ''));
const bad = (label, extra = '') => { failed++; console.log('  ✗ ' + label + (extra ? ': ' + extra : '')); };
const why = error => (error.r2Code || error.code || error.message) + (error.status ? ' ' + error.status : '');

async function main() {
  console.log('SuperVidPlayer R2 ' + (checkOnly ? 'check' : 'setup'));
  const env = process.env;
  const missing = [];
  if (!env.SVP_R2_ACCOUNT_ID && !env.SVP_R2_ENDPOINT) missing.push('SVP_R2_ACCOUNT_ID');
  for (const name of ['SVP_R2_BUCKET', 'SVP_R2_ACCESS_KEY_ID', 'SVP_R2_SECRET_ACCESS_KEY']) if (!env[name]) missing.push(name);
  if (missing.length) {
    console.log('\nMissing in .env: ' + missing.join(', '));
    console.log('\n1. Create an R2 API token (Admin Read & Write lets this command create the bucket and its CORS rule):');
    console.log('   ' + TOKENS_LINK);
    console.log('2. Put these in .env (the secret is shown once):');
    console.log('   SVP_R2_ACCOUNT_ID=<account id from the token page>');
    console.log('   SVP_R2_BUCKET=<bucket name, e.g. supervidplayer-media>');
    console.log('   SVP_R2_ACCESS_KEY_ID=<Access Key ID>');
    console.log('   SVP_R2_SECRET_ACCESS_KEY=<Secret Access Key>');
    console.log('3. Run npm run svp:r2:setup');
    process.exitCode = 2;
    return;
  }
  const cfg = r2.config();
  console.log('  bucket ' + cfg.bucket + ' at ' + cfg.endpoint.host + ', prefix "' + cfg.prefix + '", delivery ' + cfg.delivery);

  // 1. The bucket
  let status;
  try { status = await r2.bucketStatus(); }
  catch (error) { bad('reach R2', why(error) + ' (check SVP_R2_ACCOUNT_ID and the network)'); return; }
  if (status === 'forbidden') { bad('bucket access', 'this token can\'t use bucket ' + cfg.bucket + '. Give it Object Read & Write on it (or Admin Read & Write): ' + TOKENS_LINK); return; }
  if (status === 'missing') {
    if (checkOnly) { bad('bucket exists', cfg.bucket + ' doesn\'t exist yet. Run npm run svp:r2:setup, or create it: ' + BUCKETS_LINK); return; }
    try { await r2.createBucket(); ok('bucket created', cfg.bucket); }
    catch (error) { bad('create bucket', why(error) + '. Create ' + cfg.bucket + ' in the dashboard (' + BUCKETS_LINK + ') or use an Admin Read & Write token'); return; }
  } else ok('bucket reachable', cfg.bucket);

  // 2. CORS, for redirect delivery (players fetch signed R2 URLs straight from the site's pages)
  if (cfg.delivery === 'redirect') {
    let rules = null;
    try { rules = await r2.getCors(); } catch (error) { console.log('  ! can\'t read the CORS rule (' + why(error) + ')'); }
    const covers = rule => wanted.origins.every(origin => rule.origins.includes(origin) || rule.origins.includes('*')) &&
      wanted.methods.every(method => rule.methods.includes(method)) && (rule.headers.includes('*') || rule.headers.some(header => header.toLowerCase() === 'range')) &&
      wanted.expose.every(header => rule.expose.some(item => item.toLowerCase() === header.toLowerCase()));
    if (rules?.some(covers)) ok('CORS rule', wanted.origins.join(' '));
    else if (rules === null) console.log('  ! this token can only use objects, so the CORS rule is checked live below (browser access)');
    else if (checkOnly) bad('CORS rule', 'missing for ' + wanted.origins.join(' ') + '. Run npm run svp:r2:setup');
    else {
      try { await r2.putCors([...(rules || []), wanted]); ok('CORS rule added', wanted.origins.join(' ')); }
      catch (error) {
        bad('add CORS rule', why(error) + '. Add it in the dashboard (bucket → Settings → CORS policy):\n' + JSON.stringify([{ AllowedOrigins: wanted.origins, AllowedMethods: wanted.methods, AllowedHeaders: wanted.headers, ExposeHeaders: wanted.expose, MaxAgeSeconds: wanted.maxAge }], null, 2) + '\n    or set SVP_R2_DELIVERY=proxy (no CORS needed; video goes through the server)');
      }
    }
  }

  // 3. A round trip in a test folder, deleted afterwards
  const folder = cfg.prefix + '_svp-r2-check-' + crypto.randomBytes(4).toString('hex') + '/';
  const bytes = crypto.randomBytes(1024 * 1024);
  try {
    await r2.putBuffer(folder + 'small.mp4', bytes, 'video/mp4');
    const info = await r2.head(folder + 'small.mp4');
    info?.size === bytes.length ? ok('upload and read back', '1 MiB') : bad('upload and read back', 'size ' + info?.size);
    const ranged = await r2.getStream(folder + 'small.mp4', 'bytes=100-199');
    const chunks = []; for await (const chunk of ranged) chunks.push(chunk);
    const part = Buffer.concat(chunks);
    ranged.statusCode === 206 && part.equals(bytes.subarray(100, 200)) ? ok('byte ranges (seeking)') : bad('byte ranges', 'status ' + ranged.statusCode);
    const signed = r2.presign(folder + 'small.mp4', { expires: 300, type: 'video/mp4' });
    const response = await fetch(signed, { headers: { Range: 'bytes=0-9', Origin: wanted.origins[0] } });
    const body = Buffer.from(await response.arrayBuffer());
    response.status === 206 && body.equals(bytes.subarray(0, 10)) ? ok('signed link playback') : bad('signed link playback', 'status ' + response.status);
    if (cfg.delivery === 'redirect') {
      const allowed = response.headers.get('access-control-allow-origin');
      const exposed = (response.headers.get('access-control-expose-headers') || '').toLowerCase();
      allowed && (allowed === '*' || allowed === wanted.origins[0]) && exposed.includes('content-range') ? ok('browser access from ' + wanted.origins[0]) : bad('browser access (CORS) from ' + wanted.origins[0], 'allow-origin ' + (allowed || 'none'));
    }
    const forged = await fetch(signed.replace(/X-Amz-Signature=[0-9a-f]+/, 'X-Amz-Signature=' + '0'.repeat(64)), { headers: { Range: 'bytes=0-9' } });
    forged.status === 403 ? ok('changed links are refused') : bad('changed links are refused', 'status ' + forged.status);
    if (large) {
      const file = path.join(os.tmpdir(), 'svp-r2-large-' + process.pid + '.bin');
      const handle = fs.openSync(file, 'w');
      for (let index = 0; index < 150; index++) fs.writeSync(handle, crypto.randomBytes(1024 * 1024));
      fs.closeSync(handle);
      const started = Date.now();
      try {
        await r2.putFile(folder + 'large.bin', file);
        const big = await r2.head(folder + 'large.bin');
        big?.size === 150 * 1024 * 1024 ? ok('large upload (multipart)', '150 MiB in ' + ((Date.now() - started) / 1000).toFixed(1) + ' s') : bad('large upload', 'size ' + big?.size);
      } finally { fs.rmSync(file, { force: true }); }
    }
    const listed = await r2.list(folder);
    listed.length === (large ? 2 : 1) ? ok('listing') : bad('listing', listed.length + ' objects');
  } catch (error) {
    bad('round trip', why(error));
  } finally {
    try { await r2.removePrefix(folder); const left = await r2.list(folder); left.length ? bad('clean up', left.length + ' left') : ok('test folder deleted'); }
    catch (error) { bad('clean up', why(error)); }
  }
}

main().then(() => {
  if (process.exitCode === 2) return;
  console.log(failed ? '\n' + failed + ' check(s) failed' : '\nR2 is ready for SuperVidPlayer');
  if (failed) process.exitCode = 1;
}).catch(error => { console.error(error); process.exitCode = 1; });
