# Media tools

The `media` module loads by default in full installations and registers two
search-exposed tools in the `media` group:

- `media_ocr`: transcribe a local image with a native host vision completion.
- `media_generate_image`: generate images and return persistent project paths.

For lite installations, run `/mods modules on media` then `/mods reload`.
Disable it with `/mods modules off media` and `/mods reload`.
Find the tools with `tool_search` using `OCR`, `Codex image generation`, or `Grok
image generation`; they can also be invoked by name from eval:

```js
await tool.media_ocr({
  provider: "codex",
  path: "screenshots/invoice.png",
  // model: "<a vision model ID listed for chatgpt-subscription>",
});

await tool.media_generate_image({
  provider: "codex",
  prompt: "Draw a blue ceramic teapot on a plain white background.",
  filename: "teapot",
});

await tool.media_generate_image({
  provider: "grok",
  prompt: "Draw a blue ceramic teapot on a plain white background.",
});
```

## Authentication and explicit routing

Every invocation requires `provider`; there is no automatic provider choice,
fallback chain, paid fallback, or retry of a generation request.

| Tool provider | Host provider ID | Authentication | Generation default |
| --- | --- | --- | --- |
| `codex` | `chatgpt-subscription` | Existing ChatGPT Subscription OAuth | `gpt-image-2`, hosted by `gpt-6-astra` Responses |
| `grok` | `xai` | Existing xAI API key, including host-resolved `XAI_API_KEY` | `grok-imagine-image-2.0` |
| `openai` | `openai` | Existing OpenAI API key, including host-resolved `OPENAI_API_KEY` | `gpt-image-2` |

Use the host's `/login` flow for the selected provider. For Codex, choose
**ChatGPT Subscription**, not the paid OpenAI API-key provider. The host resolves
and refreshes credentials using its existing model runtime; this module never
copies tokens into configuration or implements its own login/refresh flow.
The installed host uses `chatgpt-subscription` as the canonical provider ID for
the older `openai-codex` route.

Codex generation posts to
`https://chatgpt.com/backend-api/codex/responses`, with a top-level Responses
model, nested `image_generation` tool/model, forced tool choice, `stream: true`,
and `store: false`. The OAuth access token is used as a bearer token; the ChatGPT
account claim is forwarded as `chatgpt-account-id` when present. Final
`response.completed` image results take precedence over streamed done items.
Partial images and truncated, failed, or incomplete streams are not saved.
This is the OpenClaw subscription transport, not `/v1/images/generations` with
an OAuth token.

`model` overrides the image model for generation. For Codex only,
`responses_model` overrides the hosting Responses model. An account that does
not support the default can explicitly select an entitled hosting model;
the module does not silently change models or providers.

Grok and OpenAI generation use their official fixed HTTPS API endpoints.
Grok explicitly requests `response_format: "b64_json"`; GPT Image's native
OpenAI response is already base64. Provider-returned URLs are never fetched.
The module uses host authentication and auth headers, but intentionally does
not route generation through custom base URLs, gateways, or proxies configured
as model-provider endpoints. Configure/select a supported official route.
Grok/OpenAI API calls, including OCR, can incur charges.

## OCR inputs and output

`path` is relative to the current project directory unless absolute. The file
must be regular, at most 20 MiB, and have PNG, JPEG, or WebP magic bytes.
Grok OCR accepts PNG/JPEG only, matching xAI's documented input formats.
Remote URLs and PDFs are not accepted.

`model` optionally selects an exact vision model ID within the chosen host
provider. Otherwise OCR uses the current model when it belongs to that provider
and accepts images, then the first available vision model from that same
provider. It never selects another provider. `prompt` optionally customizes the
transcription task. By default it requests faithful text, reading order, and
explicit uncertainty rather than invented text.

OCR uses `modelRegistry.modelRuntime.completeSimple`, preserving the host's
provider-specific image serialization and signed-in authentication. Its
completion has no tools, uses SSE, disables client retries, requests at most
8192 output tokens, and requests abort on provider-reported model substitution.
Truncation and empty/error results fail rather than pretending OCR completed.
OCR is model transcription, not a layout/OCR engine: accuracy and layout
preservation depend on the chosen vision model.

## Generated files and bounds

The generation result contains `paths`, canonical host `provider`, and requested
image `model`. Paths point into
`<project>/.omo/media/<unique-run-id>/<filename>-1.<actual-format>`.
They persist until explicitly removed; there is no retention job in this
module. No generated images are written to the system temporary directory.

`filename` is an optional stem (default `generated`), at most 80 characters,
using letters, digits, underscores, and hyphens. Paths, extensions, leading
punctuation, and traversal are rejected before any provider request.
Run directories are reserved exclusively and files use exclusive creation, so
repeated names do not overwrite earlier images. Output symlinks resolving
outside the project are rejected. Cancellation/write failure removes files
and the run directory created by that invocation. As with ordinary local
filesystem operations, hostile concurrent replacement of ancestor directories
is outside this module's filesystem contract.

Requests have a 180-second end-to-end cancellation signal, combined with the
tool's abort signal. Host operations are also raced against that signal.
Cancellation stops local processing/network activity but cannot guarantee
refund or cancellation of work already accepted by a provider.
Responses are capped at 48 MiB, each encoded image at 32 MiB base64,
and Codex streams at 512 events/four images. API generation requests one image.
Only canonical base64 PNG/JPEG/WebP payloads are saved, using the detected
format rather than assuming a file extension. Magic-byte checks identify the
format; they are not a full image decoder.

## Verification and sources

Run `bun test test/media.test.ts`. Fixtures cover tool registration, real
in-memory host OAuth/API-key resolution, Codex/Grok/OpenAI request contracts,
Codex terminal/done ordering, refusal/truncation/errors, bounded response reads,
event-driven cancellation, safe persistent output, and native Codex OCR wire
serialization (including the installed host's zstd request compression).

No live paid generation or live subscription generation was performed.
Synthetic wire fixtures prove serialization/parsing and filesystem behavior,
not account entitlement, quota, provider uptime, image quality, or transcription
accuracy.

Contracts inspected on October 18, 2026:

- xAI image generation:
  https://docs.x.ai/developers/model-capabilities/images/generation
- xAI image understanding:
  https://docs.x.ai/developers/model-capabilities/images/understanding
- OpenAI image generation tool:
  https://developers.openai.com/api/docs/guides/tools-image-generation
- OpenClaw subscription generation:
  https://github.com/openclaw/openclaw/blob/main/extensions/openai/image-generation-provider.ts
- OpenClaw stream reader:
  https://github.com/openclaw/openclaw/blob/main/extensions/openai/image-generation-codex-response.ts
- OpenClaw model defaults:
  https://github.com/openclaw/openclaw/blob/main/extensions/openai/default-models.ts

The ChatGPT backend transport is evidenced by OpenClaw upstream and the
installed host, rather than a public OpenAI subscription image API guarantee.
Provider contracts and model availability may change; overrides are explicit.
