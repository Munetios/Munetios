import { AuthorizationError } from "@cloudflare/workers-oauth-provider";
import { scopes } from "./tools.js";
import { labels } from "./i18n.js";

const beta = "https://beta.munetios.com";
const connectionCookie = "__Host-munetios-mcp-csrf";
const consentKey = handle => "mcp-consent-account:" + handle;
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => "&#" + char.charCodeAt(0) + ";");
const authPaths = /^\/api\/auth\/(?:session|signin|signup(?:\/challenge(?:\/google)?)?|signout|email-code|forgot-email|password-reset\/(?:request|complete)|google\/(?:config|start|callback|factor|sync-secret))\/?$/;
const staticPaths = /^\/(?:signin|munetios-ui|fonts)(?:\/|$)|^\/(?:account\/account-(?:core|i18n)\.js|omniwrite\/local-signin\.js|shared\/(?:test-error|munetios-locales)\.js|munetios-logo(?:-icon)?\.png)$/;

export const safeHeaders = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; style-src 'self' 'unsafe-inline' https://api.munetios.com; font-src 'self' https://api.munetios.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

function page(t, heading, content, status = 200, otherHeaders) {
    const headers = new Headers(otherHeaders);
    for (const [key, value] of Object.entries(safeHeaders)) headers.set(key, value);
    headers.set("Content-Type", "text/html; charset=utf-8");
    return new Response('<!doctype html><html lang="' + t.language + '" dir="' + (t.language === "ar" ? "rtl" : "ltr") + '" data-mu-theme="dark"><head>' +
        '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + escape(heading) + ' · Munetios</title>' +
        '<link rel="stylesheet" href="https://api.munetios.com/beautiful-css/beautiful.css"><link rel="stylesheet" href="/munetios-ui/munetios-ui-v4.css">' +
        '<style>body{margin:0;min-block-size:100dvh;padding:1rem;background:#140833}header{display:flex;max-inline-size:45rem;margin:auto}main{max-inline-size:45rem;margin:clamp(1rem,6vw,4rem) auto;padding:clamp(1rem,5vw,2rem);overflow-wrap:anywhere}fieldset{border:0;padding:0;margin:1rem 0;display:grid;gap:.8rem}header a,.actions{display:flex;gap:.7rem;align-items:center;flex-wrap:wrap}form p{margin-block:1rem}ul{padding-inline-start:1.3rem}li{margin-block:1rem}</style>' +
        '</head><body class="mu-root"><header><a class="mu-capsule liquid-glass" href="/">Munetios</a></header><main class="mu-card mu-glass liquid-glass"><h1>' +
        escape(heading) + "</h1>" + content + "</main></body></html>", { status, headers });
}

const redirect = (location, otherHeaders, status = 303) => {
    const headers = new Headers(otherHeaders);
    headers.set("Location", location);
    headers.set("Cache-Control", "no-store");
    headers.set("Referrer-Policy", "no-referrer");
    return new Response(null, { status, headers });
};

async function accountFor(request, env, base) {
    const cookie = request.headers.get("Cookie");
    if (!cookie) return null;
    const response = await env.ACCOUNTS_BROWSER.fetch(base + "/api/auth/session", {
        headers: { Cookie: cookie, Accept: "application/json" }, redirect: "manual",
    });
    if (!response.ok) throw new Error("Account service unavailable");
    const { account } = await response.json();
    return typeof account?.id === "string" && /^[1-9]\d{0,19}$/.test(account.id) ? account : null;
}

function signIn(url) {
    return redirect("/signin/?continue=" + encodeURIComponent(url.pathname + url.search));
}

function consentPage(t, account, description, transaction, offered) {
    const options = offered.map(scope => '<label class="mu-check"><input type="checkbox" name="scope" value="' +
        escape(scope) + '" checked>' + escape(t[scope]) + '</label>').join("");
    return page(t, t.title, "<p><strong>" + escape(description.clientName || description.redirectHost) + "</strong> · " +
        escape(account.email) + "</p><p>" + escape(t.destination) + " <strong>" + escape(description.redirectHost) + "</strong></p>" +
        (description.redirectIsLoopback ? '<p class="mu-muted">' + escape(t.local) + "</p>" : "") +
        '<p class="mu-muted">' + escape(t.readOnly) + '</p>' +
        '<form method="post" action="/authorize"><input type="hidden" name="handle" value="' + escape(transaction.handle) +
        '"><fieldset><legend>' + escape(t.permissions) + "</legend>" + options + '</fieldset><div class="actions">' +
        '<button class="mu-btn" name="decision" value="deny">' + escape(t.deny) + '</button><button class="mu-btn mu-btn-primary" name="decision" value="approve">' +
        escape(t.allow) + "</button></div></form>", 200, transaction.headers);
}

async function authorize(request, env, oauth, base, t) {
    const url = new URL(request.url);
    if (request.method === "GET") {
        const authRequest = await oauth.parseAuthRequest(request);
        if (authRequest.responseType !== "code" || authRequest.codeChallengeMethod !== "S256" || !authRequest.codeChallenge) {
            return page(t, t.title, "<p>OAuth PKCE S256 is required.</p>", 400);
        }
        const account = await accountFor(request, env, base);
        if (!account) return signIn(url);
        const description = await oauth.describeConsent(authRequest);
        const requested = authRequest.scope.filter(scope => scopes.includes(scope));
        const offered = requested.length ? requested : scopes;
        const transaction = await oauth.beginConsent(authRequest);
        await env.OAUTH_KV.put(consentKey(transaction.handle), JSON.stringify({ id: account.id, offered }), { expirationTtl: 600 });
        return consentPage(t, account, description, transaction, offered);
    }
    const form = await request.formData();
    const handle = form.get("handle");
    if (typeof handle !== "string" || !/^[A-Za-z0-9_-]{16,80}$/.test(handle)) return errorPage(t, 400);
    const account = await accountFor(request, env, base);
    const approval = await env.OAUTH_KV.get(consentKey(handle), "json");
    if (!account || approval?.id !== account.id) return errorPage(t, 403);
    const approvedScopes = [...new Set(form.getAll("scope"))].filter(scope => approval.offered.includes(scope));
    if (form.get("decision") !== "approve" || !approvedScopes.length) {
        const denied = await oauth.denyConsent(request, handle);
        await env.OAUTH_KV.delete(consentKey(handle));
        return redirect(denied.headers.get("Location"), denied.headers);
    }
    const consent = await oauth.approveConsent(request, handle, { scope: approvedScopes });
    await env.OAUTH_KV.delete(consentKey(handle));
    const details = await oauth.describeConsent(consent.request);
    const grant = await oauth.completeAuthorization({
        request: consent.request, userId: account.id, scope: approvedScopes,
        props: {}, metadata: { name: details.clientName || details.redirectHost, host: details.redirectHost },
    });
    return redirect(grant.redirectTo, consent.headers);
}

async function connections(request, env, oauth, base, t) {
    const account = await accountFor(request, env, base);
    if (!account) return request.method === "GET" ? signIn(new URL(request.url)) : errorPage(t, 403);
    if (request.method === "POST") {
        const data = await request.formData();
        const csrf = /(?:^|; *)__Host-munetios-mcp-csrf=([A-Za-z0-9-]+)/.exec(request.headers.get("Cookie") || "")?.[1];
        if (!csrf || csrf !== data.get("csrf") || typeof data.get("grant") !== "string") return errorPage(t, 403);
        await oauth.revokeGrant(data.get("grant"), account.id);
        return redirect("/connections");
    }
    const { items } = await oauth.listUserGrants(account.id);
    const csrf = crypto.randomUUID();
    const grants = items.map(grant => "<li><strong>" + escape(grant.metadata?.name || grant.clientId) +
        "</strong><p>" + escape(grant.metadata?.host || "") + " · " + grant.scope.map(scope => escape(t[scope] || scope)).join(", ") +
        '</p><form method="post" action="/connections"><input type="hidden" name="csrf" value="' + csrf +
        '"><input type="hidden" name="grant" value="' + escape(grant.id) + '"><button class="mu-btn" type="submit">' +
        escape(t.revoke) + "</button></form></li>").join("");
    return page(t, t.connections, "<p>" + escape(account.email) + "</p>" + (grants ? "<ul>" + grants + "</ul>" : "<p>" + escape(t.empty) + "</p>"),
        200, { "Set-Cookie": connectionCookie + "=" + csrf + "; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=600" });
}

function errorPage(t, status) {
    return page(t, t.title, "<p>" + escape(t.error) + "</p>", status);
}

export async function browserRoutes(request, env, oauth, base) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (authPaths.test(path)) return env.ACCOUNTS_BROWSER.fetch(request);
    if (staticPaths.test(path) && ["GET", "HEAD"].includes(request.method)) {
        const response = await fetch(beta + path + url.search, { method: request.method, redirect: "manual" });
        const location = response.headers.get("Location");
        if (!location) return response;
        const target = new URL(location, beta);
        return target.origin === beta ? redirect(target.pathname + target.search, undefined, response.status) : new Response(null, { status: 502 });
    }
    const t = labels(request.headers.get("Accept-Language"));
    if (path === "/" && request.method === "GET") {
        return page(t, "Munetios Mail & Drive", "<p>" + escape(t.intro) + "</p><p><code>" + escape(base + "/mcp") +
            '</code></p><a class="mu-btn" href="/connections">' + escape(t.connections) + "</a>");
    }
    if (path === "/health" && request.method === "GET") return Response.json({ ok: true, service: "munetios-mcp" }, { headers: { "Cache-Control": "no-store" } });
    if (path !== "/authorize" && path !== "/connections") return null;
    if (request.method !== "GET" && request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
    if (request.method === "POST" && request.headers.get("Origin") !== base) return errorPage(t, 403);
    try {
        return await (path === "/authorize" ? authorize(request, env, oauth, base, t) : connections(request, env, oauth, base, t));
    } catch (error) {
        if (error instanceof AuthorizationError) {
            if (request.method === "GET" && error.redirectTo) return redirect(error.redirectTo);
            return errorPage(t, 400);
        }
        return errorPage(t, 503);
    }
}
