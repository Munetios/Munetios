'use strict';
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
(async () => {
  const app = express();
  app.get('/supervidplayer/settings', (_, res) => res.sendFile(path.resolve(__dirname, '../supervidplayer/index.html')));
  app.use('/api', (_, res) => res.json({}));
  app.use(express.static(path.resolve(__dirname, '..')));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = process.env.SVP_MIC_ORIGIN || 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', error => { errors.push(error.message); console.error(error.stack); });
    await page.addInitScript(() => {
      window.__micStarts = [];
      const create = AudioContext.prototype.createBufferSource;
      AudioContext.prototype.createBufferSource = function (...args) {
        const source = create.apply(this, args), start = source.start;
        source.start = function (when, ...rest) {
          window.__micStarts.push({ length: source.buffer?.length, when, at: performance.now() });
          return start.call(this, when, ...rest);
        };
        return source;
      };
      window.SpeechRecognition = class {
        start() { queueMicrotask(() => this.onstart?.()); }
        stop() { this.onend?.(); }
        abort() {}
      };
    });
    await page.goto(origin + '/supervidplayer/settings#advanced');
    console.log('Loaded settings');
    await page.waitForFunction(() => window.SVPMicSounds && window.SVPOverlays);
    await page.evaluate(async () => { await SVPMicSounds.ready; await SVPOverlays.ready; await SVPSettings.ready; });
    await page.evaluate(() => { for (const modal of document.querySelectorAll('.mu-modal:not([hidden])')) MunetiosUI.closeModal(modal); });
    console.log('Sounds and overlays ready');
    await page.evaluate(() => {
      const original = window.playDefaultMicSound;
      window.__defaultCues = [];
      window.playDefaultMicSound = cue => { __defaultCues.push(cue); return original?.(cue); };
    });
    await page.locator('[data-svp-voice-open]').first().click();
    await page.locator('[data-svp-voice-stop]').click();
    await page.waitForFunction(() => __defaultCues.some(cue => Array.isArray(cue)));
    const defaults = await page.evaluate(() => __defaultCues.filter(Array.isArray));
    assert.deepEqual(defaults, [['stop', 'denied']]);
    console.log('PASS Stop schedules Stop + Denied together exactly once with synchronous recognition end');
    await page.evaluate(async () => {
      function wave(seconds, frequency) {
        const rate = 44100, samples = Math.round(seconds * rate), bytes = new ArrayBuffer(44 + samples * 2), d = new DataView(bytes);
        const text = (offset, value) => [...value].forEach((c, i) => d.setUint8(offset + i, c.charCodeAt(0)));
        text(0, 'RIFF'); d.setUint32(4, 36 + samples * 2, true); text(8, 'WAVE'); text(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); text(36, 'data'); d.setUint32(40, samples * 2, true);
        for (let i = 0; i < samples; i++) d.setInt16(44 + i * 2, Math.sin(i * frequency * 2 * Math.PI / rate) * 2000, true);
        return new File([bytes], frequency + '.wav', { type: 'audio/wav' });
      }
      await SVPMicSounds.set('start', wave(0.8, 220));
      await SVPMicSounds.set('stop', wave(0.3, 440));
      await SVPMicSounds.set('stopSecond', wave(0.45, 660));
      __micStarts.length = 0;
      void SVPMicSounds.play('start');
      await new Promise(resolve => setTimeout(resolve, 25));
      window.__stopRequested = performance.now();
      await SVPMicSounds.play('stop');
    });
    const timing = await page.evaluate(() => ({ requested: __stopRequested, starts: __micStarts.filter(item => [13230, 19845].includes(item.length)) }));
    assert.equal(timing.starts.length, 2);
    assert.equal(timing.starts[0].when, timing.starts[1].when);
    assert.ok(timing.starts.every(item => item.at - timing.requested < 100));
    console.log('PASS both custom Stop files share one audio start time and bypass a playing custom Start file');
    await page.reload();
    await page.evaluate(async () => { await SVPMicSounds.ready; });
    assert.equal(await page.evaluate(() => SVPMicSounds.info('stopSecond').name), '660.wav');
    const advanced = page.locator('[data-setting="micSound.stopSecond"]');
    if (!await advanced.count()) {
      const tab = page.locator('[data-settings-tab="advanced"], [data-tab="advanced"], a[href*="advanced"]');
      if (await tab.count()) await tab.first().click();
    }
    await page.locator('[data-setting="micSound.stop"] input[type=file]').waitFor({ state: 'attached' });
    await page.locator('[data-setting="micSound.stopSecond"] input[type=file]').waitFor({ state: 'attached' });
    assert.deepEqual(errors, []);
    console.log('PASS two Stop file pickers and independent persistent custom files');
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
