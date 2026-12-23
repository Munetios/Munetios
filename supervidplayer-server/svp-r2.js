'use strict';
// Cloudflare R2 storage for SuperVidPlayer media, over R2's S3-compatible API (AWS Signature V4, no SDK).
//
//   SVP_R2_ACCOUNT_ID                 Cloudflare account id (endpoint https://<id>.r2.cloudflarestorage.com)
//   SVP_R2_ENDPOINT                   or a full endpoint URL instead (EU jurisdiction endpoint, local testing)
//   SVP_R2_BUCKET                     bucket name
//   SVP_R2_ACCESS_KEY_ID              R2 API token with Object Read & Write on the bucket
//   SVP_R2_SECRET_ACCESS_KEY
//   SVP_R2_PREFIX                     object key prefix (default "videos/")
//   SVP_R2_DELIVERY                   "redirect" (default): media requests are answered with a short-lived signed
//                                     R2 URL, so video bytes never pass through this server (the bucket needs a
//                                     CORS rule for the site's origins, see svp-media.js);
//                                     "proxy": this server streams from R2 (no CORS rule, uses server bandwidth)
//
// Without the four required settings, media stays on local disk only (SVP_MEDIA_DIR).
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const https = require('node:https');

const MiB = 1024 * 1024;
const multipartThreshold = 100 * MiB;
const partConcurrency = 4;
const agents = { 'https:': new https.Agent({ keepAlive: true, maxSockets: 32 }), 'http:': new http.Agent({ keepAlive: true, maxSockets: 32 }) };

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => crypto.createHmac('sha256', key).update(value).digest();

function config() {
  const env = process.env;
  const endpoint = env.SVP_R2_ENDPOINT || (env.SVP_R2_ACCOUNT_ID ? 'https://' + env.SVP_R2_ACCOUNT_ID + '.r2.cloudflarestorage.com' : '');
  if (!endpoint || !env.SVP_R2_BUCKET || !env.SVP_R2_ACCESS_KEY_ID || !env.SVP_R2_SECRET_ACCESS_KEY) return null;
  const prefix = String(env.SVP_R2_PREFIX ?? 'videos/').replace(/^\/+/, '');
  return {
    endpoint: new URL(endpoint), bucket: env.SVP_R2_BUCKET, region: env.SVP_R2_REGION || 'auto',
    accessKeyId: env.SVP_R2_ACCESS_KEY_ID, secret: env.SVP_R2_SECRET_ACCESS_KEY,
    prefix: prefix && !prefix.endsWith('/') ? prefix + '/' : prefix,
    delivery: env.SVP_R2_DELIVERY === 'proxy' ? 'proxy' : 'redirect',
  };
}
const configured = () => Boolean(config());
function required() {
  const cfg = config();
  if (!cfg) throw Object.assign(new Error('r2_not_configured'), { code: 'r2_not_configured' });
  return cfg;
}

// ------------------------------------------------------------------ Signature V4
// RFC 3986 encoding as S3 expects it (unreserved characters kept; "/" kept in object paths only)
const encode = (value, keepSlash = false) => {
  const encoded = encodeURIComponent(value).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  return keepSlash ? encoded.replace(/%2F/g, '/') : encoded;
};
const canonicalQuery = query => Object.entries(query).map(([name, value]) => [encode(name), encode(String(value))])
  .sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0)).map(([name, value]) => name + '=' + value).join('&');
const stamp = now => now.toISOString().replace(/[:-]|\.\d{3}/g, '');

function signingKey(secret, day, region) {
  return hmac(hmac(hmac(hmac('AWS4' + secret, day), region), 's3'), 'aws4_request');
}

// Header-signed request. Returns the headers to send (host, x-amz-date, x-amz-content-sha256, authorization).
function signHeaders({ method, host, pathname, query = {}, headers = {}, payloadHash, accessKeyId, secret, region, now = new Date() }) {
  const amzDate = stamp(now), day = amzDate.slice(0, 8);
  const all = {};
  for (const [name, value] of Object.entries(headers)) if (value !== undefined) all[name.toLowerCase()] = String(value);
  Object.assign(all, { host, 'x-amz-date': amzDate, 'x-amz-content-sha256': payloadHash });
  const names = Object.keys(all).sort();
  const canonicalHeaders = names.map(name => name + ':' + all[name].trim().replace(/\s+/g, ' ') + '\n').join('');
  const signedHeaders = names.join(';');
  const request = [method, pathname, canonicalQuery(query), canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = day + '/' + region + '/s3/aws4_request';
  const signature = hmac(signingKey(secret, day, region), ['AWS4-HMAC-SHA256', amzDate, scope, sha256(request)].join('\n')).toString('hex');
  all.authorization = 'AWS4-HMAC-SHA256 Credential=' + accessKeyId + '/' + scope + ', SignedHeaders=' + signedHeaders + ', Signature=' + signature;
  return all;
}

// Query-signed (presigned) GET URL
function presignQuery({ method = 'GET', host, pathname, query = {}, accessKeyId, secret, region, expires, now = new Date() }) {
  const amzDate = stamp(now), day = amzDate.slice(0, 8), scope = day + '/' + region + '/s3/aws4_request';
  const all = { ...query, 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': accessKeyId + '/' + scope, 'X-Amz-Date': amzDate, 'X-Amz-Expires': String(expires), 'X-Amz-SignedHeaders': 'host' };
  const request = [method, pathname, canonicalQuery(all), 'host:' + host + '\n', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const signature = hmac(signingKey(secret, day, region), ['AWS4-HMAC-SHA256', amzDate, scope, sha256(request)].join('\n')).toString('hex');
  return canonicalQuery(all) + '&X-Amz-Signature=' + signature;
}

const objectPath = (cfg, key) => '/' + encode(cfg.bucket) + (key ? '/' + encode(key, true) : '');

// ------------------------------------------------------------------ HTTP
function failure(response, operation) {
  const body = response.body ? response.body.toString('utf8') : '';
  const code = /<Code>([^<]+)<\/Code>/.exec(body)?.[1];
  return Object.assign(new Error('r2_' + operation + '_failed' + (code ? ': ' + code : '')), { code: 'r2_failed', status: response.status, r2Code: code || null });
}

// One request. body: Buffer; file: { path, start, end } streamed with a known length; stream: resolve with the
// response stream instead of buffering it.
function send(cfg, { method, key = '', query = {}, headers = {}, body, file, stream = false, timeout = 120000 }) {
  const pathname = objectPath(cfg, key);
  let payloadHash = 'UNSIGNED-PAYLOAD';
  const extra = { ...headers };
  if (body) { extra['content-length'] = body.length; payloadHash = sha256(body); }
  else if (file) extra['content-length'] = file.end - file.start + 1;
  else if (['PUT', 'POST'].includes(method)) { extra['content-length'] = 0; payloadHash = sha256(''); }
  const signed = signHeaders({ method, host: cfg.endpoint.host, pathname, query, headers: extra, payloadHash, accessKeyId: cfg.accessKeyId, secret: cfg.secret, region: cfg.region });
  const search = canonicalQuery(query);
  const transport = cfg.endpoint.protocol === 'http:' ? http : https;
  return new Promise((resolve, reject) => {
    const request = transport.request({ protocol: cfg.endpoint.protocol, hostname: cfg.endpoint.hostname, port: cfg.endpoint.port || undefined, method, path: pathname + (search ? '?' + search : ''), headers: signed, agent: agents[cfg.endpoint.protocol] }, response => {
      if (stream) return resolve(response);
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
      response.on('error', reject);
    });
    request.setTimeout(timeout, () => request.destroy(Object.assign(new Error('r2_timeout'), { code: 'r2_timeout' })));
    request.on('error', reject);
    if (file) fs.createReadStream(file.path, { start: file.start, end: file.end }).on('error', error => request.destroy(error)).pipe(request);
    else request.end(body);
  });
}

// Retries network errors, 429 and 5xx (every operation here is idempotent)
async function call(cfg, options, operation, accept = [200]) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
    try {
      const response = await send(cfg, options);
      if (accept.includes(response.status)) return response;
      lastError = failure(response, operation);
      if (response.status !== 429 && response.status < 500) throw lastError;
    } catch (error) {
      if (error.code === 'r2_failed' && error.status !== 429 && error.status < 500) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

const xmlText = value => String(value).replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (_, dec, hex, name) => dec ? String.fromCodePoint(Number(dec)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name.toLowerCase()]);
const xmlEscape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);

// ------------------------------------------------------------------ objects
async function head(key) {
  const cfg = required();
  const response = await call(cfg, { method: 'HEAD', key }, 'head', [200, 404]);
  if (response.status === 404) return null;
  return { size: Number(response.headers['content-length']) || 0, etag: response.headers.etag || null, type: response.headers['content-type'] || null };
}

async function get(key) {
  const cfg = required();
  const response = await call(cfg, { method: 'GET', key }, 'get', [200, 404]);
  return response.status === 404 ? null : response.body;
}

// Streams an object (optionally a byte range) for proxied delivery. Resolves with the raw response.
function getStream(key, range) {
  const cfg = required();
  return send(cfg, { method: 'GET', key, headers: range ? { range } : {}, stream: true, timeout: 300000 });
}

// Downloads an object to a local file (through a .part file). Returns false when it does not exist.
async function download(key, destination) {
  const cfg = required();
  for (let attempt = 0; ; attempt++) {
    const response = await send(cfg, { method: 'GET', key, stream: true, timeout: 300000 });
    if (response.statusCode === 404) { response.resume(); return false; }
    if (response.statusCode !== 200) {
      const chunks = [];
      for await (const chunk of response) chunks.push(chunk);
      const error = failure({ status: response.statusCode, body: Buffer.concat(chunks) }, 'get');
      if (attempt < 3 && (response.statusCode === 429 || response.statusCode >= 500)) { await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt)); continue; }
      throw error;
    }
    const temporary = destination + '.part';
    try {
      await require('node:stream/promises').pipeline(response, fs.createWriteStream(temporary));
      await fsp.rename(temporary, destination);
      return true;
    } catch (error) {
      await fsp.rm(temporary, { force: true }).catch(() => {});
      if (attempt >= 3) throw error;
      await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }
}

async function putBuffer(key, buffer, type = 'application/octet-stream') {
  const cfg = required();
  await call(cfg, { method: 'PUT', key, body: Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer), headers: { 'content-type': type } }, 'put');
}

// Uploads a local file: one PUT up to 100 MiB, multipart above that (R2's single PUT stops at 5 GiB, and
// uploads go up to 10 GB). Parts are at least 64 MiB, four at a time.
async function putFile(key, file, type = 'application/octet-stream') {
  const cfg = required();
  const { size } = await fsp.stat(file);
  if (size <= multipartThreshold) {
    if (!size) return putBuffer(key, Buffer.alloc(0), type);
    await call(cfg, { method: 'PUT', key, file: { path: file, start: 0, end: size - 1 }, headers: { 'content-type': type }, timeout: 300000 }, 'put');
    return;
  }
  const created = await call(cfg, { method: 'POST', key, query: { uploads: '' }, headers: { 'content-type': type } }, 'create_multipart');
  const uploadId = xmlText(/<UploadId>([^<]+)<\/UploadId>/.exec(created.body.toString('utf8'))?.[1] || '');
  if (!uploadId) throw Object.assign(new Error('r2_create_multipart_failed'), { code: 'r2_failed' });
  try {
    const partSize = Math.max(64 * MiB, Math.ceil(size / 9000 / MiB) * MiB);
    const count = Math.ceil(size / partSize), etags = new Array(count);
    let next = 0;
    const worker = async () => {
      while (next < count) {
        const index = next++, start = index * partSize, end = Math.min(size, start + partSize) - 1;
        const response = await call(cfg, { method: 'PUT', key, query: { partNumber: index + 1, uploadId }, file: { path: file, start, end }, timeout: 300000 }, 'upload_part');
        etags[index] = response.headers.etag;
      }
    };
    await Promise.all(Array.from({ length: Math.min(partConcurrency, count) }, worker));
    const body = Buffer.from('<CompleteMultipartUpload>' + etags.map((etag, index) => '<Part><PartNumber>' + (index + 1) + '</PartNumber><ETag>' + xmlEscape(etag) + '</ETag></Part>').join('') + '</CompleteMultipartUpload>');
    const done = await call(cfg, { method: 'POST', key, query: { uploadId }, body, headers: { 'content-type': 'application/xml' }, timeout: 300000 }, 'complete_multipart');
    if (/<Error>/.test(done.body.toString('utf8'))) throw failure({ status: 500, body: done.body }, 'complete_multipart');
  } catch (error) {
    await call(cfg, { method: 'DELETE', key, query: { uploadId } }, 'abort_multipart', [200, 204, 404]).catch(() => {});
    throw error;
  }
}

async function list(prefix) {
  const cfg = required();
  const objects = [];
  let token = '';
  do {
    const query = { 'list-type': 2, prefix, ...(token ? { 'continuation-token': token } : {}) };
    const xml = (await call(cfg, { method: 'GET', query }, 'list')).body.toString('utf8');
    for (const [, entry] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      objects.push({ key: xmlText(/<Key>([\s\S]*?)<\/Key>/.exec(entry)?.[1] || ''), size: Number(/<Size>(\d+)<\/Size>/.exec(entry)?.[1]) || 0 });
    }
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? xmlText(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] || '') : '';
  } while (token);
  return objects;
}

async function remove(key) {
  const cfg = required();
  await call(cfg, { method: 'DELETE', key }, 'delete', [200, 204, 404]);
}

// Deletes every object under a prefix, 1000 per request
async function removePrefix(prefix) {
  const cfg = required();
  if (!prefix || !prefix.startsWith(cfg.prefix) || prefix === cfg.prefix) throw new Error('Refusing to delete outside one video folder');
  const objects = await list(prefix);
  for (let index = 0; index < objects.length; index += 1000) {
    const batch = objects.slice(index, index + 1000);
    const body = Buffer.from('<Delete><Quiet>true</Quiet>' + batch.map(object => '<Object><Key>' + xmlEscape(object.key) + '</Key></Object>').join('') + '</Delete>');
    await call(cfg, { method: 'POST', query: { delete: '' }, body, headers: { 'content-type': 'application/xml', 'content-md5': crypto.createHash('md5').update(body).digest('base64') } }, 'delete_objects');
  }
  return objects.length;
}

// ------------------------------------------------------------------ the bucket (npm run svp:r2:setup)
// 'ok', 'missing', or 'forbidden' (the token can't use this bucket)
async function bucketStatus() {
  const response = await call(required(), { method: 'HEAD' }, 'head_bucket', [200, 403, 404]);
  return response.status === 200 ? 'ok' : response.status === 404 ? 'missing' : 'forbidden';
}
// Needs a token with Admin Read & Write
async function createBucket() {
  await call(required(), { method: 'PUT' }, 'create_bucket', [200]);
}
// [{ origins, methods, headers, expose, maxAge }]
async function getCors() {
  const response = await call(required(), { method: 'GET', query: { cors: '' } }, 'get_cors', [200, 404]);
  if (response.status === 404) return [];
  const all = (xml, tag) => [...xml.matchAll(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>', 'g'))].map(match => xmlText(match[1]));
  return [...response.body.toString('utf8').matchAll(/<CORSRule>([\s\S]*?)<\/CORSRule>/g)].map(([, rule]) => ({
    origins: all(rule, 'AllowedOrigin'), methods: all(rule, 'AllowedMethod'), headers: all(rule, 'AllowedHeader'),
    expose: all(rule, 'ExposeHeader'), maxAge: Number(all(rule, 'MaxAgeSeconds')[0]) || 0,
  }));
}
async function putCors(rules) {
  const tags = (tag, values) => values.map(value => '<' + tag + '>' + xmlEscape(value) + '</' + tag + '>').join('');
  const body = Buffer.from('<CORSConfiguration>' + rules.map(rule => '<CORSRule>' + tags('AllowedOrigin', rule.origins) + tags('AllowedMethod', rule.methods) +
    tags('AllowedHeader', rule.headers || []) + tags('ExposeHeader', rule.expose || []) + (rule.maxAge ? '<MaxAgeSeconds>' + rule.maxAge + '</MaxAgeSeconds>' : '') + '</CORSRule>').join('') + '</CORSConfiguration>');
  await call(required(), { method: 'PUT', query: { cors: '' }, body, headers: { 'content-type': 'application/xml', 'content-md5': crypto.createHash('md5').update(body).digest('base64') } }, 'put_cors');
}

// Signed GET URL. type/disposition override the response's Content-Type / Content-Disposition.
function presign(key, { expires = 3600, type, disposition } = {}) {
  const cfg = required();
  const pathname = objectPath(cfg, key), query = {};
  if (type) query['response-content-type'] = type;
  if (disposition) query['response-content-disposition'] = disposition;
  query['response-cache-control'] = 'private, max-age=' + Math.min(expires, 3600);
  const search = presignQuery({ host: cfg.endpoint.host, pathname, query, accessKeyId: cfg.accessKeyId, secret: cfg.secret, region: cfg.region, expires });
  return cfg.endpoint.protocol + '//' + cfg.endpoint.host + pathname + '?' + search;
}

// On Cloudflare the bucket is a Workers binding (svp-r2-binding.js): useBinding() sends every call there instead
let bound = null;
function useBinding(implementation) { bound = implementation; }
const routed = (name, local) => (...args) => (bound ? bound[name] : local)(...args);
module.exports = {
  useBinding, bound: () => bound,
  config: routed('config', config), configured: routed('configured', configured), head: routed('head', head), get: routed('get', get),
  getStream: routed('getStream', getStream), download: routed('download', download), putBuffer: routed('putBuffer', putBuffer),
  putFile: routed('putFile', putFile), list: routed('list', list), remove: routed('remove', remove), removePrefix: routed('removePrefix', removePrefix),
  presign: routed('presign', presign),
  bucketStatus, createBucket, getCors, putCors, signHeaders, presignQuery, canonicalQuery, encode,
};
