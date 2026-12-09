/* Shared service-worker shell for the local-first apps. */
(() => {
  const scope = new URL(self.registration.scope);
  const resolve = (path) => new URL(path, scope).href;
  const staticAsset = /\.(?:css|js|json|webmanifest|woff2?|ttf|ico|png|svg|txt)$/i;

  self.installMunetiosOfflineShell = ({ cacheName, obsolete, required, optional = [], documentFor, assetsOnly = false }) => {
    const assets = new Set([...required, ...optional].map(resolve));
    const external = new Set([...assets].filter((href) => new URL(href).origin !== scope.origin));
    const isHtml = (response) => (response.headers.get("content-type") || "").includes("text/html");
    const isAppDocument = (response, document) => {
      const url = new URL(response.url);
      return url.origin === scope.origin && isHtml(response) && documentFor(url.pathname) === document;
    };
    // Cache a canonical app document without its redirect flag, so it can also answer an offline navigation to an alias.
    const documentCopy = (response) => new Response(response.body, {
      headers: response.headers,
      status: response.status,
      statusText: response.statusText,
    });

    self.addEventListener("install", (event) => {
      event.waitUntil((async () => {
        const cache = await caches.open(cacheName);
        await Promise.all(required.map(async (path) => {
          const href = resolve(path);
          const document = documentFor(new URL(href).pathname);
          const response = await fetch(href, { cache: "reload" });
          if (!response.ok || (document ? !isAppDocument(response, document) : isHtml(response))) {
            throw new Error("Invalid offline app asset: " + path);
          }
          await cache.put(href, document ? documentCopy(response) : response);
        }));
        await self.skipWaiting();
        await Promise.allSettled(optional.map((path) => cache.add(new Request(resolve(path), { signal: AbortSignal.timeout(3500) }))));
      })());
    });
    self.addEventListener("activate", (event) => {
      event.waitUntil((async () => {
        const names = await caches.keys();
        await Promise.all(names.filter((name) => name !== cacheName && obsolete(name)).map((name) => caches.delete(name)));
        await self.clients.claim();
      })());
    });
    self.addEventListener("fetch", (event) => {
      const { request } = event;
      if (request.method !== "GET" || request.headers.has("range") || request.headers.has("authorization")) return;
      const url = new URL(request.url);
      const sameOrigin = url.origin === scope.origin;
      if (sameOrigin && /^\/(?:api|cdn-cgi)(?:\/|$)/i.test(url.pathname)) return;
      const navigation = request.mode === "navigate" || request.destination === "document";
      const fallback = navigation && sameOrigin && documentFor(url.pathname);
      const localAsset = assetsOnly ? assets.has(url.href) : staticAsset.test(url.pathname);
      if (navigation ? !fallback : !(sameOrigin ? localAsset : external.has(url.href))) return;
      event.respondWith((async () => {
        const cache = await caches.open(cacheName);
        const cached = await cache.match(fallback ? resolve(fallback) : request);
        try {
          const response = cached ? await fetch(request, { signal: AbortSignal.timeout(2500) }) : await fetch(request);
          if (response.status >= 500 && cached) return cached;
          const canonical = fallback && !url.search && url.href === resolve(fallback);
          if (response.ok && (canonical ? isAppDocument(response, fallback) : !navigation && !isHtml(response))) {
            const copy = response.clone();
            await cache.put(request, canonical ? documentCopy(copy) : copy).catch(() => {});
          }
          return response;
        } catch {
          return cached || Response.error();
        }
      })());
    });
  };
})();
