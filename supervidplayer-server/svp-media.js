'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const r2 = require('./svp-r2');
const { parse: parseCaptions } = require('../supervidplayer/svp-captions');
const { fixBrandCues } = require('./svp-brand-words');

// No __dirname in a Cloudflare Worker bundle: the folder is only a default there (nothing is written to disk)
const here = typeof __dirname === 'string' ? __dirname : '/supervidplayer-server';
const mediaDirectory = path.resolve(process.env.SVP_MEDIA_DIR || path.join(here, 'data', 'media'));
const uploadDirectory = path.join(mediaDirectory, '.uploads');
const ffmpeg = () => process.env.FFMPEG_PATH || 'ffmpeg';
const ffprobe = () => process.env.FFPROBE_PATH || 'ffprobe';
const uploadInputArgs = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,mpegvideo,m4v'];

function notFound() { return Object.assign(new Error('not_found'), { code: 'not_found', status: 404 }); }
function filePath(id, file) {
  if (!/^[a-z0-9-]+$/i.test(String(id)) || !/^[a-z0-9._/-]+$/i.test(file) || file.split('/').some(part => !part || part === '.' || part === '..')) throw notFound();
  const root = path.join(mediaDirectory, String(id)), target = path.resolve(root, file);
  if (!target.startsWith(root + path.sep)) throw notFound();
  return target;
}
async function removeVideoMedia(id) {
  const root = path.dirname(filePath(id, 'download.mp4'));
  if (!root.startsWith(mediaDirectory + path.sep)) throw new Error('Invalid video media path');
  await fs.rm(root, { recursive: true, force: true });
  if (r2.configured()) await r2.removePrefix(r2.config().prefix + id + '/');
}

// ------------------------------------------------------------------ R2 storage (svp-r2.js)
// With R2 configured, the local media folder is only a working area: processing writes there, then each video's
// folder is uploaded to R2 (key <prefix><id>/<file>) and removed (offload). Reads check the local folder first and
// R2 second, so videos keep working while they process, after they are offloaded, and on servers without R2.
// FFmpeg inputs that live only in R2 are downloaded to a temporary copy (localCopy / localFolder).
//
// Bucket CORS rule for SVP_R2_DELIVERY=redirect (players and offline downloads fetch the signed URLs):
//   [{ "AllowedOrigins": ["https://<your site>"], "AllowedMethods": ["GET", "HEAD"],
//      "AllowedHeaders": ["Range"], "ExposeHeaders": ["Content-Length", "Content-Range", "ETag"], "MaxAgeSeconds": 3600 }]
const remote = () => r2.configured();
const mediaKey = (id, file) => { filePath(id, file); return r2.config().prefix + id + '/' + file; };
const contentTypes = { '.vtt': 'text/vtt', '.m4s': 'video/iso.segment', '.m3u8': 'application/vnd.apple.mpegurl', '.json': 'application/json', '.mp4': 'video/mp4', '.webm': 'video/webm', '.wav': 'audio/wav', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };
const contentType = file => contentTypes[path.extname(file).toLowerCase()] || 'application/octet-stream';
const missing = () => Object.assign(new Error('not_found'), { code: 'ENOENT' });

// { size, path } for a local file, { size } for one only in R2, or null
async function statMedia(id, file) {
  const local = filePath(id, file);
  const stat = await fs.stat(local).catch(() => null);
  if (stat?.isFile()) return { size: stat.size, path: local };
  if (!remote()) return null;
  const object = await r2.head(mediaKey(id, file));
  return object ? { size: object.size } : null;
}

// Small files (manifests, storyboards, waveforms, hashes, captions). Throws code ENOENT when missing.
async function readMedia(id, file, encoding) {
  try { return await fs.readFile(filePath(id, file), encoding); }
  catch (error) {
    if (error.code !== 'ENOENT' || !remote()) throw error;
    const bytes = await r2.get(mediaKey(id, file));
    if (!bytes) throw missing();
    return encoding ? bytes.toString(encoding) : bytes;
  }
}

// Writes one file straight to R2 (or to disk without R2). For request handlers, which must not touch a
// folder a processing job may be using.
async function saveMedia(id, file, data) {
  if (remote()) { await r2.putBuffer(mediaKey(id, file), data, contentType(file)); await fs.rm(filePath(id, file), { force: true }).catch(() => {}); return; }
  await fs.mkdir(path.dirname(filePath(id, file)), { recursive: true });
  await fs.writeFile(filePath(id, file), data);
}

async function removeMedia(id, file) {
  await fs.rm(filePath(id, file), { force: true }).catch(() => {});
  if (remote()) await r2.remove(mediaKey(id, file));
}

// A local path for an FFmpeg input: the media file itself, or a temporary download from R2. Call release() after.
async function localCopy(id, file) {
  const local = filePath(id, file);
  if ((await fs.stat(local).catch(() => null))?.isFile() || !remote()) return { path: local, release: async () => {} };
  await fs.mkdir(uploadDirectory, { recursive: true });
  const temporary = path.join(uploadDirectory, 'restore-' + randomUUID() + '-' + path.basename(file));
  if (!(await r2.download(mediaKey(id, file), temporary))) throw missing();
  return { path: temporary, release: () => fs.rm(temporary, { force: true }).catch(() => {}) };
}

// The same for a folder (an HLS rendition: index.m3u8, init.mp4 and its segments)
async function localFolder(id, folder) {
  const local = path.dirname(filePath(id, folder + '/index.m3u8'));
  if ((await fs.stat(path.join(local, 'index.m3u8')).catch(() => null))?.isFile() || !remote()) return { path: local, release: async () => {} };
  await fs.mkdir(uploadDirectory, { recursive: true });
  const temporary = path.join(uploadDirectory, 'restore-' + randomUUID());
  await fs.mkdir(temporary);
  try {
    const prefix = mediaKey(id, folder + '/index.m3u8').replace(/index\.m3u8$/, '');
    const objects = (await r2.list(prefix)).filter(object => /^[a-z0-9._-]+$/i.test(object.key.slice(prefix.length)));
    if (!objects.some(object => object.key.endsWith('/index.m3u8'))) throw missing();
    for (const object of objects) await r2.download(object.key, path.join(temporary, object.key.slice(prefix.length)));
  } catch (error) { await fs.rm(temporary, { recursive: true, force: true }).catch(() => {}); throw error; }
  return { path: temporary, release: () => fs.rm(temporary, { recursive: true, force: true }).catch(() => {}) };
}

// Uploads every finished file in a video's local folder to R2, then removes the folder. Returns the number of
// files uploaded (0 without R2 or without a local folder). Unfinished files (.part) are left alone.
async function offload(id) {
  if (!remote()) return 0;
  const root = path.dirname(filePath(id, 'download.mp4'));
  const files = [];
  const walk = async (directory, relative) => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true }).catch(() => [])) {
      const name = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory()) await walk(path.join(directory, entry.name), name);
      else if (entry.isFile() && !/\.(?:part|trim)$/.test(entry.name)) files.push(name);
    }
  };
  await walk(root, '');
  if (!files.length) return 0;
  for (const file of files) await r2.putFile(mediaKey(id, file), path.join(root, ...file.split('/')), contentType(file));
  for (const file of files) await fs.rm(path.join(root, ...file.split('/')), { force: true });
  await removeEmptyFolders(root);
  return files.length;
}
async function removeEmptyFolders(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true }).catch(() => [])) if (entry.isDirectory()) await removeEmptyFolders(path.join(directory, entry.name));
  await fs.rmdir(directory).catch(() => {});
}

// Removes a video's files except the ones keep(name) accepts (name is the path inside the video's folder), on disk
// and in R2. Used when an edit replaces every output but the kept original and custom thumbnails.
async function clearVideoMedia(id, keep = () => false) {
  const root = path.dirname(filePath(id, 'download.mp4'));
  const walk = async (directory, relative) => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true }).catch(() => [])) {
      const name = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory()) await walk(path.join(directory, entry.name), name);
      else if (!keep(name)) await fs.rm(path.join(directory, entry.name), { force: true });
    }
  };
  await walk(root, '');
  await removeEmptyFolders(root);
  if (!remote()) return;
  const prefix = r2.config().prefix + id + '/';
  for (const object of await r2.list(prefix)) if (!keep(object.key.slice(prefix.length))) await r2.remove(object.key);
}

// Serves a file that is only in R2: a signed redirect (default) or a proxied stream
async function deliverRemote(req, res, id, file, { disposition } = {}) {
  const key = mediaKey(id, file), cfg = r2.config();
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
  if (cfg.delivery === 'redirect') return res.redirect(302, r2.presign(key, { expires: 3600, type: contentType(file), disposition }));
  const upstream = await r2.getStream(key, req.headers.range);
  if (![200, 206].includes(upstream.statusCode)) {
    upstream.resume();
    if (upstream.statusCode === 416) return res.status(416).end();
    throw Object.assign(new Error('not_found'), { code: 'not_found', status: 404 });
  }
  res.status(upstream.statusCode).type(contentType(file));
  for (const name of ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) if (upstream.headers[name]) res.set(name, upstream.headers[name]);
  if (disposition) res.set('Content-Disposition', disposition);
  if (req.method === 'HEAD') { upstream.destroy(); return res.end(); }
  await require('node:stream/promises').pipeline(upstream, res).catch(() => {});
}

// Content-Disposition for a download name (ASCII fallback plus RFC 5987 UTF-8 name)
function attachmentHeader(name) {
  const ascii = String(name).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return 'attachment; filename="' + ascii + '"; filename*=UTF-8\'\'' + encodeURIComponent(name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
}
const mediaUrl = (id, file) => '/api/supervidplayer/media/' + id + '/' + file;
const trackId = (videoId, language, kind) => `${videoId}:${language}:${kind === 'auto' ? 'auto' : 'manual'}`;

async function readTrack(store, video, language, kind, connection) {
  const id = trackId(video.id, language, kind);
  const record = await store.get('captions', id, connection);
  // Automatic tracks get brand names fixed on read, so captions made before the fix are right too
  if (record) return record.kind === 'auto' || kind === 'auto' ? { ...record, cues: fixBrandCues(record.cues) } : record;
  const saved = (video.captions || []).find(track => track.language === language && track.kind === kind);
  if (!saved) return null;
  const filename = 'captions-' + language + '-' + kind + '.vtt';
  try {
    const { cues } = parseCaptions(filename, await readMedia(video.id, filename, 'utf8'));
    return { ...saved, id, cues: kind === 'auto' ? fixBrandCues(cues) : cues };
  } catch { return null; }
}

module.exports = { mediaDirectory, uploadDirectory, filePath, removeVideoMedia, mediaUrl, ffmpeg, ffprobe, uploadInputArgs, trackId, readTrack, remote, mediaKey, contentType, statMedia, readMedia, saveMedia, removeMedia, localCopy, localFolder, offload, deliverRemote, attachmentHeader, clearVideoMedia };
