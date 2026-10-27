import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join, sep } from "node:path";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// The parent supplies an isolated copy and a quarantined environment.
globalThis.fetch = async () => { throw new Error("Unexpected network request in native mod probe"); };
const [engine, scenario] = process.argv.slice(2);
assert.ok(engine && scenario);
const load = (path) => import(pathToFileURL(join(engine, path)).href);
const { AuthStorage } = await load("dist/core/auth-storage.js");
const { ModelRuntime } = await load("dist/core/model-runtime.js");
const storage = AuthStorage.inMemory();
const runtime = await ModelRuntime.create({ credentials: storage, modelsPath: null, refreshOnCreate: false });
const login = (key) => runtime.login("anthropic", "api_key", {
	signal: new AbortController().signal,
	prompt: async () => key,
});

if (scenario === "launcher-seed" || scenario === "launcher-check") {
	const launch = () => execFileSync(process.execPath, [join(engine, "dist/bundle/cli.js"), "--list-models"], {
		cwd: process.env.HOME, encoding: "utf8",
		env: { ...process.env, NODE_OPTIONS: `--import ${pathToFileURL(join(import.meta.dirname, "anthropic-mod-offline.mjs")).href}` },
		timeout: 12_000, killSignal: "SIGKILL",
	});
	if (scenario === "launcher-seed") {
		const { RUNTIME_SNAPSHOT_MARKER, readRuntimeSnapshotMarker, getAgentDir } = await load("dist/bundle/chunks/chunk-7YO7VQZW.js");
		const manifest = JSON.parse(readFileSync(join(engine, "dist/bundle/runtime-manifest.json"), "utf8"));
		const installId = createHash("sha256").update(realpathSync(engine)).digest("hex").slice(0, 12);
		assert.ok(getAgentDir().startsWith(realpathSync(process.env.HOME) + sep));
		const snapshot = join(getAgentDir(), "runtime", `${manifest.buildId}-${installId}`);
		const path = join(snapshot, "dist/bundle/cli.js");
		mkdirSync(dirname(path), { recursive: true });
		assert.ok(realpathSync(dirname(path)).startsWith(realpathSync(process.env.HOME) + sep));
		writeFileSync(path, 'process.stdout.write("STALE_RUNTIME_USED\\\\n");', { flag: "wx" });
		writeFileSync(join(snapshot, RUNTIME_SNAPSHOT_MARKER), JSON.stringify({ buildId: manifest.buildId, installPackageDir: realpathSync(engine) }), { flag: "wx" });
		assert.equal(readRuntimeSnapshotMarker(snapshot)?.buildId, manifest.buildId);
		assert.ok(launch().includes("STALE_RUNTIME_USED"));
		console.log(JSON.stringify({ stockSnapshotUsed: true }));
	} else {
		const output = launch();
		assert.ok(!output.includes("STALE_RUNTIME_USED"));
		assert.ok(output.length > 0);
		console.log(JSON.stringify({ repairedInstallUsed: true }));
	}
} else if (scenario === "duplicate") {
	await login("fixture-first");
	await storage.modify("anthropic", (current) => ({ ...current, pinned: "default", fixtureMetadata: "preserved" }));
	const before = await storage.read("anthropic");
	let rejection;
	try { await login("fixture-first"); } catch (error) { rejection = error; }
	const after = await storage.read("anthropic");
	const duplicatePreserved = JSON.stringify(after) === JSON.stringify(before);
	const concurrent = await Promise.allSettled([login("fixture-second"), login("fixture-second")]);
	const rejected = concurrent.filter((entry) => entry.status === "rejected");
	console.log(JSON.stringify({
		duplicateRejected: rejection?.message === "Anthropic API key is already added.",
		duplicatePreserved,
		domain: rejection?.code,
		concurrentCommitted: concurrent.filter((entry) => entry.status === "fulfilled").length,
		concurrentRejected: rejected.length,
		slots: storage.listSlots("anthropic").map((slot) => slot.name),
		metadata: (await storage.read("anthropic")).fixtureMetadata,
		pinned: (await storage.read("anthropic")).pinned,
	}));
} else if (scenario === "bundle-duplicate") {
	const bundled = await load("dist/bundle/chunks/chunk-QG4SIVZW.js");
	assert.equal(typeof bundled.createModels, "function", `Bundled exports: ${Object.keys(bundled).join(",")}`);
	const models = bundled.createModels({ credentials: runtime.credentials });
	models.setProvider(runtime.models.getProvider("anthropic"));
	const interaction = { signal: new AbortController().signal, prompt: async () => "fixture-bundled" };
	await models.login("anthropic", "api_key", interaction);
	await assert.rejects(models.login("anthropic", "api_key", interaction), (error) => error.message === "Anthropic API key is already added.");
	assert.equal(storage.listSlots("anthropic").length, 1);
	console.log(JSON.stringify({ bundledDuplicateRejected: true }));
} else if (scenario === "account") {
	await login("fixture-first");
	await login("fixture-second");
	const { default: register } = await load("dist/core/extensions/builtin/account/index.js");
	let command;
	register({ registerCommand: (name, value) => { if (name === "account") command = value; } });
	assert.ok(command);
	const controller = new AbortController();
	const notices = [];
	let selectedCalls = 0;
	const context = (selections, input, confirm = false, mode = "tui") => ({
		hasUI: mode === "tui", mode, signal: controller.signal,
		modelRegistry: { authStorage: storage }, sessionManager: { getSessionId: () => "fixture-session" },
		ui: {
			notify: (message, level) => notices.push({ message, level }),
			select: async (_title, choices, options) => {
				selectedCalls++;
				assert.equal(mode, "tui");
				assert.equal(options?.signal, controller.signal);
				const answer = selections.shift();
				return typeof answer === "number" ? choices[answer] : answer;
			},
			input: async (_title, _placeholder, options) => { assert.equal(options?.signal, controller.signal); return input; },
			confirm: async (_title, _message, options) => { assert.equal(options?.signal, controller.signal); return confirm; },
		},
	});
	await command.handler("anthropic", context([0, "Pin", "Back"]));
	assert.equal((await storage.read("anthropic")).pinned, "default");
	await command.handler("anthropic", context([0, "Rename", "Back"], "Work"));
	assert.equal(storage.listSlots("anthropic")[0].displayName, "Work");
	await command.handler("anthropic", context([0, "Remove", "Back"], undefined, false));
	assert.equal(storage.listSlots("anthropic").length, 2);
	await command.handler("anthropic", context([0, "Unpin", "Back"]));
	assert.equal((await storage.read("anthropic")).pinned, undefined);
	await command.handler("anthropic", context([0, "Rename", "Back"], undefined));
	assert.equal(storage.listSlots("anthropic")[0].displayName, "Work");
	await command.handler("anthropic", context([0, "Remove", "Back"], undefined, true));
	assert.equal(storage.listSlots("anthropic").length, 1);
	await command.handler("anthropic", context([], undefined, false, "print"));
	const beforeExplicit = selectedCalls;
	await command.handler("anthropic list", context([], undefined));
	assert.equal(selectedCalls, beforeExplicit);
	assert.ok(notices.length > 0);
	assert.equal(notices.filter((notice) => notice.level === "error").length, 0);
	const completions = command.getArgumentCompletions("anthropic r");
	assert.deepEqual(completions.map((entry) => entry.value), ["anthropic reset", "anthropic remove", "anthropic rename"]);
	assert.equal(command.getArgumentCompletions("anthropic pin login-"), null);
	console.log(JSON.stringify({ picker: true, completion: true, noninteractive: true, cancellation: true }));
} else if (scenario === "naming" || scenario === "naming-cancel") {
	await login("fixture-first");
	const { initTheme } = await load("dist/modes/interactive/theme/theme.js");
	initTheme("dark", false);
	const { InteractiveMode } = await load("dist/modes/interactive/interactive-mode.js");
	const require = createRequire(join(engine, "package.json"));
	const { Container } = await import(pathToFileURL(require.resolve("@earendil-works/pi-tui")).href);
	const failures = [];
	let completed = 0, prompted = 0;
	const namingUI = {
		input: async () => {
			assert.equal(completed, 1);
			prompted++;
			return scenario === "naming-cancel" ? undefined : "Work";
		},
		notify: () => {},
	};
	const screen = {
		session: { model: undefined, modelRuntime: runtime, modelRegistry: { authStorage: storage, modelRuntime: runtime } },
		settingsManager: { getOrCreateDeviceId: () => "fixture-device" },
		ui: { setFocus: () => {}, requestRender: () => {} },
		editorContainer: new Container(), editor: {},
		loginProvider: InteractiveMode.prototype.loginProvider,
		showAuthPrompt: async () => "fixture-second",
		notifyAuthDialog: () => {},
		createExtensionUIContext: () => namingUI,
		completeProviderAuthentication: async () => { completed++; },
		showWarning: () => {},
		showLoginFailure: (failure) => failures.push(failure),
	};
	await InteractiveMode.prototype.showApiKeyLoginDialog.call(screen, "anthropic", "Anthropic");
	assert.deepEqual(failures, []);
	assert.equal(completed, 1);
	assert.equal(prompted, 1);
	assert.equal(storage.listSlots("anthropic").length, 2);
	assert.equal(storage.listSlots("anthropic")[1].displayName, scenario === "naming-cancel" ? undefined : "Work");
	console.log(JSON.stringify({ saved: true, prompted, cancelled: scenario === "naming-cancel" }));
} else {
	throw new Error(`Unknown probe: ${scenario}`);
}
