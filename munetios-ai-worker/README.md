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
