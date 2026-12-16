import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importSetup } from "../src/modules/console/bundle.ts";
import { consoleSection } from "../src/modules/console/section.ts";
import { parseJsonc, readSetupState } from "../src/modules/console/state.ts";
import { cancellable, decodeImage, filename, image, saveImages } from "../src/modules/media/core.ts";
import { generateImages, parseApiImages, parseCodexImages, type GenerationRequest } from "../src/modules/media/providers.ts";
import { type MediaContext, mediaTools } from "../src/modules/media/index.ts";
import { configPath, normalize, readRunnerConfig, sshTarget, writeRunnerConfig } from "../src/modules/runner/config.ts";
import { readSpaces, recordSpace, remoteCommand, spaceForSession } from "../src/modules/runner/launch.ts";
import { parseProbe, rankRunners, type RunnerStatus } from "../src/modules/runner/remote.ts";
import { consoleBudgetFor, parseAnthropicConsoleBilling, parseAnthropicConsoleKeySuffixes, readConsoleCache, refreshConsoleCache } from "../src/modules/usage/providers/console.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function box(): string {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "ui-boundaries-")));
	dirs.push(dir);
	return dir;
}
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7XcAAAAASUVORK5CYII=";
const JPEG = Buffer.from([255, 216, 255, 224, 0, 16]).toString("base64");
const frame = (event: unknown) => `data: ${JSON.stringify(event)}\n\n`;
const imageItem = (result = PNG) => ({ type: "image_generation_call", status: "completed", result });
const completed = (output: unknown[] = [imageItem()]) => frame({ type: "response.completed", response: { status: "completed", output } });
const request = (provider: GenerationRequest["provider"]): GenerationRequest => ({
	provider, prompt: "fixture", model: "image-model", responsesModel: "responses-model", apiKey: "fixture-key", signal: new AbortController().signal,
});

test("image stream terminal snapshots win over stale image events and omitted snapshots recover done images", () => {
	expect(parseCodexImages((frame({ type: "response.output_item.done", item: imageItem(JPEG) }) + completed()).replace(/\n/g, "\r\n"))[0]?.mimeType).toBe("image/png");
	expect(parseCodexImages(frame({ type: "response.output_item.done", item: imageItem() }) + completed([]))).toHaveLength(1);
	expect(parseApiImages(JSON.stringify({ data: [{ b64_json: JPEG }] }))[0]?.extension).toBe("jpg");
});

test.each([
	frame({ type: "response.image_generation_call.partial_image", partial_image_b64: PNG }),
	frame({ type: "response.output_item.done", item: imageItem() }),
	frame({ type: "response.failed" }), frame({ type: "response.incomplete" }),
	completed([{ ...imageItem(), status: "failed" }]), completed([imageItem("!!!")]),
	completed(Array.from({ length: 5 }, () => imageItem())),
	"data: invalid-json\n\n", frame({ type: "response.created" }).repeat(513) + completed(),
])("malformed or incomplete image stream %# cannot produce output", wire => {
	expect(() => parseCodexImages(wire)).toThrow();
});

test.each([
	{ data: [{ url: "https://example.invalid/image.png" }] }, { data: [] },
	{ data: [{ b64_json: PNG }, { b64_json: PNG }] }, { data: [{ b64_json: "a===" }] },
])("image API response %# rejects URL downloads and invalid cardinality or bytes", value => {
	expect(() => parseApiImages(JSON.stringify(value))).toThrow();
});

test.each(["codex", "grok", "openai"] as const)("image provider %s builds the selected request without network or fallback", async provider => {
	const calls: Array<{ url: string; init: RequestInit }> = [];
	const images = await generateImages(request(provider), async (url, init) => {
		calls.push({ url, init });
		return new Response(provider === "codex" ? completed() : JSON.stringify({ data: [{ b64_json: PNG }] }));
	});
	expect(images[0]?.bytes).toEqual(Buffer.from(PNG, "base64"));
	expect(calls).toHaveLength(1);
	const call = calls[0];
	if (!call) throw new Error("Provider was not called");
	expect(new Headers(call.init.headers).get("authorization")).toBe("Bearer fixture-key");
	expect(call.init.redirect).toBe("error");
	const body: Record<string, unknown> = JSON.parse(String(call.init.body));
	expect(body.model).toBe(provider === "codex" ? "responses-model" : "image-model");
	if (provider === "codex") {
		expect(call.url).toBe("https://chatgpt.com/backend-api/codex/responses");
		expect(body).toMatchObject({ stream: true, store: false, tools: [{ type: "image_generation", model: "image-model" }] });
	} else {
		expect(call.url).toBe(provider === "grok" ? "https://api.x.ai/v1/images/generations" : "https://api.openai.com/v1/images/generations");
		expect(body.n).toBe(1);
	}
	let failedCalls = 0;
	await expect(generateImages(request(provider), async () => { failedCalls++; return new Response("private", { status: 403 }); })).rejects.toThrow("403");
	expect(failedCalls).toBe(1);
});

test("media_generate_image saves the generated image under the project's .omo/media", async () => {
	const cwd = box();
	const urls: string[] = [];
	const tool = mediaTools({ fetcher: async (url) => { urls.push(url); return new Response(completed()); } }).find(({ name }) => name === "media_generate_image");
	const ctx = { cwd, modelRegistry: {
		authStorage: { read: async () => ({ type: "oauth" }) },
		modelRuntime: { getAuth: async () => ({ auth: { apiKey: "fixture-key", headers: {} } }) },
	} } as unknown as MediaContext;
	const result = await tool?.execute("call", { provider: "codex", prompt: "fixture", filename: "fixture" }, new AbortController().signal, () => {}, ctx as never);
	const { paths } = result?.details as { paths: string[] };
	expect(urls).toEqual(["https://chatgpt.com/backend-api/codex/responses"]);
	expect(paths).toHaveLength(1);
	expect(paths[0]?.startsWith(join(cwd, ".omo", "media"))).toBe(true);
	expect(readFileSync(paths[0] ?? "")).toEqual(Buffer.from(PNG, "base64"));
});

test("image cancellation unblocks stalled reads on the exact abort event", async () => {
	const controller = new AbortController();
	const started = Promise.withResolvers<void>();
	let cancelled = false;
	const operation = generateImages({ ...request("codex"), signal: controller.signal }, async () => new Response(new ReadableStream({
		pull() { started.resolve(); }, cancel() { cancelled = true; },
	})));
	try {
		await started.promise;
		controller.abort(new Error("fixture-abort"));
		await expect(operation).rejects.toThrow("fixture-abort");
		expect(cancelled).toBe(true);
	} finally { controller.abort(); }
});

test("pre-aborted requests never call a provider and host cancellation rejects uncooperative work", async () => {
	const controller = new AbortController();
	controller.abort(new Error("fixture-abort"));
	await expect(generateImages({ ...request("grok"), signal: controller.signal }, async () => { throw new Error("Unexpected provider call"); })).rejects.toThrow("fixture-abort");
	const active = new AbortController();
	const result = cancellable(new Promise<never>(() => {}), active.signal);
	active.abort(new Error("cancel-host"));
	await expect(result).rejects.toThrow("cancel-host");
});

test("image saves preserve earlier runs, reserve private files, and refuse symlink escapes", async () => {
	const root = box();
	const files = [image(Buffer.from(PNG, "base64"))];
	const first = await saveImages(root, "same", files, new AbortController().signal);
	const second = await saveImages(root, "same", files, new AbortController().signal);
	expect(first[0]).not.toBe(second[0]);
	for (const path of [...first, ...second]) {
		expect(readFileSync(path)).toEqual(Buffer.from(PNG, "base64"));
		expect(statSync(path).mode & 0o777).toBe(0o600);
	}
	const escape = box();
	const outside = box();
	symlinkSync(outside, join(escape, ".omo"));
	await expect(saveImages(escape, "escape", files, new AbortController().signal)).rejects.toThrow();
	expect(readdirSync(outside)).toEqual([]);
});

test("cancelled image writes remove only their reserved output directory", async () => {
	const root = box();
	const controller = new AbortController();
	const output = { get bytes() { controller.abort(); return Buffer.from(PNG, "base64"); }, mimeType: "image/png", extension: "png" } as const;
	await expect(saveImages(root, "cancelled", [output], controller.signal)).rejects.toThrow();
	expect(readdirSync(join(root, ".omo", "media"))).toEqual([]);
	for (const name of ["../escape", "/absolute", "a/b", "a\\b", "hidden\0", "file.png", "."]) expect(() => filename(name)).toThrow();
	expect(() => decodeImage("a===")).toThrow();
});

test("setup parsing preserves JSONC string literals and redacts credentials from state", () => {
	const root = box();
	const home = join(root, "home");
	const agentDir = join(root, "agent");
	mkdirSync(join(home, ".omo"), { recursive: true });
	mkdirSync(agentDir);
	writeFileSync(join(home, ".omo", "omo.jsonc"), '{"models":{"z":{"model":"p/z",},"a":{"model":"p/a"}},"agents":{"audit":{"models":["a",],}},}');
	writeFileSync(join(agentDir, "settings.json"), '{"defaultProvider":"p","defaultModel":"a"}');
	writeFileSync(join(agentDir, "auth.json"), JSON.stringify({ p: { type: "oauth", pinned: "work", accounts: [{ name: "work", access: "ACCESS_SECRET", refresh: "REFRESH_SECRET" }] } }));
	writeFileSync(join(agentDir, "models.json"), JSON.stringify({ providers: { local: { apiKey: "API_SECRET", models: [{ id: "m" }] } } }));
	const state = readSetupState({ home, agentDir, dataDir: join(root, "data"), moduleInfo: [] });
	expect(state.errors).toEqual([]);
	expect(state.presets.map(preset => preset.name)).toEqual(["a", "z"]);
	expect(state.defaults).toEqual({ provider: "p", model: "a" });
	expect(state.providers[0]).toMatchObject({ id: "p", pinned: "work", accounts: [{ name: "work", blocked: false }] });
	expect(state.customProviders[0]).toMatchObject({ id: "local", hasKey: true, models: 1 });
	expect(JSON.stringify(state)).not.toMatch(/ACCESS_SECRET|REFRESH_SECRET|API_SECRET/);
	expect(parseJsonc('{"url":"https://example.test/x",/*c*/"a":[1,],}')).toEqual({ url: "https://example.test/x", a: [1] });
});

test("setup actions guard credential exports and imports before invoking side effects", async () => {
	const root = box();
	const calls: string[] = [];
	const section = consoleSection({ home: root, agentDir: root, dataDir: root, moduleInfo: () => [],
		exportSetup: async () => { calls.push("export"); return { filename: "bundle", data: Buffer.from("zip"), files: [] }; },
		importSetup: async () => { calls.push("import"); return { applied: true, actions: [] }; },
	});
	for (const context of [undefined, { remote: true }]) {
		await expect(section.action?.("export-setup", { withCredentials: true }, context)).rejects.toThrow();
		await expect(section.action?.("import-setup", { base64: "AA==" }, context)).rejects.toThrow();
	}
	expect(calls).toEqual([]);
	expect(await section.action?.("export-setup", {}, { remote: true })).toMatchObject({ bytes: 3 });
	expect(await section.action?.("import-setup", { base64: "AA==" }, { remote: false })).toMatchObject({ applied: true });
	expect(calls).toEqual(["export", "import"]);
	await expect(section.action?.("unknown", {}, { remote: false })).rejects.toThrow();
});

test("directory setup import previews without writes and preserves existing credentials", async () => {
	const root = box();
	const bundle = join(root, "bundle");
	const agentDir = join(root, "agent");
	const home = join(root, "home");
	mkdirSync(join(bundle, "credentials"), { recursive: true });
	mkdirSync(agentDir);
	writeFileSync(join(bundle, "manifest.json"), '{"format":1}');
	writeFileSync(join(bundle, "credentials", "auth.json"), '{"existing":{"key":"replace"},"new":{"key":"new-key"}}');
	writeFileSync(join(agentDir, "auth.json"), '{"existing":{"key":"keep"}}');
	const options = { agentDir, home, withCredentials: true, now: new Date("2026-10-01T00:00:00Z") };
	expect((await importSetup(bundle, { ...options, dryRun: true })).applied).toBe(false);
	expect(readFileSync(join(agentDir, "auth.json"), "utf8")).toBe('{"existing":{"key":"keep"}}');
	expect(existsSync(home)).toBe(false);
	expect((await importSetup(bundle, options)).applied).toBe(true);
	expect(JSON.parse(readFileSync(join(agentDir, "auth.json"), "utf8"))).toEqual({ existing: { key: "keep" }, new: { key: "new-key" } });
	expect(statSync(join(agentDir, "auth.json")).mode & 0o777).toBe(0o600);
});

const BILLING = "Example Org\nBilling\nCredit balance\n$0.00\n$200.00 promotional credit available\nSpend limits\n$0.00 spent\n0% used\nMonthly spend limit\n$200";
test("console billing caches actual balances and only associates matching key suffixes", async () => {
	const path = join(box(), "console.json");
	expect(parseAnthropicConsoleBilling(BILLING)).toMatchObject({ available: 200, cash: 0, promotional: 200, cap: 200, spent: 0 });
	expect(parseAnthropicConsoleKeySuffixes("sk-ant-...AAAA\nsk-ant-...BBBB")).toEqual(["AAAA", "BBBB"]);
	const cache = await refreshConsoleCache(path, { force: true, now: 100, readPages: async () => [BILLING, "sk-ant-...AAAA", "Go Plus Subscription\nRolling usage"] });
	expect(consoleBudgetFor(cache, "sk-ant-...AAAA")?.available).toBe(200);
	expect(consoleBudgetFor(cache, "sk-ant-...BBBB")).toBeUndefined();
	expect(readConsoleCache(path)).toEqual(cache);
	const reused = await refreshConsoleCache(path, { now: 101, readPages: async () => { throw new Error("Background reads must not open a browser"); } });
	expect(reused).toEqual(cache);
});

test("runner config rejects invalid or duplicate names and persists private normalized data", () => {
	const root = box();
	const path = configPath(root, {});
	const config = normalize({ provider: "ssh", runners: [{ name: "r1", ip: "10.0.0.5", user: "u" }], heavy: { minMinutes: 5 } });
	writeRunnerConfig(path, config);
	expect(readRunnerConfig(path)).toEqual(config);
	expect(statSync(path).mode & 0o777).toBe(0o600);
	expect(sshTarget(config.runners[0] ?? { name: "missing" })).toBe("u@10.0.0.5");
	expect(configPath(root, { OMO_RUNNER_CONFIG: "/custom.json" })).toBe("/custom.json");
	for (const input of [{ provider: "aws" }, { runners: [{ name: "bad name" }] }, { runners: [{ name: "r1" }, { name: "r1" }] }]) expect(() => normalize(input)).toThrow();
});

test("runner probe ranking and space matching avoid stale or foreign panes", () => {
	expect(parseProbe('noise\n{"cores":8,"load1":2.5,"sessions":[{"id":"s1","live":true},{"id":7}]}')).toMatchObject({ cores: 8, load1: 2.5, sessions: [{ id: "s1", live: true }] });
	const status = (name: string, extra: Partial<RunnerStatus> = {}): RunnerStatus => ({ runner: { name }, up: true, cores: 8, load1: 1, availMb: 8192, sessions: [], checkedAt: 0, ...extra });
	expect(rankRunners([status("down", { up: false }), status("loaded", { load1: 7 }), status("idle")]).map(status => status.runner.name)).toEqual(["idle", "loaded", "down"]);
	const path = join(box(), "spaces.json");
	recordSpace(path, { runner: "r1", remoteDir: "/repo", sessionId: "s1", paneId: "p1", workspaceId: "w1", openedAt: 0 });
	const session = { id: "s1", title: "", cwd: "/repo", last: "", lastAt: 0, file: "", live: true };
	expect(spaceForSession(readSpaces(path), [{ pane_id: "p1" }], { name: "r1" }, session)?.paneId).toBe("p1");
	expect(spaceForSession(readSpaces(path), [], { name: "r1" }, session)).toBeUndefined();
	expect(spaceForSession(readSpaces(path), [{ pane_id: "p1" }], { name: "other" }, session)).toBeUndefined();
	expect(remoteCommand({ name: "alias" }, "~/repo with space", { rebind: "~/.omo/session.jsonl" })).toBe('cd "$HOME"/\'repo with space\' && exec "$HOME"/\'.bun/bin/omo\' --rebind "$HOME"/\'.omo/session.jsonl\'');
});
