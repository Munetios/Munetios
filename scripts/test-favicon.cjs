"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const { test } = require("node:test");
const express = require("express");
const { consumeFaviconQuota, createFaviconRoute } = require("../favicon-proxy");

test("one client can make 500 requests in an hour and has its own window", () => {
  const windows = new Map();
  const store = { get: key => windows.get(key), put: (key, value) => windows.set(key, value) };
  const start = 100_000;
  for (let i = 0; i < 500; i++) assert.equal(consumeFaviconQuota(store, "a", start), 0);
  assert.equal(consumeFaviconQuota(store, "a", start), 3600);
  assert.equal(consumeFaviconQuota(store, "a", start + 3_599_500), 1);
  assert.equal(consumeFaviconQuota(store, "b", start + 3_599_500), 0);
  assert.equal(consumeFaviconQuota(store, "a", start + 3_600_000), 0);
});

test("the HTTP favicon route supports public embedding, fallbacks and rate-limit responses", async (t) => {
  const request = globalThis.fetch;
  const app = express();
  const upstream = [
    ["https://fixture.example/favicon.ico", () => new Response(null, { status: 404 })],
    ["https://fixture.example/", () => new Response('<base href="/assets/"><link rel="icon" href="icon.svg">')],
    ["https://fixture.example/assets/icon.svg", () => new Response('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ["https://private.example/favicon.ico", () => { throw new Error("Private host fetched"); }],
  ];
  const attempted = [];
  t.mock.method(globalThis, "fetch", async url => {
    attempted.push(url.hostname);
    return new Map(upstream).get(url.href)?.() ?? new Response(null, { status: 404 });
  });
  app.get("/api/favicon", createFaviconRoute({
    lookup: async host => [{ address: host === "private.example" ? "127.0.0.1" : "93.184.216.34" }],
  }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const fetchIcon = (domain, options) => request(`http://127.0.0.1:${server.address().port}/api/favicon?domain=${domain}`, options);

  const icon = await fetchIcon("fixture.example", { headers: { Origin: "https://elsewhere.example" } });
  assert.equal(icon.status, 200);
  assert.match(icon.headers.get("Content-Type"), /^image\/svg\+xml/);
  assert.equal(icon.headers.get("Cross-Origin-Resource-Policy"), "cross-origin");
  assert.equal(icon.headers.get("Access-Control-Allow-Origin"), "*");
  assert.match(icon.headers.get("Content-Security-Policy"), /sandbox/);
  assert.equal(await icon.text(), '<svg xmlns="http://www.w3.org/2000/svg"/>');

  const missing = await fetchIcon("private.example");
  assert.equal(missing.status, 200);
  assert.equal(missing.headers.get("X-Favicon-Fallback"), "1");
  assert.match(await missing.text(), /<svg/);
  assert(!attempted.includes("private.example"));
  for (let i = 2; i < 500; i++) {
    const bad = await fetchIcon("localhost");
    assert.equal(bad.status, 400);
    await bad.text();
  }
  const limited = await fetchIcon("fixture.example");
  assert.equal(limited.status, 429);
  assert.match(limited.headers.get("Retry-After"), /^\d+$/);
  assert.equal(limited.headers.get("Cache-Control"), "no-store");
  assert.equal(limited.headers.get("Cross-Origin-Resource-Policy"), "cross-origin");
  await limited.text();
});
