import { OAuthAuthorizationServer, OAuthResourceServer } from "@cloudflare/workers-oauth-provider";
import { handleMcp, scopes } from "./tools.js";
import { browserRoutes, safeHeaders } from "./consent.js";

const origin = "https://mcp.munetios.com";
const allowedOrigins = new Set([origin, "https://chatgpt.com", "https://chat.openai.com", "https://claude.ai"]);
const publicDiscovery = new Set(["initialize", "tools/list", "notifications/initialized", "ping"]);
const limitKey = request => request.headers.get("CF-Connecting-IP") || "unknown";

export function createConnector(base = origin) {
    const endpoint = base + "/mcp";
    const auth = new OAuthAuthorizationServer({
        issuer: base,
        resources: [endpoint],
        defaultResource: endpoint,
        clientRegistrationEndpoint: base + "/oauth/register",
        scopesSupported: scopes,
        accessTokenTTL: 900,
        refreshTokenTTL: 30 * 86400,
        clientRegistrationTTL: 180 * 86400,
        allowTokenExchangeGrant: false,
        clientRegistrationCallback: ({ clientMetadata }) => {
            const urls = clientMetadata.redirect_uris;
            if (Array.isArray(urls) && urls.length && urls.every(safeCallback)) return;
            return { description: "Register HTTPS redirect URLs or HTTP loopback URLs." };
        },
    });
    const resource = new OAuthResourceServer({
        resourceMetadata: { resource: endpoint, authorization_servers: [base], resource_name: "Munetios Mail and Drive" },
        requiredScopes: scopes,
        validateToken: env => (audience, token) => auth.validateToken(audience, token, env),
        handler: { fetch: (request, env, ctx) => handleMcp(request, env, base, ctx.auth) },
    });
    return {
        async fetch(request, env, ctx) {
            const url = new URL(request.url);
            if (url.origin !== base) return new Response(null, { status: 421 });
            const path = url.pathname;
            if (path === "/mcp") {
                const caller = request.headers.get("Origin");
                if (caller && caller !== base && !allowedOrigins.has(caller)) return new Response(null, { status: 403 });
                if (request.method === "POST") {
                    const bounded = await boundedRequest(request);
                    if (!bounded) return new Response(null, { status: 413 });
                    if (!request.headers.has("Authorization")) {
                        const parsed = await bounded.clone().json().catch(() => null);
                        if (publicDiscovery.has(parsed?.method)) return handleMcp(bounded, env, base, null, parsed);
                    }
                    return resource.fetch(bounded, env, ctx);
                }
                return resource.fetch(request, env, ctx);
            }
            if (path.startsWith("/.well-known/oauth-protected-resource")) return resource.fetch(request, env, ctx);
            if (path === "/authorize" || path === "/connections" || path.startsWith("/oauth/")) {
                if (env.OAUTH_LIMIT && !(await env.OAUTH_LIMIT.limit({ key: limitKey(request) })).success) {
                    return new Response(null, { status: 429, headers: { "Retry-After": "60" } });
                }
                if (request.method === "POST") {
                    request = await boundedRequest(request);
                    if (!request) return new Response(null, { status: 413 });
                }
            }
            const response = await browserRoutes(request, env, auth.getOAuthApi(env), base);
            if (response) return response;
            const result = await auth.fetch(request, env, ctx);
            return result.status === 404 ? new Response("Not found", { status: 404, headers: safeHeaders }) : result;
        },
    };
}

function safeCallback(value) {
    try {
        const url = new URL(value);
        if (url.hash || url.username || url.password) return false;
        return url.protocol === "https:" || (url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname));
    } catch { return false; }
}

async function boundedRequest(request) {
    if (!request.body) return request;
    const reader = request.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 64 * 1024) { await reader.cancel(); return null; }
        chunks.push(value);
    }
    return new Request(request, { body: new Blob(chunks) });
}

export default createConnector();
