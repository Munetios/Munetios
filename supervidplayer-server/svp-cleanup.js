'use strict';
// Automatic cleanup: failed videos and duplicate uploads are deleted 7 days later.
//   failed     7 days after the video failed (failedAt; older videos without it count from their last change).
//              Retrying processing clears the failure, so a video that is being retried is not deleted.
//   Never an edited video (editOriginal): if reprocessing an edit fails, the creator's original is still there.
//   duplicate  7 days after it was uploaded, when the creator chose "Upload anyway" for a file the channel
//              already had (duplicateOf). If the original video is deleted first, the copy is kept.
// Studio and the upload screens show the date (deletesAt) so creators know before it happens.
// It runs where the processing worker runs (that machine holds the media files): every hour, and once at start.
const fs = require('node:fs/promises');
const path = require('node:path');
const { uploadDirectory, removeVideoMedia } = require('./svp-media');

const CLEANUP_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;
const INTERVAL = 60 * 60 * 1000;

// When the video will be deleted (ISO string), or null when it is kept
function deletesAt(video) {
  if (!video || video.editOriginal) return null;
  const from = video.status === 'failed' ? (video.failedAt || video.updatedAt || video.createdAt)
    : video.duplicateOf ? video.createdAt : null;
  const time = Date.parse(from);
  return Number.isFinite(time) ? new Date(time + CLEANUP_DAYS * DAY).toISOString() : null;
}

// Removes a video with everything stored for it: its records, media files and the uploaded source file
async function deleteVideo(store, value) {
  await store.transaction(async connection => {
    await store.remove('video', value.id, connection);
    await connection.execute("DELETE FROM munetios_svp_records WHERE parent_id=? AND kind IN ('captions','caption-version','video-comment','svp-job','view','reaction')", [String(value.id)]);
    await store.remove('safety-classification', value.id, connection);
    await store.remove('copyright-fingerprint', value.id, connection);
  });
  // Copyright fingerprints, index entries and every match the video is part of
  await require('./svp-copyright-match').forgetVideo(store, value).catch(error => console.error('SuperVidPlayer could not remove a video\'s copyright matches:', error.code || error.message));
  await removeVideoMedia(value.id).catch(error => console.error('SuperVidPlayer could not remove a video\'s media files:', error.code || 'remove_failed'));
  const source = value.metadata?.sourceUploadId;
  if (/^[a-f0-9-]+$/i.test(source || '')) await fs.rm(path.join(uploadDirectory, source + '.part'), { force: true }).catch(() => {});
}

// Temporary copies downloaded from R2 for a job (svp-media.js localCopy) that a crash left behind
async function sweepRestores(now = Date.now()) {
  let removed = 0;
  for (const name of await fs.readdir(uploadDirectory).catch(() => [])) {
    if (!name.startsWith('restore-')) continue;
    const target = path.join(uploadDirectory, name), stat = await fs.stat(target).catch(() => null);
    if (stat && now - stat.mtimeMs > DAY) { await fs.rm(target, { recursive: true, force: true }).catch(() => {}); removed++; }
  }
  return removed;
}

async function sweep(store, now = Date.now()) {
  await sweepRestores(now);
  const [rows] = await store.db.execute("SELECT id FROM munetios_svp_records WHERE kind='video' AND (JSON_UNQUOTE(JSON_EXTRACT(document,'$.status'))='failed' OR JSON_TYPE(JSON_EXTRACT(document,'$.duplicateOf')) IN ('STRING','INTEGER'))");
  let deleted = 0;
  for (const { id } of rows) {
    // Read again: the video may have been retried, published or deleted since the query
    const video = await store.get('video', id);
    if (!video) continue;
    if (video.status !== 'failed' && video.duplicateOf && !(await store.get('video', video.duplicateOf))) {
      // The original is gone, so this copy is the only one left: it stays
      await store.change('video', video.id, document => { delete document.duplicateOf; }).catch(() => {});
      continue;
    }
    const when = Date.parse(deletesAt(video));
    if (!(when <= now)) continue;
    try { await deleteVideo(store, video); deleted++; }
    catch (error) { console.error('SuperVidPlayer cleanup could not delete a video:', error.code || 'delete_failed'); }
  }
  return deleted;
}

function startCleanup(store) {
  let stopped = false, timer = null;
  const run = async () => {
    if (stopped) return;
    try { await sweep(store); }
    catch (error) { console.error('SuperVidPlayer cleanup unavailable:', error.code || 'cleanup_failed'); }
    if (!stopped) { timer = setTimeout(run, INTERVAL); timer.unref?.(); }
  };
  Promise.resolve(store.ready?.()).then(run, () => {});
  return { stop() { stopped = true; clearTimeout(timer); } };
}

module.exports = { CLEANUP_DAYS, deletesAt, deleteVideo, sweep, sweepRestores, startCleanup };
