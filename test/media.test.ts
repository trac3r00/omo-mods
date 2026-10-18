import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ToolDefinition } from "@code-yeongyu/senpi";
import { AuthStorage } from "../.host/senpi/dist/core/auth-storage.js";
import { ModelRegistry } from "../.host/senpi/dist/core/model-registry.js";
import { cancellable, decodeImage, filename, image, saveImages } from "../src/modules/media/core.ts";
import mediaModule, { mediaTools, runGeneration, runOcr, type MediaContext } from "../src/modules/media/index.ts";
import { generateImages, parseApiImages, parseCodexImages, type GenerationRequest, type MediaProvider } from "../src/modules/media/providers.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7XcAAAAASUVORK5CYII=";
const JPEG = Buffer.from([255, 216, 255, 224, 0, 16]).toString("base64");
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function project(): string {
	const dir = mkdtempSync(join(tmpdir(), "omo-media-test-"));
	dirs.push(dir);
	return realpathSync(dir);
}
function frame(event: unknown): string { return `data: ${JSON.stringify(event)}\n\n`; }
const imageItem = (result = PNG) => ({ id: "ig_1", type: "image_generation_call", status: "completed", result });
function completed(output: readonly unknown[] = [imageItem()]): string {
	return frame({ type: "response.completed", response: { status: "completed", output } });
}
const jwt = `e30.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "account-fixture" } })).toString("base64url")}.signature`;
function registry(): ModelRegistry {
	return ModelRegistry.inMemory(AuthStorage.inMemory({
		"chatgpt-subscription": { type: "oauth", access: jwt, refresh: "fixture-refresh", expires: 4_102_444_800_000 },
		xai: { type: "api_key", key: "fixture-xai" },
		openai: { type: "api_key", key: "fixture-openai" },
	}));
}
function context(): MediaContext { return { cwd: project(), model: undefined, modelRegistry: registry() }; }
function request(provider: MediaProvider): GenerationRequest {
	return { provider, prompt: "test image", model: provider === "grok" ? "grok-imagine-image-2.0" : "gpt-image-2", responsesModel: "gpt-6-astra", apiKey: jwt, signal: new AbortController().signal };
}

test("registers both searchable media tools with explicit provider schemas", () => {
	// Given
	const registered: (Pick<ToolDefinition, "name" | "exposure" | "searchGroup" | "parameters"> & { readonly hasExecute: boolean })[] = [];
	// When
	mediaModule({ registerTool: (tool) => { registered.push({ name: tool.name, exposure: tool.exposure, searchGroup: tool.searchGroup, parameters: tool.parameters, hasExecute: typeof tool.execute === "function" }); } });
	// Then
	expect(registered.map((tool) => tool.name)).toEqual(["media_ocr", "media_generate_image"]);
	for (const tool of registered) {
		expect(tool.exposure).toBe("search");
		expect(tool.searchGroup).toBe("media");
		expect(tool.parameters).toMatchObject({ required: expect.arrayContaining(["provider"]), additionalProperties: false });
		expect(tool.hasExecute).toBe(true);
	}
});

test("sends Codex OAuth to subscription Responses with nested image model and account header", async () => {
	// Given
	let urlSeen = "";
	let initSeen: RequestInit | undefined;
	const ctx = context();
	// When
	const result = await runGeneration({ provider: "codex", prompt: "test", filename: "fixture" }, ctx, undefined, {
		fetcher: async (url, init) => {
			urlSeen = url;
			initSeen = init;
			return new Response(frame({ type: "response.output_item.done", item: imageItem() }) + completed());
		},
	});
	// Then: real host OAuth resolution, synthetic provider wire, real project output.
	expect(urlSeen).toBe("https://chatgpt.com/backend-api/codex/responses");
	const headers = new Headers(initSeen?.headers);
	expect(headers.get("authorization")).toBe(`Bearer ${jwt}`);
	expect(headers.get("chatgpt-account-id")).toBe("account-fixture");
	expect(headers.get("accept")).toBe("text/event-stream");
	expect(JSON.parse(String(initSeen?.body))).toMatchObject({
		model: "gpt-6-astra", stream: true, store: false,
		tools: [{ type: "image_generation", model: "gpt-image-2", output_format: "png" }],
		tool_choice: { type: "image_generation" },
	});
	expect(result.provider).toBe("chatgpt-subscription");
	expect(result.paths).toHaveLength(1);
	const path = result.paths[0];
	if (!path) throw new Error("Missing generated fixture path");
	expect(relative(ctx.cwd, path).startsWith(".omo/media/")).toBe(true);
	expect(readFileSync(path)).toEqual(Buffer.from(PNG, "base64"));
	expect(initSeen?.redirect).toBe("error");
});

test.each(["grok", "openai"] as const)("uses explicit %s API and parses base64 without URL downloads", async (provider) => {
	// Given
	let seen: RequestInit | undefined;
	let urlSeen = "";
	const ctx = context();
	// When
	const result = await runGeneration({ provider, prompt: "fixture" }, ctx, undefined, {
		fetcher: async (url, init) => {
			urlSeen = url;
			seen = init;
			return Response.json({ data: [{ b64_json: JPEG }] });
		},
	});
	// Then
	expect(urlSeen).toBe(provider === "grok" ? "https://api.x.ai/v1/images/generations" : "https://api.openai.com/v1/images/generations");
	expect(JSON.parse(String(seen?.body))).toMatchObject(provider === "grok"
		? { model: "grok-imagine-image-2.0", n: 1, response_format: "b64_json" }
		: { model: "gpt-image-2", n: 1, output_format: "png" });
	expect(new Headers(seen?.headers).get("authorization")).toBe(`Bearer fixture-${provider === "grok" ? "xai" : "openai"}`);
	expect(result.paths[0]?.endsWith(".jpg")).toBe(true);
});

test("uses terminal image snapshot rather than duplicate or stale done events", () => {
	// Given
	const stream = frame({ type: "response.output_item.done", item: imageItem(JPEG) }) + completed();
	// When
	const images = parseCodexImages(stream.replace(/\n/g, "\r\n"));
	// Then
	expect(images).toHaveLength(1);
	expect(images[0]?.mimeType).toBe("image/png");
});

test("recovers done image when completed output omits it", () => {
	// Given
	const stream = frame({ type: "response.output_item.done", item: imageItem() }) + completed([]);
	// When
	const images = parseCodexImages(stream);
	// Then
	expect(images).toHaveLength(1);
});

test.each([
	frame({ type: "response.image_generation_call.partial_image", partial_image_b64: PNG }),
	frame({ type: "response.output_item.done", item: imageItem() }),
	frame({ type: "response.failed", response: { error: { message: "denied" } } }),
	frame({ type: "response.incomplete" }),
	completed([{ ...imageItem(), status: "failed" }]),
	completed([{ type: "message", content: [{ type: "refusal", refusal: "No image" }] }]),
	completed([{ ...imageItem(), result: "!!!" }]),
	completed([imageItem(), imageItem(), imageItem(), imageItem(), imageItem()]),
	"data: invalid-json\n\n",
])("rejects incomplete, refused, or malformed Codex stream %#", (wire) => {
	// Given / When / Then
	expect(() => parseCodexImages(wire)).toThrow();
});

test("enforces Codex stream event bound before accepting a terminal image", () => {
	// Given
	const wire = frame({ type: "response.created" }).repeat(513) + completed();
	// When / Then
	expect(() => parseCodexImages(wire)).toThrow("512");
});

test.each([
	{ data: [{ url: "https://example.invalid/image.png" }] },
	{ data: [] }, { data: [{ b64_json: PNG }, { b64_json: PNG }] },
	{ data: [{ b64_json: Buffer.from("not an image").toString("base64") }] },
	{ error: { message: "no" } },
])("rejects malformed API result without downloading remote URLs %#", (fixture) => {
	// Given / When / Then
	expect(() => parseApiImages(JSON.stringify(fixture))).toThrow();
});

test("rejects missing selected auth rather than trying a configured paid provider", async () => {
	// Given
	const ctx = context();
	await ctx.modelRegistry.modelRuntime.logout("chatgpt-subscription");
	let calls = 0;
	// When / Then
	await expect(runGeneration({ provider: "codex", prompt: "fixture" }, ctx, undefined, {
		fetcher: async () => { calls++; throw new Error("Must not fetch"); },
	})).rejects.toThrow("chatgpt-subscription");
	expect(calls).toBe(0);
});

test("does not retry or fall back after provider authentication failure", async () => {
	// Given
	let calls = 0;
	// When / Then
	await expect(runGeneration({ provider: "codex", prompt: "fixture" }, context(), undefined, {
		fetcher: async () => { calls++; return new Response("sensitive body", { status: 403 }); },
	})).rejects.toThrow("HTTP 403");
	expect(calls).toBe(1);
});

test("honors pre-aborted cancellation before resolving auth or generating files", async () => {
	// Given
	const ctx = context();
	const controller = new AbortController();
	controller.abort(new Error("cancel fixture"));
	let calls = 0;
	// When / Then
	await expect(runGeneration({ provider: "grok", prompt: "fixture" }, ctx, controller.signal, {
		fetcher: async () => { calls++; throw new Error("Must not fetch"); },
	})).rejects.toThrow("cancel fixture");
	expect(calls).toBe(0);
	expect(readdirSync(ctx.cwd)).toEqual([]);
});

test("cancels stalled response reads on an exact abort event", async () => {
	// Given
	const controller = new AbortController();
	let started: () => void = () => {};
	const ready = new Promise<void>((resolve) => { started = resolve; });
	let cancelled = false;
	const operation = generateImages({ ...request("codex"), signal: controller.signal }, async () => new Response(new ReadableStream({
		pull() { started(); },
		cancel() { cancelled = true; },
	})));
	await ready;
	// When
	controller.abort(new Error("cancel stream"));
	// Then
	await expect(operation).rejects.toThrow("cancel stream");
	expect(cancelled).toBe(true);
});

test("bounds HTTP body reads before parsing oversized provider data", async () => {
	// Given
	let cancelled = false;
	const body = new ReadableStream<Uint8Array>({
		start(controller) { controller.enqueue(new Uint8Array(48 * 1024 * 1024 + 1)); },
		cancel() { cancelled = true; },
	});
	// When / Then
	await expect(generateImages(request("grok"), async () => new Response(body))).rejects.toThrow("48 MiB");
	expect(cancelled).toBe(true);
});

test("cancels host operations that do not observe their signal", async () => {
	// Given
	const controller = new AbortController();
	const result = cancellable(new Promise<never>(() => {}), controller.signal);
	// When
	controller.abort(new Error("cancel host"));
	// Then
	await expect(result).rejects.toThrow("cancel host");
});

test("preserves images across repeated calls with the same filename", async () => {
	// Given
	const cwd = project();
	const files = [image(Buffer.from(PNG, "base64"))];
	const first = await saveImages(cwd, "same", files, new AbortController().signal);
	// When
	const second = await saveImages(cwd, "same", files, new AbortController().signal);
	// Then
	expect(second[0]).not.toBe(first[0]);
	for (const path of [...first, ...second]) expect(readFileSync(path)).toEqual(Buffer.from(PNG, "base64"));
});

test("refuses an output directory symlink escaping the project", async () => {
	// Given
	const cwd = project();
	const outside = project();
	symlinkSync(outside, join(cwd, ".omo"));
	// When / Then
	await expect(saveImages(cwd, "fixture", [image(Buffer.from(PNG, "base64"))], new AbortController().signal)).rejects.toThrow("outside");
	expect(readdirSync(outside)).toEqual([]);
});

test("removes the owned run directory when an image write is cancelled", async () => {
	// Given: abort after exclusive file creation, before writing image bytes.
	const cwd = project();
	const controller = new AbortController();
	const result = {
		get bytes() { controller.abort(new Error("cancel write")); return Buffer.from(PNG, "base64"); },
		mimeType: "image/png",
		extension: "png",
	} as const;
	// When / Then
	await expect(saveImages(cwd, "cancelled", [result], controller.signal)).rejects.toThrow();
	expect(readdirSync(join(cwd, ".omo", "media"))).toEqual([]);
});

test.each(["../escape", "/absolute", "with.png", "a/b", "a\\b", "hidden\u0000", "."])("rejects unsafe filename %j", (name) => {
	// Given / When / Then
	expect(() => filename(name)).toThrow();
});

test("rejects invalid base64 before byte decoding", () => {
	// Given / When / Then
	expect(() => decodeImage("a===")).toThrow();
});

test("OCR uses the selected native vision model and preserves extracted text", async () => {
	// Given: real registry and a narrow completion seam, without network access.
	const ctx = context();
	writeFileSync(join(ctx.cwd, "source.png"), Buffer.from(PNG, "base64"));
	const model = ctx.modelRegistry.getAll().find((item) => item.provider === "chatgpt-subscription" && item.input.includes("image"));
	if (!model) throw new Error("Missing host subscription vision model");
	let seen: unknown;
	ctx.modelRegistry.modelRuntime.completeSimple = async (selected, content, options): Promise<AssistantMessage> => {
		seen = { provider: selected.provider, model: selected.id, content, options };
		return {
			role: "assistant", api: selected.api, provider: selected.provider, model: selected.id,
			content: [{ type: "text", text: "Invoice\nTotal: 42" }], stopReason: "stop", timestamp: 0,
			usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		};
	};
	// When
	const result = await runOcr({ provider: "codex", model: model.id, path: "source.png" }, ctx);
	// Then
	expect(result).toEqual({ text: "Invoice\nTotal: 42", provider: "chatgpt-subscription", model: model.id });
	expect(seen).toMatchObject({
		provider: "chatgpt-subscription", model: model.id,
		content: { messages: [{ role: "user", content: [{ type: "text" }, { type: "image", mimeType: "image/png", data: PNG }] }] },
		options: { maxRetries: 0, timeoutMs: 180000, abortServerSideFallback: true, transport: "sse" },
	});
});

test("OCR rejects text-only models before making a native completion", async () => {
	// Given
	const ctx = context();
	ctx.modelRegistry.registerProvider("xai", { models: [{ id: "text-fixture", name: "Text", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1000, maxTokens: 100 }] });
	// When / Then
	await expect(runOcr({ provider: "grok", model: "text-fixture", path: "missing.png" }, ctx)).rejects.toThrow("vision model");
});

test("OCR sends a base64 image through the real native Codex HTTP builder", async () => {
	// Given
	const ctx = context();
	writeFileSync(join(ctx.cwd, "source.png"), Buffer.from(PNG, "base64"));
	const model = ctx.modelRegistry.getAll().find((item) => item.provider === "chatgpt-subscription" && item.input.includes("image"));
	if (!model) throw new Error("Missing host subscription vision model");
	const native = ctx.modelRegistry.modelRuntime.completeSimple.bind(ctx.modelRegistry.modelRuntime);
	let payload: unknown;
	const fetcher = Object.assign(async (_input: RequestInfo | URL, init?: RequestInit) => {
		const body = init?.body;
		if (typeof body === "string") payload = JSON.parse(body);
		else if (body instanceof ArrayBuffer) payload = JSON.parse(zstdDecompressSync(Buffer.from(body)).toString("utf8"));
		else throw new Error("Unexpected native request body");
		return Response.json({ error: { message: "wire-capture-only" } }, { status: 400 });
	}, { preconnect: fetch.preconnect });
	ctx.modelRegistry.modelRuntime.completeSimple = (selected, content, options) => native(selected, content, { ...options, fetch: fetcher });
	// When / Then: capture-only response must fail, while asserting the actual host wire.
	await expect(runOcr({ provider: "codex", model: model.id, path: "source.png" }, ctx)).rejects.toThrow("OCR failed");
	expect(payload).toMatchObject({ model: model.id, input: [{ role: "user", content: [{ type: "input_text" }, { type: "input_image", image_url: `data:image/png;base64,${PNG}` }] }] });
});

test("does not create output files for invalid generation arguments", async () => {
	// Given
	const ctx = context();
	// When / Then
	await expect(runGeneration({ provider: "grok", prompt: "fixture", filename: "../escape" }, ctx)).rejects.toThrow();
	expect(readdirSync(ctx.cwd)).toEqual([]);
	expect(mediaTools()).toHaveLength(2);
});
