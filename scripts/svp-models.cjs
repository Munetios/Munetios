#!/usr/bin/env node
'use strict';
// Puts SuperVidPlayer's local AI models on this server ahead of time, so no viewer or upload waits for a download:
// Auto-translate (M2M-100 plus Opus-MT pairs), captions (Whisper), sound events, and SafeVideo frame checks.
// Run it when you deploy a server (and again after changing an SVP_*_MODEL setting).
//
//   npm run svp:models                    download and test-load every configured model
//   npm run svp:models -- translation     only the listed models (translation, translationPairs, captionSpeech, speech,
//                                         audioEvents, frames)
//   npm run svp:models:check              list what's missing without downloading (exit code 1 when something is)
//
// Weights go to SVP_MODEL_DIR (default supervidplayer-server/data/models). Models set to "off" are skipped.
require('dotenv').config({ quiet: true });
process.env.SVP_ALLOW_MODEL_DOWNLOAD = '1';
const fs = require('node:fs');
const path = require('node:path');
const models = require('../supervidplayer-server/svp-models');

const args = process.argv.slice(2);
const check = args.includes('--check');
const names = args.filter(arg => !arg.startsWith('--'));
const unknown = names.filter(name => !models.models.includes(name));
if (unknown.length) {
  console.error('Unknown model: ' + unknown.join(', ') + '. Use: ' + models.models.join(', '));
  process.exit(2);
}
const wanted = names.length ? names : models.models;

function size(folder) {
  let total = 0;
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    total += entry.isDirectory() ? size(full) : fs.statSync(full).size;
  }
  return total;
}
const megabytes = bytes => Math.round(bytes / 1024 / 1024) + ' MB';

(async () => {
  console.log('SuperVidPlayer models in ' + models.modelDirectory);
  if (check) {
    const missing = models.missing().filter(item => wanted.includes(item.name));
    for (const name of wanted) {
      const gone = missing.find(item => item.name === name);
      console.log((gone ? 'missing  ' : 'ready    ') + name + (gone ? '  ' + gone.id : ''));
    }
    if (missing.length) console.log('\nRun npm run svp:models to download them.');
    process.exit(missing.length ? 1 : 0);
  }
  let failed = 0;
  for (const name of wanted) {
    const started = Date.now();
    process.stdout.write(name + ' … ');
    try {
      const result = await models.prepare(name);
      if (result.state === 'off') { console.log('off (skipped)'); continue; }
      const label = result.ids.length === 1 ? result.ids[0] : result.ids.length + ' models';
      console.log('ready  ' + label + '  ' + megabytes(result.paths.reduce((sum, folder) => sum + size(folder), 0)) + '  ' + ((Date.now() - started) / 1000).toFixed(1) + ' s');
    } catch (error) {
      failed++;
      console.log('failed  ' + (error.message || error));
    }
  }
  process.exit(failed ? 1 : 0);
})();
