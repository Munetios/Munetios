const models = new Map([
  ["gpt-oss-20b", { name: "GPT-OSS 20B", bindingId: "@cf/openai/gpt-oss-20b", tokenField: "max_tokens" }],
  ["gpt-oss-120b", { name: "GPT-OSS 120B", bindingId: "@cf/openai/gpt-oss-120b", tokenField: "max_tokens" }],
  ["qwen3.8-27b", { name: "Qwen 3.8 27B", bindingId: "@cf/qwen/qwen3.8-27b", tokenField: "max_completion_tokens" }],
]);
const roles = new Set(["system", "user", "assistant"]);
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const encoder = new TextEncoder();

function json(data, status = 200, extraHeaders = {}) {
  return Response.json(data, { status, headers: { ...headers, ...extraHeaders } });
}

function error(code, message, status, extraHeaders) {
  return json({ error: { code, message } }, status, extraHeaders);
}

async function authorized(request, secret) {
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get("Authorization") || "")?.[1];
  if (!token) return false;
  const [expected, actual] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(secret)),
    crypto.subtle.digest("SHA-256", encoder.encode(token)),
  ]);
  const expectedBytes = new Uint8Array(expected);
  const actualBytes = new Uint8Array(actual);
  let mismatch = 0;
  for (let index = 0; index < expectedBytes.length; index++) mismatch |= expectedBytes[index] ^ actualBytes[index];
  return mismatch === 0;
}

function readChat(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { model, messages, stream = false, max_output_tokens: maxOutputTokens } = body;
  if (typeof model !== "string" || typeof stream !== "boolean" || !Array.isArray(messages) || !messages.length) return null;
  if (maxOutputTokens !== undefined && (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1)) return null;
  if (!messages.every((message) => roles.has(message?.role) && typeof message.content === "string" && message.content.trim())) return null;
  if (!messages.some(({ role }) => role === "user")) return null;
  return { model, messages: messages.map(({ role, content }) => ({ role, content })), stream, maxOutputTokens };
}

function completionText(result) {
  const chatText = result?.choices?.[0]?.message?.content;
  if (typeof chatText === "string") return chatText;
  if (typeof result?.response === "string") return result.response;
  if (typeof result?.output_text === "string") return result.output_text;
  if (!Array.isArray(result?.output)) return null;
  const text = result.output.flatMap((entry) => entry?.type === "message" && Array.isArray(entry.content) ? entry.content : [])
    .filter((entry) => entry?.type === "output_text" && typeof entry.text === "string")
    .map((entry) => entry.text);
  return text.length ? text.join("\n") : null;
}

async function chat(request, env) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return error("unsupported_media_type", "Send an application/json request.", 415);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return error("invalid_json", "Send a valid JSON request.", 400);
  }
  const input = readChat(body);
  if (!input) return error("invalid_chat", "Supply a model and text messages with at least one user message.", 400);
  const model = models.get(input.model);
  if (!model) return error("unknown_model", "Choose a model from /v1/models.", 404);

  try {
    const options = { messages: input.messages, stream: input.stream };
    if (input.maxOutputTokens !== undefined) options[model.tokenField] = input.maxOutputTokens;
    const result = await env.AI.run(model.bindingId, options);
    if (input.stream && result instanceof ReadableStream) {
      return new Response(result, {
        headers: { ...headers, "Content-Type": "text/event-stream; charset=utf-8", "X-Munetios-Model": input.model },
      });
    }
    if (!input.stream) {
      const text = completionText(result);
      if (text !== null) {
        return json({
          model: input.model,
          text,
          finish_reason: result.choices?.[0]?.finish_reason ?? result.incomplete_details?.reason ?? result.status ?? null,
          usage: result.usage ?? null,
        });
      }
    }
    return error("invalid_model_response", "The model returned an unexpected response.", 502);
  } catch (failure) {
    if (failure?.status === 429 || failure?.statusCode === 429) {
      return error("rate_limited", "The model is rate limited. Try again shortly.", 429);
    }
    return error("model_unavailable", "The model is temporarily unavailable.", 502);
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/health") {
      if (request.method !== "GET") return error("method_not_allowed", "Use GET.", 405, { Allow: "GET" });
      const ready = Boolean(env.AI?.run && env.MUNETIOS_AI_TOKEN);
      return json({ service: "Munetios AI", status: ready ? "ready" : "unconfigured" }, ready ? 200 : 503);
    }
    if (pathname !== "/v1/models" && pathname !== "/v1/chat") return error("not_found", "Endpoint not found.", 404);
    const method = pathname === "/v1/models" ? "GET" : "POST";
    if (request.method !== method) return error("method_not_allowed", "Use " + method + ".", 405, { Allow: method });
    if (!env.AI?.run || !env.MUNETIOS_AI_TOKEN) return error("unconfigured", "Munetios AI is unconfigured.", 503);
    if (!(await authorized(request, env.MUNETIOS_AI_TOKEN))) {
      return error("unauthorized", "Supply a valid bearer token.", 401, { "WWW-Authenticate": "Bearer" });
    }
    if (pathname === "/v1/models") {
      return json({ models: Array.from(models, ([id, { name }]) => ({ id, name })) });
    }
    return chat(request, env);
  },
};
