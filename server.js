"use strict";
require('dotenv').config({ quiet: true });

/*
 * Ganetios local server
 *  - Serves index.html and its assets on http://localhost:3000
 *  - GET /api/favicon?domain=example.com fetches a site's favicon server-side,
 *    so the visitor's browser never contacts the site (or any third-party
 *    favicon service) just to draw an icon.
 *
 * Privacy: no request logging, no cookies, no referrer and a generic
 * User-Agent are sent upstream. Only the icon bytes are cached, in memory.
 */

const path = require("path");
const dns = require("dns").promises;
const net = require("net");
const express = require("express");

const PORT = Number(process.env.PORT) || 3000;
const HOSTS = process.env.HOST ? [process.env.HOST] : ["127.0.0.1", "::1"];
const ROOT = __dirname;

const app = express();
app.disable("x-powered-by");
if (process.env.BETA_ORIGIN_TOKEN) {
  const { secureEqual } = require('./auth/mail');
  const origin = new URL(process.env.PUBLIC_ORIGIN);
  app.set('trust proxy', 'loopback');
  app.use((req, res, next) => {
    if (!secureEqual(req.get('x-beta-origin-token'), process.env.BETA_ORIGIN_TOKEN)) {
      return res.set('Cache-Control', 'no-store').status(404).end();
    }
    const clientIp = req.get('x-beta-client-ip');
    if (net.isIP(clientIp || '')) req.headers['x-forwarded-for'] = clientIp;
    else delete req.headers['x-forwarded-for'];
    req.headers['x-forwarded-proto'] = 'https';
    req.headers.host = origin.host;
    next();
  });
}
app.use('/api/youtube', require('./youtube/router').createYouTubeRouter());
if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY);
const authEnv = { ...process.env };
if (!authEnv.GOOGLE_CLIENT_URL && !authEnv.PUBLIC_ORIGIN && HOSTS.every(host => host === '127.0.0.1' || host === '::1' || host === 'localhost')) {
  const hostname = HOSTS.length === 1 && HOSTS[0] === '127.0.0.1' ? '127.0.0.1' : 'localhost';
  authEnv.GOOGLE_CLIENT_URL = `http://${hostname}:${PORT}/api/auth/google/callback`;
}
const superVidPlayer = require('./supervidplayer-server');
const auth = require('./auth/router').createAuthRouter({
  env: authEnv,
  onBrowserSessionChange: superVidPlayer.clearOfflineAccess,
});
if (authEnv.MYSQL_HOST && authEnv.MYSQL_USER && authEnv.MYSQL_DATABASE) {
  let sweeping = false;
  const sweep = async () => {
    if (sweeping) return;
    sweeping = true;
    try { await auth.sweepAccounts(); }
    catch (error) { console.error('Account maintenance failed.', error.code || error.name); }
    finally { sweeping = false; }
  };
  void sweep();
  setInterval(sweep, 60 * 60 * 1000).unref();
}
// Signed-out visitors see each app's public overview instead of the sign-in page.
const requireWebFilterPage = auth.requireBrowserPage("/webfilter/", { overview: "/webfilter/welcome" });
const requireMailPage = auth.requireBrowserPage("/mail/", { overview: "/mail/overview" });
app.post('/api/mail/inbound', express.json({ limit: '2mb' }), auth.mailInbound);
app.use('/api/auth', auth);
superVidPlayer.install(app, auth, authEnv);

// Munetios Mail API: the same code the Mail Worker runs, with local SQLite and file storage in .local-mail/.
const localMail = import('./mail-worker/src/local/express.js')
  .then(module => module.createLocalMail({ auth, env: authEnv }))
  .catch(error => {
    console.error('Munetios Mail API is unavailable. Run "npm ci --prefix mail-worker" (Node.js 22.5+ is required).', error.code || error.name);
    return null;
  });
app.use('/api/mail/v1', async (req, res, next) => {
  const handler = await localMail;
  if (!handler) return res.status(503).set('Cache-Control', 'no-store').json({ error: 'unavailable' });
  return handler(req, res, next);
});
app.use('/api/webfilter', require('./webfilter-api/router').createWebFilterRouter({
  dataFile: process.env.WEBFILTER_DATA_FILE || path.join(__dirname, 'webfilter-api', 'data', 'store.json'),
  requireDashboardSession: auth.requireBrowserSession,
  lookupAccountByEmail: auth.lookupAccountByEmail,
}));

// Real-time collaboration for OmniWrite documents, spreadsheets, and designs (end-to-end encrypted content).
const { collabMediaPath, createCollabMedia } = require('./collab/media');
const { diskObjects } = require('./drive-server/objects');
const collaboration = require('./collab/router').createCollabRouter({
  store: require('./collab/store').createMysqlStore({ database: auth.database, env: authEnv }),
  media: createCollabMedia(diskObjects(authEnv.DRIVE_DATA_DIR || path.join(__dirname, 'drive-server', 'data', 'objects'))),
  resolveAccount: auth.optionalAccount,
  lookupAccountByEmail: auth.lookupAccountByEmail,
  env: authEnv,
});
app.use('/cdn', (req, res, next) => {
  const mediaPath = collabMediaPath('/cdn' + req.path);
  if (!mediaPath || !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  req.url = mediaPath.slice('/api/collab'.length);
  return collaboration(req, res, next);
});
app.use('/api/collab', collaboration);

// Munetios Cloud for Calendar and Photos: shared calendars and albums, chunked media uploads, time zones, and holidays.
app.use('/api/cloud', require('./cloud/router').createCloudRouter({
  store: require('./cloud/store').createMysqlStore({ database: auth.database, env: authEnv }),
  resolveAccount: auth.optionalAccount,
  lookupAccountByEmail: auth.lookupAccountByEmail,
  env: authEnv,
  rateLimit: auth.syncRateLimit,
}));

// Munetios Classroom: classes, classwork, submissions, grades, and calendars. Uses the existing account sessions and database.
let classroom = null;
try {
  classroom = require('./classroom-server').createClassroom({ auth, env: authEnv });
  setInterval(() => void classroom.sweep(), 24 * 60 * 60 * 1000).unref();
} catch (error) {
  console.error('Munetios Classroom is unavailable.', error.message);
}
app.use('/api/classroom/v1', (req, res, next) => {
  if (!classroom) return res.status(503).set('Cache-Control', 'no-store').json({ error: 'unavailable' });
  return classroom.router(req, res, next);
});

// Munetios Maps: self-hosted satellite tiles and live traffic from anonymous, opt-in speed reports.
app.use('/api/maps', require('./maps-server/router').createMapsRouter());

app.get('/api/favicon',require('./favicon-proxy').createFaviconRoute({ lookup: dns.lookup }));

// Munetios Drive: 50 GB of encrypted cloud storage per Munetios account, sharing, versions, and Trash.
// Uses the existing account sessions and database. File bytes live encrypted in DRIVE_DATA_DIR.
let drive = null;
try {
  drive = require('./drive-server').createDrive({ auth, env: authEnv });
  if (authEnv.MYSQL_HOST && authEnv.MYSQL_USER && authEnv.MYSQL_DATABASE) {
    setTimeout(() => void drive.sweep(), 30 * 1000).unref();
    setInterval(() => void drive.sweep(), 60 * 60 * 1000).unref();
  }
} catch (error) {
  console.error('Munetios Drive is unavailable.', error.message);
}
app.use('/api/drive/v1', (req, res, next) => {
  if (!drive) return res.status(503).set('Cache-Control', 'no-store').json({ error: 'unavailable' });
  return drive.router(req, res, next);
});

// Munetios Maps: self-hosted satellite tiles and live traffic from anonymous, opt-in speed reports.
app.use('/api/maps', require('./maps-server/router').createMapsRouter());

app.get('/api/favicon',require('./favicon-proxy').createFaviconRoute({ lookup: dns.lookup }));

const weatherApi = import('./developer-beta/weather-api.mjs').then(api => ({
  response: api.weatherResponse,
  take: api.createLocalWeatherLimit(),
}));
app.use('/api/weather', async (req, res) => {
  const { response, take } = await weatherApi;
  const url = new URL(req.originalUrl, 'http://localhost');
  const result = await response(url, req.method, () => take(req.ip));
  res.set(Object.fromEntries(result.headers)).status(result.status).send(Buffer.from(await result.arrayBuffer()));
});

// Keep server-side files out of the static site.
const PRIVATE_PATHS = /^\/(server\.js|favicon-proxy\.js|package(-lock)?\.json|claude\.md|(?:auth|cloud|collab|youtube|supervidplayer-server|webfilter-api|mail-worker|developer-beta|maps-server|drive-server|classroom-server)(\/|$)|node_modules(\/|$)|\.)/i;
app.use((req, res, next) => {
  try {
    const pathname = path.posix.normalize(decodeURIComponent(req.path).replace(/\\/g, "/"));
    if (PRIVATE_PATHS.test(pathname)) return res.status(404).type("text/plain").send("Not found");
  } catch {
    return res.sendStatus(400);
  }
  next();
});

app.get(["/signin", "/signin/"], (req, res) => res.sendFile(path.join(ROOT, "signin", "index.html")));
// Munetios WebFilter block page: the extension sends blocked tabs here. The console is served statically at /webfilter/.
app.get(["/blocked", "/blocked/"], (req, res) => res.set("Cache-Control", "no-store").sendFile(path.join(ROOT, "blocked", "index.html")));

// Drive serves a local guest workspace. Its cloud API still requires a Munetios Account.
const DRIVE_PAGE_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://api.munetios.com; font-src 'self' https://api.munetios.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-src 'self' blob: https://accounts.munetios.com/account/key-hub https://accounts.munetios.com/account/key-hub.html https://www.munetios.com/apps/; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Cross-Origin-Opener-Policy": "same-origin",
};
app.get(/^\/drive\/s\/[A-Za-z0-9_-]{43}\/?$/, (req, res) => {
  res.set({ ...DRIVE_PAGE_HEADERS, "Cache-Control": "no-store" }).sendFile(path.join(ROOT, "drive", "share.html"), { lastModified: false });
});
app.get(["/drive", "/drive/", "/drive/index.html"], (req, res) => {
  if (req.path !== "/drive/") return res.redirect("/drive/" + req.originalUrl.slice(req.path.length));
  res.set(DRIVE_PAGE_HEADERS).sendFile(path.join(ROOT, "drive", "index.html"), { cacheControl: false, lastModified: false });
});
app.get("/drive/html-preview-frame/", (req, res) => {
  res.set("Content-Security-Policy", "sandbox allow-scripts; frame-ancestors 'self'").sendFile(path.join(ROOT, "drive", "html-preview-frame", "index.html"));
});

app.get("/drive/sw.js", (req, res) => res.set({ "Cache-Control": "no-cache", "Service-Worker-Allowed": "/drive/" }).sendFile(path.join(ROOT, "drive", "sw.js")));

app.get("/emailto", (req, res) => {
  const url = new URL(req.originalUrl, "http://localhost");
  url.searchParams.set("compose", "1");
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }).redirect("/mail/" + url.search);
});

app.use((req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  let pathname;
  try {
    pathname = path.posix.normalize(decodeURIComponent(req.path).replace(/\\/g, "/")).toLowerCase();
  } catch {
    return next();
  }
  const appPage = pathname.match(/^\/(webfilter|mail)(?:\/index\.html|\/)?$/)?.[1];
  if (!appPage) return next();
  const canonical = "/" + appPage + "/";
  const requirePage = appPage === "mail" ? requireMailPage : requireWebFilterPage;
  return requirePage(req, res, () => {
    if (req.path !== canonical && req.path !== canonical + "index.html") {
      return res.redirect(canonical + req.originalUrl.slice(req.path.length));
    }
    return res.sendFile(path.join(ROOT, appPage, "index.html"), { cacheControl: false, lastModified: false });
  });
});

app.get("/omniwrite/overview", (req, res) => res.sendFile(path.join(ROOT, "omniwrite", "overview.html")));
// Public overview pages for apps that need an account, and the Help Center.
app.get(["/mail/overview", "/mail/overview.html"], (req, res) => res.sendFile(path.join(ROOT, "mail", "overview.html")));
app.get(["/webfilter/welcome", "/webfilter/overview"], (req, res) => res.sendFile(path.join(ROOT, "webfilter", "welcome.html")));
app.get(["/classroom/overview", "/classroom/overview.html"], (req, res) => res.sendFile(path.join(ROOT, "classroom", "overview.html")));
app.get([/^\/classroom$/, /^\/classroom\/index\.html$/], (req, res) => res.redirect("/classroom/" + req.originalUrl.slice(req.path.length)));
app.get([/^\/help$/, /^\/help\/index\.html$/], (req, res) => res.redirect("/help/" + req.originalUrl.slice(req.path.length)));
app.get(require("./photos/routes.js").pathPattern, (req, res) => res.sendFile(path.join(ROOT, "photos", "index.html")));
app.use(express.static(ROOT, { dotfiles: "ignore", index: "index.html" }));

app.get("/", (req, res) => res.sendFile(path.join(ROOT, "index.html")));

app.get(/^(?!\/api(?:\/|$))/i, (req, res, next) => {
  if (!req.accepts("html") || ![undefined, "document", "iframe"].includes(req.get("Sec-Fetch-Dest"))) return next();
  res.status(404).set("Cache-Control", "no-store, no-transform").sendFile(path.join(ROOT, "404.html"), { lastModified: false });
});

// Listen on both loopback addresses so http://localhost:3000 works whether the
// browser resolves "localhost" to IPv4 or IPv6. Set HOST to expose it elsewhere.
HOSTS.forEach((host, index) => {
  const server = app.listen(PORT, host, () => {
    if (index === 0) console.log("Ganetios is running at http://localhost:" + PORT);
  });
  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.error("Port " + PORT + " is already in use on " + host + ". Stop the other server or set PORT.");
      process.exit(1);
    }
    // A machine without IPv6 simply skips the ::1 listener.
    if (index > 0 && (error.code === "EADDRNOTAVAIL" || error.code === "EAFNOSUPPORT")) return;
    throw error;
  });
});
