# Munetios AI Worker

This Worker serves GPT-OSS 20B, GPT-OSS 120B, and Qwen 3.8 27B via the Cloudflare Workers AI binding. Cloudflare manages the model weights and runs inference on its GPUs.

Run Wrangler from this directory. Set `MUNETIOS_AI_TOKEN` as a Worker secret and keep it in the calling server's environment. For local development, set it in an ignored `.dev.vars` file. Wrangler can invoke the live Workers AI binding during development, which uses the account's inference quota.

| Method | Route | Response |
| --- | --- | --- |
| GET | `/health` | Configuration status |
| GET | `/v1/models` | Available model IDs and names |
| POST | `/v1/chat` | Model reply and usage, or an SSE stream |

Send `Authorization: Bearer <token>` to the `/v1/` routes. Send JSON to the chat route.

```json
{
  "model": "gpt-oss-20b",
  "messages": [{ "role": "user", "content": "Explain why the sky is blue." }]
}
```

Optionally include `max_output_tokens` to set the model's generation limit. Replies use `model`, `text`, `finish_reason`, and `usage`. With `stream: true`, the Worker sends the complete approved reply as one SSE data event followed by `[DONE]`.

[Llama Guard 3](https://developers.cloudflare.com/workers-ai/models/llama-guard-3-8b/) checks the supplied conversation before inference and the generated reply before delivery. Flagged content returns `403 content_blocked`. A failed or unrecognized safety check returns `503 moderation_unavailable`.

Validate the Worker bundle with `npx wrangler deploy --dry-run`.

## Munetios AI in Mail and OmniWrite (`Assist` entrypoint)

The private `Assist` entrypoint powers Help me write, the writing tools, and AI overviews in Munetios Mail and Munetios OmniWrite. The beta frontend Worker (`developer-beta/`) reaches it through the `AI_ASSIST` service binding and forwards `/api/ai/assist` and `/api/ai/assist/status` to it. Named entrypoints aren't reachable over HTTP, so these routes have no public URL here and need no bearer token.

- **Model:** GPT-OSS 20B (`@cf/openai/gpt-oss-20b`) with low reasoning effort, streamed token by token as server-sent events (`status`, `delta`, `done`, `blocked`, `error`).
- **Safety (fails closed):** local rules, then Llama Guard 3 on the request (run at the same time as generation, with tokens held back until it passes), on the reply every 800 characters while it streams, and on the finished reply. Clients only insert text after the final `done` event.
- **Privacy:** requests are handled in memory and nothing is stored or logged.

`assist.mjs` uses the same rules and prompts as the Node `ai-server`, which runs Munetios AI against a self-hosted GPT-OSS server.
