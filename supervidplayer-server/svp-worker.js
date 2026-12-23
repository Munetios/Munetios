'use strict';
// Standalone SuperVidPlayer processing worker: transcoding, captions (local Whisper + sound events),
// SafeVideo scans, storyboards, waveforms and MP4 exports. Run it on a machine with FFmpeg, the local models
// and access to the same database and SVP_MEDIA_DIR:
//   SVP_PROCESSING=off on web servers, then: node supervidplayer-server/svp-worker.js
require('dotenv').config({ quiet: true });
const mysql = require('mysql2/promise');
const { SuperVidPlayerStore } = require('./supervidplayer-store');
const { startWorker } = require('./svp-jobs');
const { createHandlers } = require('./svp-processing');

const pool = mysql.createPool({ host: process.env.MYSQL_HOST, port: Number(process.env.MYSQL_PORT) || 3306, user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD, database: process.env.MYSQL_DATABASE, connectionLimit: 4 });
const store = new SuperVidPlayerStore(pool);
const worker = startWorker(store, createHandlers(store));
// Auto-translate's model goes into memory now, not on the first viewer's request
require('./svp-models').warmAtStart();
// Failed videos and duplicate uploads are deleted after 7 days
const cleanup = require('./svp-cleanup').startCleanup(store);
console.log('SuperVidPlayer processing worker started');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { worker.stop(); cleanup.stop(); pool.end().finally(() => process.exit(0)); });
