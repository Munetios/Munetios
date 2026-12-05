import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";

const shim = registerHooks({
    resolve(specifier, context, next) {
        if (specifier === "cloudflare:workers") {
            return { url: "data:text/javascript,export class WorkerEntrypoint {}", shortCircuit: true };
        }
        return next(specifier, context);
    },
});
const { createConnector } = await import("./worker.js");
shim.deregister();

const origin = "https://mcp.example";
const endpoint = origin + "/mcp";
const callback = "https://provider.example/callback";
const verifier = "test-" + "v".repeat(53);
const protocol = "2025-11-25";
const cli = createConnector(origin);
const context = { waitUntil() {} };

class KV {
    values = new Map();
    async put(key, value, options) { this.values.set(key, { value, metadata: options?.metadata }); }
    async get(key, type) {
        const value = this.values.get(key)?.value ?? null;
        return value && (type === "json" || type?.type === "json") ? JSON.parse(value) : value;
    }
    async getWithMetadata(key, type) {
        return { value: await this.get(key, type), metadata: this.values.get(key)?.metadata || null };
    }
    async delete(key) { this.values.delete(key); }
    async list({ prefix = "" } = {}) {
        return { list_complete: true, keys: [...this.values].filter(([key]) => key.startsWith(prefix)).map(([name, value]) => ({ name, metadata: value.metadata })) };
    }
}

function isolate() {
    const calls = [];
    const item = { id: "a".repeat(22), name: "Fixture.md", mime: "text/markdown", kind: "file", text: "Isolated file" };
    const message = { id: "m_" + "a".repeat(15), subject: "Fixture", text: "Isolated message" };
    const env = {
        OAUTH_KV: new KV(),
        ACCOUNTS_BROWSER: {
            async fetch(url, options) {
                const account = options?.headers?.Cookie?.includes("fixture=owner") ? { id: "101", email: "owner@example.test" }
                    : options?.headers?.Cookie?.includes("fixture=other") ? { id: "202", email: "other@example.test" } : null;
                return Response.json({ account });
            },
        },
        MAIL: {
            async findMessages(owner, query) { calls.push(["mail.search", owner, query]); return [message]; },
            async readMessage(owner) { calls.push(["mail.read", owner]); return message; },
        },
        DRIVE: {
            async hasAccount(owner) { return owner === "101"; },
            async findDriveItems(owner, query) { calls.push(["drive.search", owner, query]); return [item]; },
            async readDriveItem(owner) { calls.push(["drive.read", owner]); return item; },
        },
    };
    const request = (path, options) => cli.fetch(new Request(origin + path, options), env, context);
    const rpc = (method, params, token) => request("/mcp", {
        method: "POST",
        headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json",
            "MCP-Protocol-Version": protocol, ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return { request, rpc, calls };
}

const input = (html, name) => new RegExp('name="' + name + '" value="([^"]+)"').exec(html)?.[1];

async function connect(fixture, approved) {
    const registration = await fixture.request("/oauth/register", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_name: "<Fixture>", redirect_uris: [callback], token_endpoint_auth_method: "none",
            grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
    });
    assert.equal(registration.status, 201);
    const { client_id } = await registration.json();
    const makeAuthorize = () => "/authorize?" + new URLSearchParams({
        client_id, redirect_uri: callback, response_type: "code", state: "fixture-state", scope: "mail.read drive.read",
        code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        resource: endpoint,
    });
    const unauthenticated = await fixture.request(makeAuthorize());
    assert.match(unauthenticated.headers.get("Location") || "", /^\/signin\//);
    const landing = await fixture.request(makeAuthorize(), { headers: { Cookie: "fixture=owner" } });
    assert.equal(landing.status, 200);
    const html = await landing.text();
    assert.match(html, /&#60;Fixture&#62;/);
    assert.match(html, /provider\.example/);
    const handle = input(html, "handle");
    const cookies = landing.headers.getSetCookie().map(cookie => cookie.split(";", 1)[0]).join("; ");
    const submit = account => fixture.request("/authorize", {
        method: "POST", headers: { Origin: origin, Cookie: "fixture=" + account + "; " + cookies },
        body: new URLSearchParams([["decision", "approve"], ["handle", handle], ...approved.map(scope => ["scope", scope])]),
    });
    assert.equal((await submit("other")).status, 403);
    const consent = await submit("owner");
    assert.equal(consent.status, 303, await consent.clone().text());
    const destination = new URL(consent.headers.get("Location"));
    assert.equal(destination.searchParams.get("state"), "fixture-state");
    function exchange(challenge, resource) {
        return fixture.request("/oauth/token", { method: "POST", body: new URLSearchParams({
            client_id, grant_type: "authorization_code", code: destination.searchParams.get("code"), code_verifier: challenge,
            redirect_uri: callback, resource,
        }) });
    }
    assert.equal((await exchange("wrong".repeat(10), endpoint)).status, 400);
    assert.equal((await exchange(verifier, origin + "/different")).status, 400);
    const token = await exchange(verifier, endpoint);
    const data = await token.json();
    assert.equal(token.status, 200, JSON.stringify(data));
    assert.equal(data.scope, approved.join(" "));
    return { token: data.access_token, clientId: client_id };
}

test("discover MCP tools anonymously and require OAuth for data", async () => {
    const fixture = isolate();
    const initialize = await fixture.rpc("initialize", { protocolVersion: protocol, capabilities: {}, clientInfo: { name: "Fixture", version: "1" } });
    assert.equal(initialize.status, 200);
    assert.equal((await initialize.json()).result.serverInfo.name, "Munetios Mail and Drive");
    const tools = await fixture.rpc("tools/list", {}).then(response => response.json());
    assert.deepEqual(tools.result.tools.map(tool => tool.name), ["search", "fetch"]);
    assert.ok(tools.result.tools[0].annotations.readOnlyHint);
    const unauthenticated = await fixture.rpc("tools/call", { name: "search", arguments: { query: "fixture" } });
    assert.equal(unauthenticated.status, 401);
    assert.match(unauthenticated.headers.get("WWW-Authenticate"), /oauth-protected-resource/);
    assert.deepEqual(fixture.calls, []);
    const resource = await fixture.request("/.well-known/oauth-protected-resource/mcp").then(response => response.json());
    assert.equal(resource.resource, endpoint);
});

test("OAuth PKCE binds approval to one account, enforces source scope, and supports revocation", async () => {
    const fixture = isolate();
    const { token } = await connect(fixture, ["mail.read"]);
    const result = await fixture.rpc("tools/call", { name: "search", arguments: { query: "fixture" } }, token).then(response => response.json());
    const search = JSON.parse(result.result.content[0].text);
    assert.equal(search.results[0].source, "mail");
    assert.deepEqual(fixture.calls, [["mail.search", "101", "fixture"]]);
    const blocked = await fixture.rpc("tools/call", { name: "fetch", arguments: { id: "drive:" + "a".repeat(22) } }, token).then(response => response.json());
    assert.equal(blocked.result.isError, true);
    assert.match(blocked.result._meta["mcp/www_authenticate"][0], /drive\.read/);
    const connection = await fixture.request("/connections", { headers: { Cookie: "fixture=owner" } });
    assert.equal(connection.status, 200);
    const html = await connection.text();
    const cookie = connection.headers.get("Set-Cookie").split(";", 1)[0];
    const revoke = await fixture.request("/connections", {
        method: "POST", headers: { Origin: origin, Cookie: "fixture=owner; " + cookie },
        body: new URLSearchParams({ csrf: input(html, "csrf"), grant: input(html, "grant") }),
    });
    assert.equal(revoke.status, 303);
    assert.equal((await fixture.rpc("tools/call", { name: "search", arguments: { query: "fixture" } }, token)).status, 401);
});

test("authorized Drive and Mail text reads return citations", async () => {
    const fixture = isolate();
    const { token } = await connect(fixture, ["mail.read", "drive.read"]);
    for (const [id, text] of [["drive:" + "a".repeat(22), "Isolated file"], ["mail:m_" + "a".repeat(15), "Isolated message"]]) {
        const call = await fixture.rpc("tools/call", { name: "fetch", arguments: { id } }, token).then(response => response.json());
        const result = JSON.parse(call.result.content[0].text);
        assert.equal(result.text, text);
        assert.match(result.url, /^https:\/\/(mail|drive)\.munetios\.com\//);
    }
    assert.deepEqual(fixture.calls, [["drive.read", "101"], ["mail.read", "101"]]);
});
