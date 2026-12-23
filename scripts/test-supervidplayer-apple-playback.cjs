'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { chromium } = require(require.resolve('playwright', { paths: [process.env.NODE_PATH || __dirname] }));
(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'svp-apple-'));
  const sample = path.join(directory, 'sample.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=purple:s=320x180:r=15', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-an', '-movflags', '+faststart', sample]);
  const app = express(); app.get('/sample.mp4', (_req, res) => res.sendFile(sample)); app.use(express.static(path.resolve(__dirname, '..')));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = process.env.SVP_APPLE_ORIGIN || 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const device of ['iPhone', 'iPad-desktop']) {
      const context = await browser.newContext({ viewport: { width: device === 'iPhone' ? 390 : 1024, height: 844 }, hasTouch: true, serviceWorkers: 'block', userAgent: device === 'iPhone' ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15' });
      await context.addInitScript(({ device }) => {
        Object.defineProperty(navigator, 'platform', { value: device === 'iPhone' ? 'iPhone' : 'MacIntel' });
        Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
        Object.defineProperty(HTMLMediaElement.prototype, 'remote', { configurable: true, get: () => undefined });
        HTMLMediaElement.prototype.webkitShowPlaybackTargetPicker = function () { window.pickerCalls = (window.pickerCalls || 0) + 1; window.pickerSource = this.src; window.pickerUserActivation = navigator.userActivation.isActive; };
        Object.defineProperty(HTMLMediaElement.prototype, 'webkitCurrentPlaybackTargetIsWireless', { configurable: true, get() { return Boolean(this.qaWireless); } });
        Element.prototype.requestFullscreen = undefined;
        Element.prototype.webkitRequestFullscreen = undefined;
        HTMLVideoElement.prototype.webkitEnterFullscreen = () => { throw new Error('Native video fullscreen lost custom controls'); };
      }, { device });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/api/**', route => route.fulfill({ json: { accountId: 'qa', settings: { historyChoiceMade: true }, account: null, accounts: [], channels: [], videos: [], posts: [], items: [], total: 0, nextCursor: null } }));
      if (process.env.SVP_APPLE_ORIGIN) await page.route('**/sample.mp4', route => route.fulfill({ path: sample, contentType: 'video/mp4' }));
      await page.goto(origin + '/supervidplayer/settings');
      await page.waitForFunction(() => window.SVPPlayer && window.SVPCaptions && window.SVPSettings?.isIdentityReady());
      await page.evaluate(async () => {
        const host = document.createElement('div'); host.id = 'apple-test'; document.body.append(host);
        window.applePlayer = new SVPPlayer(host);
        const source = location.origin + '/sample.mp4';
        await applePlayer.load({ video: { id: 'qa', title: 'Apple playback QA', visibility: 'public', durationSeconds: 30 }, source: { kind: 'progressive', url: source }, tracks: [{ language: 'en', kind: 'manual', cues: [{ start: 0, end: 30, text: 'Visible fullscreen captions' }] }], defaultCaptions: true, castUrl: source });
        applePlayer.renderer.frame();
        window.originalControls = applePlayer.controls;
        window.originalCaptions = applePlayer.layer;
      });
      const player = page.locator('#apple-test');
      await page.evaluate(() => applePlayer.toggleFullscreen());
      await player.locator('[data-control=fullscreen]').waitFor();
      assert.equal(await player.evaluate(node => node.classList.contains('is-page-fullscreen')), true);
      assert.equal(await page.evaluate(() => applePlayer.controls === originalControls && applePlayer.layer === originalCaptions), true);
      assert.equal(await player.locator('[data-control=play]').isVisible(), true);
      assert.match(await player.locator('.svp-cap-layer').innerText(), /Visible fullscreen captions/);
      assert.equal(await player.locator('[data-control=cast] icon').getAttribute('name'), 'airplay');
      assert.equal(await player.locator('[data-control=cast]').getAttribute('aria-label'), 'AirPlay');
      await player.locator('[data-control=cast]').click();
      assert.equal(await page.evaluate(() => pickerCalls), 1);
      assert.equal(await page.evaluate(() => pickerUserActivation), true);
      assert.match(await page.evaluate(() => pickerSource), /sample\.mp4$/);
      await page.evaluate(() => { applePlayer.media.qaWireless = true; applePlayer.media.dispatchEvent(new Event('webkitcurrentplaybacktargetiswirelesschanged')); });
      assert.equal(await player.locator('[data-control=cast]').getAttribute('aria-pressed'), 'true');
      await page.evaluate(() => applePlayer.cast());
      assert.equal(await page.evaluate(() => pickerCalls), 2);
      await page.evaluate(() => { applePlayer.media.qaWireless = false; applePlayer.media.dispatchEvent(new Event('webkitcurrentplaybacktargetiswirelesschanged')); applePlayer.toggleFullscreen(); });
      assert.equal(await player.evaluate(node => node.classList.contains('is-page-fullscreen')), false);
      assert.deepEqual(errors, []);
      console.log('PASS ' + device + ': shared fullscreen controls and captions, AirPlay icon, native picker without Remote Playback API and wireless status');
      await context.close();
    }
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); fs.unlinkSync(sample); fs.rmdirSync(directory); }
})().catch(error => { console.error(error); process.exitCode = 1; });
