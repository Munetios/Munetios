/*
 * The new SuperVidPlayer in real Chrome with "site data" blocked: every page opens, and what someone makes works until the page closes.
 *   node scripts/test-supervidplayer-new-blocked.cjs [address] [folder for a picture]
 * The address is http://localhost:3000 (node server.js) or https://supervidplayer.net. It changes nothing on the server.
 */
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium } = require(require.resolve('playwright', { paths: [path.resolve(__dirname, '..'), path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules')] }));
const S = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, ''), shots = process.argv[3], local = /localhost/.test(S);
const PAGES = ['', 'shorts/', 'explore/', 'followers/', 'history/', 'playlists/', 'watch-later/', 'downloads/', 'clips/', 'liked/', 'your-channel/', 'profile/', 'help/', 'report-history/', 'guidelines/', 'settings/', 'studio/', 'signin/', 'signup/', 'account/', 'search/?q=munet'];

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'svp-blocked-'));
  fs.mkdirSync(path.join(profile, 'Default'));
  fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ profile: { default_content_setting_values: { cookies: 2 } } }));
  const browser = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: { width: 1300, height: 900 }, locale: 'en-US', colorScheme: 'light', args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
  const wrong = [];
  const open = async (address) => {
    const page = await browser.newPage(); page.setDefaultTimeout(15000);
    page.on('pageerror', (error) => { if (!/\/supanotes\//.test(error.stack)) wrong.push(`${address}: ${error.message}`); });
    page.on('console', (message) => { if (message.type() === 'error' && /SecurityError|UnknownError|denied|storage/i.test(message.text())) wrong.push(`${address}: ${message.text().slice(0, 300)}`); });
    await page.goto(S + address); return page;
  };
  const base = '/supervidplayer-new/', failures = [];
  const test = async (name, run) => { try { await run(); console.log('PASS ' + name); } catch (error) { failures.push(name); console.log(`FAIL ${name}: ${error.message.slice(0, 500)}`); } };
  try {
    const { videos } = await (await fetch(S + '/api/supervidplayer/home')).json(), video = (videos.find((one) => one.qualities?.length && one.kind !== 'short') || videos[0]).id;
    await test('site data really is blocked, and every page opens', async () => {
      const todo = [...PAGES, 'watch?v=' + video]; let bad = '';
      await Promise.all([1, 2, 3, 4].map(async () => { while (todo.length) {
        const name = todo.shift(), page = await open(base + name); await page.waitForTimeout(2500);
        const is = await page.evaluate(() => ({ blocked: window.SVPStorage.blocked, text: document.querySelector('main')?.innerText || '' }));
        if (!is.blocked || /Couldn’t load|Failed to load/.test(is.text) || is.text.length < 30) bad += `\n${name || 'home'}: ${JSON.stringify(is).slice(0, 250)}`;
        await page.close();
      } })); assert.equal(bad, '');
    });
    await Promise.all([
      test('Home shows videos', async () => { const page = await open(base); await page.locator('[data-svp-page="home"] a.svp-result-open, a.svp-result-open').first().waitFor(); await page.close(); }),
      test('a playlist can be made, says it won’t be kept, and is still there on other pages', async () => {
        const page = await open(base + 'playlists/'); await page.getByText('this stays only until you close or reload the page').first().waitFor();
        await page.locator('[data-part="create"]').click(); const dialog = page.getByRole('dialog').last(); await dialog.getByRole('textbox').first().fill('Blocked test'); await dialog.getByRole('button', { name: /^(Create|Save)/ }).last().click();
        await page.locator('.mu-toast-stack').getByText('this stays only until').waitFor(); if (shots) await page.screenshot({ path: path.join(shots, 'blocked-playlists.png') });
        await page.evaluate(() => window.SVPPages.go('/supervidplayer-new/history')); await page.waitForURL(/history/); await page.evaluate(() => window.SVPPages.go('/supervidplayer-new/playlists')); await page.locator('main').getByText('Blocked test').first().waitFor(); await page.close();
      }),
      test('Downloads and sign-in say why', async () => {
        const page = await open(base + 'downloads/'); await page.getByText('videos can’t be downloaded here').waitFor(); assert.equal(await page.getByText('Check your internet connection').filter({ visible: true }).count(), 0); await page.close();
        const sign = await open(base + 'signin/'); await sign.getByText('you can’t stay signed in here').waitFor(); await sign.close();
      }),
      test('the language changes, and stays on other pages', async () => {
        const page = await open(base + 'settings/'); await page.waitForFunction(() => window.SVPLanguages); await page.evaluate(() => window.SVPLanguages.choose('fr-FR')); await page.waitForURL(/lang=fr-FR/); await page.waitForFunction(() => document.documentElement.lang === 'fr-FR');
        await page.evaluate(() => window.SVPPages.go('/supervidplayer-new/playlists')); await page.getByText('Votre navigateur bloque les données').first().waitFor(); await page.close();
      }),
      test('the theme changes', async () => { const page = await open(base); await page.evaluate(async () => { await window.SVPSettings.ready; await window.SVPSettings.save('theme', 'dark'); }); assert.equal(await page.evaluate(() => document.documentElement.dataset.muTheme), 'dark'); await page.close(); }),
      test('Classic opens by its address, reloads, and goes back', async () => {
        const page = await open('/classic'); const classic = () => assert.match(page.url(), /\/supervidplayer-classic\//);
        await page.waitForTimeout(3000); classic(); assert.ok((await page.locator('body').innerText()).length > 200); assert.equal(await page.getByText(/^(Couldn’t load|Failed to load)/).filter({ visible: true }).count(), 0); await page.reload(); await page.waitForTimeout(1500); classic();
        await page.evaluate(() => { location.href = '/supervidplayer-classic/settings'; }); await page.waitForTimeout(3000); classic(); await page.reload(); await page.waitForTimeout(1500); classic();
        await page.goto(S + '/classic/off'); await page.waitForURL(/supervidplayer-new/); await page.close();
      }),
    ]);
    if (!local) await test('a video plays', async () => { const page = await open(base + 'watch?v=' + video); await page.waitForFunction(() => { const media = document.querySelector('.svp-player-video'); return media && media.currentTime > 1; }); await page.close(); });
    await test('no errors from blocked storage', async () => assert.deepEqual([...new Set(wrong)], []));
  } finally { await browser.close(); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); }
  if (failures.length) process.exitCode = 1; else console.log('All checks passed');
})();
