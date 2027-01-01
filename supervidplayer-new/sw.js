/*!
 * New SuperVidPlayer service worker: the app opens without a connection, so downloaded videos can be watched.
 * svp-offline.js starts it when there are downloads. It only keeps the app's own files. Videos, answers from the server
 * and account data are never kept here.
 * With a connection, files always come from the server. offline-files.json says which files there are, and
 * scripts/sync-supervidplayer-new-pages.cjs makes it.
 */
"use strict";
const CACHE = "svp-new-app";
const BASE = new URL("./", self.location).pathname;
const LIST = `${BASE}offline-files.json`;
const SLOW = 5000; // how long a connection may hang before the kept copy shows
const STYLES = ["https://api.munetios.com/beautiful-css/beautiful.css"];

// A page can't open from a redirected answer
const plain = (response) => (response.redirected ? new Response(response.body, { status: response.status, headers: response.headers }) : response);
async function keep(cache, address, options) {
  const response = await fetch(address, options);
  if (!response.ok) throw new Error(`${address} returned ${response.status}`);
  await cache.put(address, plain(response));
}
let saving = null;
/** Keeps everything the list says, if it changed. */
async function save() {
  const cache = await caches.open(CACHE);
  const before = await cache.match(LIST).then((found) => found?.json()).catch(() => null);
  const answer = await fetch(LIST, { cache: "no-cache" });
  if (!answer.ok) return;
  const next = await answer.clone().json();
  if (before?.version === next.version) return;
  const wanted = [BASE, ...next.files];
  let missing = 0;
  for (let at = 0; at < wanted.length; at += 8) { // a few at a time, so the page isn't held up
    await Promise.all(wanted.slice(at, at + 8).map((file) => keep(cache, file, { cache: "no-cache" }).catch(() => { missing++; })));
  }
  await Promise.all(STYLES.map((address) => keep(cache, address, { mode: "cors", credentials: "omit" }).catch(() => {})));
  if (missing) return; // the next visit tries again
  const known = new Set([...wanted, LIST].map((file) => new URL(file, self.location).href).concat(STYLES));
  for (const request of await cache.keys()) if (!known.has(request.url)) await cache.delete(request);
  await cache.put(LIST, answer);
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("message", (event) => {
  if (event.data?.type !== "svp-save") return;
  saving ||= save().catch(() => {}).finally(() => { saving = null; });
  event.waitUntil(saving);
});

let icons = null; // every icon the app uses, in one file
async function kept(address) {
  const cache = await caches.open(CACHE);
  const found = await cache.match(address, { ignoreSearch: true });
  if (found) return found;
  const name = /\/icons\/lucide\/([a-z0-9-]+)\.svg$/.exec(address)?.[1];
  if (!name) return null;
  icons ||= (await cache.match(LIST).then((list) => list?.json()).catch(() => null))?.icons;
  return icons && Object.hasOwn(icons, name) ? new Response(icons[name], { headers: { "Content-Type": "image/svg+xml" } }) : null;
}
async function answer(request, address) {
  const network = fetch(request);
  network.catch(() => {}); // it's looked at below
  let timer;
  const slow = new Promise((resolve) => { timer = setTimeout(resolve, SLOW, null); });
  try {
    const response = await Promise.race([network, slow]);
    if (response && response.status < 500) return response;
    return await kept(address) || await network;
  } catch {
    return await kept(address) || Response.error();
  } finally { clearTimeout(timer); }
}
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("Range")) return;
  const url = new URL(request.url);
  if (STYLES.includes(url.href)) return event.respondWith(answer(request, url.href));
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") { // every page is the same file, except embeds
    if (url.pathname.startsWith(BASE) && !url.pathname.startsWith(`${BASE}embed`)) event.respondWith(answer(request, new URL(BASE, self.location).href));
    return;
  }
  event.respondWith(answer(request, url.origin + url.pathname));
});
