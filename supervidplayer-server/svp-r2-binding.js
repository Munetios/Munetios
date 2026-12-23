'use strict';
// R2 through a Workers binding (env.SVP_MEDIA), for SuperVidPlayer on Cloudflare: the same functions and results as
// svp-r2.js (head, get, getStream, putBuffer, list, remove, removePrefix), with no access keys. svp-r2.useBinding()
// switches to it. Media is always proxied through the Worker there (delivery 'proxy'), so presign() isn't offered,
// and nothing here touches a disk (download/putFile throw).
const { Readable } = require('node:stream');

function createBindingR2(bucket, { prefix = 'videos/', name = 'supervidplayer-media' } = {}) {
  const folder = String(prefix).replace(/^\/+/, '');
  const cfg = { endpoint: new URL('https://r2-binding.invalid'), bucket: name, region: 'auto', prefix: folder && !folder.endsWith('/') ? folder + '/' : folder, delivery: 'proxy', binding: true };
  const unavailable = what => () => { throw Object.assign(new Error(what + ' is not available on Workers'), { code: 'r2_binding_unsupported' }); };

  // "bytes=a-b", "bytes=a-" or "bytes=-n" against the object's size: { offset, length } or 'invalid'
  function byteRange(header, size) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
    if (!match || (!match[1] && !match[2])) return null;
    let start, end;
    if (!match[1]) { const tail = Number(match[2]); if (!tail) return 'invalid'; start = Math.max(0, size - tail); end = size - 1; }
    else { start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1; }
    if (start >= size || end < start) return 'invalid';
    return { offset: start, length: end - start + 1 };
  }

  // A stream shaped like the http.IncomingMessage svp-r2.getStream resolves with (statusCode, headers, resume/destroy)
  function response(statusCode, headers, body) {
    const stream = body ? Readable.fromWeb(body) : Readable.from([]);
    stream.statusCode = statusCode; stream.headers = headers;
    return stream;
  }

  const api = {
    config: () => cfg,
    configured: () => true,
    async head(key) {
      const object = await bucket.head(key);
      return object ? { size: object.size, etag: object.httpEtag || null, type: object.httpMetadata?.contentType || null } : null;
    },
    async get(key) {
      const object = await bucket.get(key);
      return object ? Buffer.from(await object.arrayBuffer()) : null;
    },
    // Part of an object as a Buffer (null when the object is missing): jobs read large files in pieces this way
    async getRange(key, offset, length) {
      const object = await bucket.get(key, { range: { offset, length } });
      return object ? Buffer.from(await object.arrayBuffer()) : null;
    },
    async getStream(key, rangeHeader) {
      const info = await bucket.head(key);
      if (!info) return response(404, {}, null);
      const range = rangeHeader ? byteRange(rangeHeader, info.size) : null;
      if (range === 'invalid') return response(416, { 'content-range': 'bytes */' + info.size }, null);
      const object = await bucket.get(key, range ? { range } : {});
      if (!object) return response(404, {}, null);
      const headers = { 'accept-ranges': 'bytes', etag: object.httpEtag, 'last-modified': object.uploaded?.toUTCString?.() };
      if (range) {
        headers['content-length'] = String(range.length);
        headers['content-range'] = 'bytes ' + range.offset + '-' + (range.offset + range.length - 1) + '/' + info.size;
        return response(206, headers, object.body);
      }
      headers['content-length'] = String(info.size);
      return response(200, headers, object.body);
    },
    async putBuffer(key, data, type = 'application/octet-stream') {
      await bucket.put(key, data, { httpMetadata: { contentType: type } });
    },
    // A stream or ReadableStream of known length straight into R2 (uploads that pass through the Worker)
    async putStream(key, body, type = 'application/octet-stream') {
      await bucket.put(key, body, { httpMetadata: { contentType: type } });
    },
    async list(listPrefix) {
      const objects = [];
      let cursor;
      do {
        const page = await bucket.list({ prefix: listPrefix, cursor });
        for (const object of page.objects) objects.push({ key: object.key, size: object.size });
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return objects;
    },
    async remove(key) { await bucket.delete(key); },
    async removePrefix(target) {
      if (!target || !target.startsWith(cfg.prefix) || target === cfg.prefix) throw new Error('Refusing to delete outside one video folder');
      const keys = (await api.list(target)).map(object => object.key);
      for (let index = 0; index < keys.length; index += 1000) await bucket.delete(keys.slice(index, index + 1000));
    },
    // Multipart uploads (large files the browser sends in parts through the Worker)
    createMultipart: (key, type) => bucket.createMultipartUpload(key, { httpMetadata: { contentType: type } }),
    resumeMultipart: (key, uploadId) => bucket.resumeMultipartUpload(key, uploadId),
    presign: unavailable('presign'),
    download: unavailable('download'),
    putFile: unavailable('putFile'),
  };
  return api;
}

module.exports = { createBindingR2 };
