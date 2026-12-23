"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const express = require("express");
const { chromium } = require(require.resolve("playwright", { paths: [process.env.NODE_PATH || "", process.env.NODE_PATH || __dirname] }));

(async () => {
  const root = path.resolve(__dirname, "..");
  const app = express();
  const names = ["home", "search", "settings", "followers", "channel", "watch", "playlists", "downloads", "shorts", "trending", "history", "clips", "liked", "report-history", "explore"];
  app.get(/^\/supervidplayer\/(?:home|search|settings|followers|channel|watch|playlists|playlist|downloads|shorts|leaderboard|history|clips|liked|report-history|music|gaming|live|podcasts|learning|news|@[^/]+)$/, (_, res) => res.sendFile(path.join(root, "supervidplayer/index.html")));
  app.use(express.static(root));
  const server = await new Promise(resolve => { const server = app.listen(0, "127.0.0.1", () => resolve(server)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    for (const renderer of ["blocked", "available", "delayed"]) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
      const page = await context.newPage();
      const errors = [];
      const requests = [];
      let cycleCursors = false;
      const failedScripts = new Map();
      const failedData = new Set();
      let uploadFailure = false;
      let slowSettings = true;
      let releaseSettings;
      const settingsGate = new Promise(resolve => { releaseSettings = resolve; });
      let releaseRenderer;
      const rendererGate = new Promise(resolve => { releaseRenderer = resolve; });
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname.endsWith("/svp-render.js")) {
          if (renderer === "blocked") return route.abort();
          if (renderer === "delayed") await rendererGate;
        }
        if (url.pathname.endsWith("/svp-settings.js") && slowSettings) {
          slowSettings = false;
          await settingsGate;
        }
        const scriptFailure = failedScripts.get(url.pathname);
        if (scriptFailure === "network") return route.abort();
        if (scriptFailure === "runtime") return route.fulfill({ contentType: "text/javascript", body: 'document.currentScript.closest("main").replaceChildren(); throw new Error("Expected page initialization failure");' });
        if (scriptFailure === "silent") return route.fulfill({ contentType: "text/javascript", body: "void 0;" });
        if (url.pathname.includes("/components/") && url.pathname.endsWith(".html") && url.pathname.startsWith("/supervidplayer/")) {
          requests.push(url.pathname);
          return route.abort();
        }
        if (url.pathname.startsWith("/api/")) {
          requests.push(url.pathname + url.search);
          if (failedData.has(url.pathname)) return route.fulfill({ status: 503, json: { error: "unavailable" } });
          if (url.pathname.endsWith("/settings")) return route.fulfill({ status: 401, json: {} });
          if (url.pathname.endsWith("/watch")) return route.fulfill({ status: 404, json: { error: "not_found" } });
          if (uploadFailure && url.pathname.endsWith("/channels")) return route.fulfill({ status: 503, json: { error: "unavailable" } });
          const nextCursor = cycleCursors && ["/api/supervidplayer/home", "/api/supervidplayer/search"].includes(url.pathname) ? url.searchParams.get("cursor") === "A" ? "B" : "A" : null;
          return route.fulfill({ json: { account: null, accounts: [], channels: [], videos: [], shorts: [], posts: [], playlists: [], items: [], history: [], notifications: [], settings: {}, total: 0, nextCursor } });
        }
        return route.continue();
      });
      await page.goto(origin + "/supervidplayer/settings", { waitUntil: "commit" });
      await page.waitForFunction(() => Boolean(window.SVPShell));
      await page.evaluate(async () => {
        await SVPOverlays.ready;
        SVPGuestHistory.setPaused(false);
        const choice = document.getElementById("svpWatchHistoryChoice");
        if (choice && !choice.hidden) MunetiosUI.closeModal(choice);
      });
      assert.equal(await page.locator("[data-svp-page-progress]").count(), 0);
      for (const name of names) assert.ok(await page.locator(`.svp-body > [data-svp-${name}-view]`).evaluate(node => node.children.length), name + " initial markup");
      await page.evaluate(() => {
        document.querySelector('#svpSidebar [data-svp-home-link]').click();
        if (document.querySelector('[data-svp-home-view]').hidden) throw new Error("Slow controller blocked navigation");
      });
      releaseSettings();
      await page.evaluate(() => SVPShell.navigate("/supervidplayer/settings"));
      await page.waitForFunction(() => document.querySelector("[data-svp-settings-ready]"));
      await page.evaluate(() => SVPSettings.save({ theme: "dark" }));
      const routes = { home: "home", search: "search?q=demo", settings: "settings", followers: "followers", channel: "@demo", watch: "watch?v=missing", playlists: "playlists", downloads: "downloads", shorts: "shorts", trending: "leaderboard", history: "history", clips: "clips", liked: "liked", "report-history": "report-history", explore: "music" };
      for (const [name, route] of Object.entries(routes)) {
        await page.evaluate(({ name, route }) => {
          SVPShell.navigate("/supervidplayer/" + route);
          const current = document.querySelector(`.svp-body > [data-svp-${name}-view]:not([hidden])`);
          if (!current || current.inert) throw new Error("Navigation waited: " + name);
        }, { name, route });
        await page.waitForFunction(name => document.querySelector(`.svp-body > [data-svp-${name}-view]:not([hidden]) [data-svp-page-script]`) === null, name);
        await page.waitForTimeout(120);
        await page.waitForFunction(name => {
          const page = document.querySelector(`.svp-body > [data-svp-${name}-view]:not([hidden])`);
          return page?.hasAttribute(`data-svp-${name}-ready`) || page?.querySelector(`[data-svp-${name}-ready]`);
        }, name);
      }
      await page.evaluate(() => {
        for (let i = 0; i < 20; i++) SVPShell.navigate("/supervidplayer/home");
      });
      await page.waitForFunction(() => document.querySelector("[data-svp-home-ready]"));
      const before = requests.filter(url => url.startsWith("/api/supervidplayer/home")).length;
      await page.evaluate(() => { for (let i = 0; i < 20; i++) SVPShell.navigate("/supervidplayer/home"); });
      await page.waitForTimeout(200);
      assert.equal(requests.filter(url => url.startsWith("/api/supervidplayer/home")).length, before, "same-route clicks repeated feed request");
      await page.evaluate(() => { for (let i = 0; i < 10; i++) { SVPShell.navigate("/supervidplayer/settings"); SVPShell.navigate("/supervidplayer/home"); } });
      await page.waitForFunction(() => document.querySelector("[data-svp-home-ready]"));
      cycleCursors = true;
      for (const [route, moreSelector] of [["search?q=cycle", "[data-svp-search-more]"], ["home", "[data-svp-next]"]]) {
        await page.evaluate(() => SVPShell.navigate("/supervidplayer/settings"));
        await page.evaluate(route => SVPShell.navigate("/supervidplayer/" + route), route);
        const more = page.locator(moreSelector);
        for (let i = 0; i < 2; i++) {
          await page.waitForFunction(selector => {
            const more = document.querySelector(selector);
            return more && !more.hidden && !more.disabled;
          }, moreSelector);
          await more.evaluate(button => button.click());
        }
        await page.waitForFunction(selector => document.querySelector(selector).hidden, moreSelector);
      }
      cycleCursors = false;
      await page.evaluate(() => SVPShell.navigate("/supervidplayer/settings"));
      await page.waitForFunction(() => document.querySelector("[data-svp-settings-ready]"));
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(100);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "mobile page overflow");
      await page.evaluate(() => SVPShell.navigate("/supervidplayer/history"));
      await page.goBack({ waitUntil: "commit" });
      await page.waitForFunction(() => !document.querySelector("[data-svp-settings-view]").hidden);
      releaseRenderer();
      await page.waitForTimeout(150);
      await page.evaluate(() => {
        const panel = document.createElement("section");
        panel.dataset.svpVideoPanel = "";
        const outside = document.createElement("button");
        outside.textContent = "Outside test panel";
        document.body.append(panel, outside);
        const selected = [];
        const make = id => SVPVideos.menuButton({ id, title: id }, null, { context: "watch", sendMoment: () => selected.push(id) });
        const first = make("first-video"), second = make("second-video");
        const inside = document.createElement("button");
        panel.append(first, second, inside);
        const menus = () => [...document.querySelectorAll("[data-mx-panel-menu]")];
        const check = (test, message) => { if (!test) throw new Error(message); };
        first.click(); first.click(); second.click();
        check(menus().length === 3, "More clicks did not create independent dropdown wrappers");
        check(new Set(menus().map(menu => menu.id)).size === 3, "duplicate dropdown IDs");
        check(first.getAttribute("aria-controls").split(" ").length === 2, "More trigger did not reference both wrappers");
        inside.click();
        check(menus().length === 3, "inside-panel click closed dropdowns");
        const opened = menus();
        opened[0].querySelector('[data-value="send-moment"]').click();
        check(!opened[0].isConnected && opened[1].isConnected && opened[2].isConnected, "selection did not close only its dropdown");
        opened[2].querySelector('[data-value="send-moment"]').click();
        check(selected.join(",") === "first-video,second-video", "dropdown actions used another video's context");
        check(menus().length === 1 && opened[1].isConnected, "selection dismissed another dropdown");
        panel.dispatchEvent(new Event("scroll"));
        dispatchEvent(new Event("resize"));
        check(menus().length === 1, "scroll or resize closed dropdowns");
        const items = [...menus()[0].querySelectorAll('.mx-menu-item:not([hidden]):not(:disabled)')];
        items[0].focus();
        items[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
        check(document.activeElement === items[1], "dropdown keyboard navigation failed");
        document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        check(menus().length === 0, "Escape did not close the focused dropdown");
        first.click(); second.click();
        outside.click();
        check(menus().length === 0 && first.getAttribute("aria-expanded") === "false", "outside-panel click did not close dropdowns");
        const source = document.createElement("div");
        source.className = "mx-menu liquid-glass";
        source.innerHTML = '<button class="mx-menu-item" data-value="download">Download</button>';
        let downloads = 0;
        source.addEventListener("mx-select", () => downloads++);
        inside.dataset.mxMenu = "testDownload";
        MunetiosExpressive.bindMenu(inside, source, { multiple: true, boundary: panel });
        inside.click(); inside.click();
        check(menus().length === 2, "Download dropdowns did not open together");
        const downloadMenus = menus();
        downloadMenus[0].querySelector("button").click();
        check(!downloadMenus[0].isConnected && downloadMenus[1].isConnected, "Download selection dismissed the wrong dropdown");
        downloadMenus[1].querySelector("button").click();
        check(downloads === 2 && menus().length === 0, "duplicate dropdown actions lost their listener or stayed open");
        MunetiosExpressive.release(panel);
        check(menus().length === 0, "page release left dropdowns behind");
        const host = document.createElement("div");
        panel.append(host);
        const player = new SVPPlayer(host, { editorPreview: true });
        player.toggleMenu();
        first.click();
        menus()[0].querySelector('[data-value="send-moment"]').click();
        check(!player.menu.hidden, "inside-panel dropdown click closed player settings");
        panel.click();
        check(!player.menu.hidden, "inside-panel click closed player settings");
        outside.click();
        check(player.menu.hidden, "outside-panel click did not close player settings");
        player.destroy();
        MunetiosExpressive.release(panel);
        panel.remove(); outside.remove();
      });
      assert.deepEqual(errors, [], renderer + " script errors");
      assert.equal(requests.filter(url => url.startsWith("/supervidplayer/components/")).length, 0, "page components fetched");
      for (const [name, route, mode] of [["home", "home", "network"], ["search", "search?q=failure", "network"], ["settings", "settings", "runtime"], ["shorts", "shorts", "silent"], ["channel", "@failure", "network"]]) {
        await page.evaluate(() => SVPShell.navigate("/supervidplayer/history"));
        const file = `/supervidplayer/svp-${name}.js`;
        failedScripts.set(file, mode);
        await page.evaluate(route => SVPShell.navigate("/supervidplayer/" + route), route);
        const failedPage = page.locator(`.svp-body > [data-svp-${name}-view]:not([hidden])`);
        await page.waitForFunction(name => {
          const host = document.querySelector(`.svp-body > [data-svp-${name}-view]:not([hidden])`);
          return host?.hasAttribute(`data-svp-${name}-ready`) || host?.querySelector(`[data-svp-${name}-ready]`);
        }, name);
        assert.equal(await failedPage.locator("[data-svp-page-error], [data-svp-page-recovery]").count(), 0, name + " replaced the page with a recovery screen");
        assert.ok(await failedPage.innerText(), name + " failed to render its page content");
        failedScripts.delete(file);
      }
      assert.deepEqual(errors, ["Expected page initialization failure"], "unexpected failure-recovery error");
      failedData.add("/api/supervidplayer/search");
      await page.evaluate(() => SVPShell.navigate("/supervidplayer/search?q=data-failure"));
      const searchPage = page.locator("[data-svp-search-view]");
      await searchPage.locator("[data-svp-search-retry]").waitFor({ state: "visible" });
      assert.equal(await searchPage.locator("[data-svp-page-recovery]").count(), 0, "data failure replaced the page layout");
      assert.ok(await searchPage.locator("[data-svp-search-component]").getAttribute("data-svp-search-ready") !== null);
      failedData.clear();
      await searchPage.locator("[data-svp-search-retry]").click();
      await searchPage.locator("[data-svp-search-retry]").waitFor({ state: "hidden" });
      uploadFailure = true;
      await page.evaluate(() => {
        window.uploadTransitions = [];
        document.addEventListener("mu-before-modal-open", event => {
          if (event.detail.modal.id === "svpUploadDialog") uploadTransitions.push("open");
        });
      });
      await page.evaluate(() => SVPUploadDialog.open());
      const upload = page.locator("#svpUploadDialog");
      await upload.locator("[data-svp-upload-retry]").waitFor({ state: "visible" });
      await page.evaluate(() => {
        new MutationObserver(records => {
          for (const record of records) uploadTransitions.push("hidden:" + record.target.hidden);
        }).observe(document.getElementById("svpUploadDialog"), { attributes: true, attributeFilter: ["hidden"] });
      });
      for (let i = 0; i < 4; i++) {
        await upload.locator("[data-svp-upload-retry]").evaluate(button => button.click());
        await upload.locator("[data-svp-upload-retry]").waitFor({ state: "visible" });
      }
      assert.deepEqual(await page.evaluate(() => uploadTransitions), ["open"], "Upload retry closed and reopened the modal");
      await page.evaluate(() => {
        document.querySelector("#svpUploadDialog [data-svp-upload-retry]").click();
        document.querySelector("#svpUploadDialog [data-mu-close]").click();
      });
      await page.waitForTimeout(150);
      assert.equal(await upload.count(), 0, "closed Upload modal reopened after retry");
      await page.evaluate(() => SVPUploadDialog.open());
      await upload.locator("[data-svp-upload-retry]").waitFor({ state: "visible" });
      await page.evaluate(() => { SVPUploadDialog.open(); SVPUploadDialog.open(); });
      assert.equal(await page.locator("#svpUploadDialog").count(), 1, "repeated Upload open duplicated the modal");
      uploadFailure = false;
      await upload.locator("[data-svp-upload-retry]").evaluate(button => button.click());
      await upload.locator("[data-svp-upload-retry]").waitFor({ state: "detached" });
      await upload.locator(".svp-up-loading").waitFor({ state: "detached" });
      assert.equal(await upload.isVisible(), true, "successful Upload retry closed the dialog");
      await page.evaluate(() => SVPUploadDialog.close());
      assert.deepEqual(errors, ["Expected page initialization failure"], "unexpected Upload error");
      console.log(renderer + ": initial markup, instant navigation, slow controllers, settings saves, repeated clicks, cursor cycles, rapid transitions, mobile, history passed");
      console.log(renderer + ": embedded recovery from failed scripts and partial initialization, Upload retry stability and close cancellation passed");
      console.log(renderer + ": duplicate dropdowns, video-scoped actions, panel dismissal, keyboard and player settings passed");
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
