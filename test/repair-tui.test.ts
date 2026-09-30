import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { repair, repairStatus, type RepairOptions } from "../src/modules/repair/engine.ts";
import type { RepairFile, RepairRecipe } from "../src/modules/repair/types.ts";
import { recipe as senpiRecipe } from "../src/modules/repair/recipes/2026.9.29-5.ts";
import { tree } from "./repair-fixture.ts";

const roots: string[] = [];
const ENGINE_VERSION = "2026.9.29-5";
const AI_VERSION = "2026.9.29-5";
const TUI_VERSION = "2026.9.29-5";
const TUI_FILE = "node_modules/@earendil-works/pi-tui/dist/terminal.js";
const original = "export const cursorQuery = \"\\x1b[?6n\";\n";
const repaired = "export const cursorQuery = \"\\x1b[6n\";\n";
const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
const tuiRecipe: RepairRecipe & { tuiVersion: string } = {
	engineVersion: ENGINE_VERSION,
	aiVersion: AI_VERSION,
	tuiVersion: TUI_VERSION,
	files: [{
		path: TUI_FILE,
		beforeSha256: sha(original),
		afterSha256: sha(repaired),
		edits: [{ before: "\\x1b[?6n", after: "\\x1b[6n" }],
	}],
};

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function put(path: string, text: string): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
}

function fixture(layout: "nested" | "hoisted"): RepairOptions & {
	root: string;
	engineRoot: string;
	stateRoot: string;
	tuiRoot: string;
	tuiTarget: string;
} {
	const root = mkdtempSync(join(tmpdir(), "omo-repair-tui-"));
	roots.push(root);
	const engineRoot = layout === "nested"
		? join(root, "node_modules/omo-ai/node_modules/@code-yeongyu/senpi")
		: join(root, "node_modules/@code-yeongyu/senpi");
	const tuiRoot = layout === "nested"
		? join(engineRoot, "node_modules/@earendil-works/pi-tui")
		: join(root, "node_modules/@earendil-works/pi-tui");
	const tuiTarget = join(tuiRoot, "dist/terminal.js");
	put(join(root, "node_modules/omo-ai/package.json"), JSON.stringify({ name: "omo-ai", version: "5.1.4" }));
	put(join(engineRoot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi", version: ENGINE_VERSION }));
	put(join(engineRoot, "node_modules/@earendil-works/pi-ai/package.json"), JSON.stringify({ name: "@code-yeongyu/senpi-ai", version: AI_VERSION }));
	put(join(tuiRoot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi-tui", version: TUI_VERSION }));
	put(tuiTarget, original);
	return {
		root,
		engineRoot,
		stateRoot: join(root, "state"),
		tuiRoot,
		tuiTarget,
		recipes: [tuiRecipe],
		consumers: async () => [],
	};
}

interface CursorProbe {
	request?: string;
	issueCursorQuery(): void;
}

interface MouseProbe {
	stopped: boolean;
	events: (boolean | string)[];
	mouseLeases: Map<symbol, unknown>;
	acquireMouseCapture(reason: string): () => void;
	transferMouseCaptureTo(next: MouseProbe): void;
	resetMouseCaptureState(): void;
	start(): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function exported(namespace: unknown, name: string): unknown {
	if (!isRecord(namespace)) throw new Error("Native recipe module did not load");
	return namespace[name];
}

function extractBlock(source: string, signature: string): string | undefined {
	const start = source.indexOf(signature);
	if (start < 0) return undefined;
	const open = source.indexOf("{", start);
	if (open < 0) return undefined;
	let depth = 0;
	for (let index = open; index < source.length; index++) {
		if (source[index] === "{") depth++;
		if (source[index] === "}" && --depth === 0) return source.slice(start, index + 1);
	}
	return undefined;
}

function isCursorProbe(value: unknown): value is CursorProbe {
	return isRecord(value) && typeof value.issueCursorQuery === "function"
		&& (value.request === undefined || typeof value.request === "string");
}

function isMouseProbe(value: unknown): value is MouseProbe {
	return isRecord(value) && value.mouseLeases instanceof Map && Array.isArray(value.events)
		&& typeof value.acquireMouseCapture === "function" && typeof value.transferMouseCaptureTo === "function"
		&& typeof value.resetMouseCaptureState === "function" && typeof value.start === "function";
}

test.each(["nested", "hoisted"] as const)("repairs the exact %s pi-tui package", async (layout) => {
	// Given: exact engine, pi-ai, and pi-tui package manifests in a disposable install.
	const f = fixture(layout);

	// When: the versioned repair is applied and reverted.
	expect(repairStatus(f).state).toBe("pristine");
	expect((await repair("apply", f)).state).toBe("patched");

	// Then: only the Node-resolved pi-tui file changes, and revert restores its input bytes.
	expect(readFileSync(f.tuiTarget, "utf8")).toBe(repaired);
	expect((await repair("revert", f)).state).toBe("pristine");
	expect(readFileSync(f.tuiTarget, "utf8")).toBe(original);
});

test("a different installed pi-tui version makes zero writes", async () => {
	// Given: a hoisted pi-tui fork whose version differs from the recipe.
	const f = fixture("hoisted");
	put(join(f.tuiRoot, "package.json"), JSON.stringify({ name: "@code-yeongyu/senpi-tui", version: "2026.9.28-7" }));
	const snapshot = tree(f.root);

	// When: status and apply inspect the unsupported installation.
	expect(repairStatus(f).state).toBe("unsupported");
	await expect(repair("apply", f)).rejects.toThrow();

	// Then: neither runtime files nor transaction state were created or changed.
	expect(tree(f.root)).toEqual(snapshot);
});

test("a prior pi-tui post-image upgrades and reverts to its exact bytes", async () => {
	// Given: an installation holding a reviewed earlier pi-tui post-image.
	const f = fixture("hoisted");
	const earlier = "export const cursorQuery = \"\\x1b[6n\";\n";
	const latest = "export const cursorQuery = \"\\x1b[6n\";\nexport const transferLease = true;\n";
	const originalFile = tuiRecipe.files[0];
	if (!originalFile) throw new Error("The pi-tui test recipe must contain a file");
	const upgradedRecipe = {
		...tuiRecipe,
		files: [{
			...originalFile,
			afterSha256: sha(latest),
			edits: [{ before: "\\x1b[?6n", after: "\\x1b[6n" }, { before: ";\n", after: ";\nexport const transferLease = true;\n" }],
			superseded: [{ afterSha256: sha(earlier), edits: [{ before: ";\n", after: ";\nexport const transferLease = true;\n" }] }],
		}],
	};
	f.recipes = [upgradedRecipe];
	put(f.tuiTarget, earlier);

	// When: the new recipe is applied and then reverted.
	expect(repairStatus(f).state).toBe("outdated");
	expect((await repair("apply", f)).state).toBe("patched");
	expect(readFileSync(f.tuiTarget, "utf8")).toBe(latest);

	// Then: reverting returns exactly to the prior reviewed post-image.
	expect((await repair("revert", f)).state).toBe("outdated");
	expect(readFileSync(f.tuiTarget, "utf8")).toBe(earlier);
});

test("the native recipe parses Herdr CPR and transfers a mounted widget lease", async () => {
	// Given: the exact source fragments that the released repair installs.
	const nativeRecipe: RepairRecipe = senpiRecipe;
	const nativeFiles: readonly RepairFile[] = nativeRecipe.files;
	const terminalFile = nativeFiles.find((file) => file.path === TUI_FILE);
	const tuiFile = nativeFiles.find((file) => file.path === "node_modules/@earendil-works/pi-tui/dist/tui.js");
	expect(terminalFile).toBeDefined();
	expect(tuiFile).toBeDefined();
	if (!terminalFile || !tuiFile) throw new Error("The native recipe must include terminal and TUI files");
	const inlineFile = nativeFiles.find((file) => file.path === "dist/bundle/chunks/chunk-HEKLJWA4.js");
	if (!inlineFile) throw new Error("The actual bundled terminal must be repaired");
	const inlineCode = inlineFile.edits.map((edit) => edit.after).join("\n");
	const captureMethods = inlineFile.edits.find((edit) => edit.before.startsWith("acquireMouseCapture(reason){"))?.after;
	const tuiEdits = inlineCode;
	const parser = extractBlock(inlineCode, "function parseCursorPositionResponse(sequence)");
	const prefix = extractBlock(inlineCode, "function isKeyboardProtocolNegotiationSequencePrefix(sequence)");
	const query = extractBlock(inlineCode, "issueCursorQuery(){");
	const acquire = extractBlock(tuiEdits, "    acquireMouseCapture(reason) {");
	const transfer = extractBlock(tuiEdits, "\n    transferMouseCaptureTo(nextUi) {");
	const sync = extractBlock(tuiEdits, "\n    syncMouseCaptureState() {");
	const start = extractBlock(inlineCode, "start(){this.stopped");
	const modeFile = nativeRecipe.files.find((file) => file.path === "dist/modes/interactive/interactive-mode.js");
	const bundleFile = nativeFiles.find((file) => file.path === "dist/bundle/chunks/chunk-63QHOG5A.js");
	const bundleHandoff = bundleFile?.edits.find((edit) => edit.after.includes("previousUi.transferMouseCaptureTo(nextUi)"));
	expect(nativeRecipe.tuiVersion).toBe(TUI_VERSION);
	expect(modeFile?.superseded?.length ?? 0).toBeGreaterThan(0);
	expect(modeFile?.edits.some((edit) => edit.after.includes("previousUi.transferMouseCaptureTo(nextUi)"))).toBe(true);
	expect([parser, prefix, query, acquire, transfer, sync, start].every((block) => block !== undefined)).toBe(true);
	if (!parser || !prefix || !query || !acquire || !transfer || !sync || !start || !modeFile || !bundleHandoff || !captureMethods) {
		throw new Error("The native recipe must contain executable CPR and lease-transfer fragments");
	}

	// When: the installed CPR and renderer lifecycle methods execute in isolated probes.
	const moduleSource = `
		const process = { env: {} };
		export ${parser}
		export ${prefix}
		class CursorProbe {
			constructor() {
				this.keyboardNegotiationSettled = true;
				this.cursorQuery = { issued: false, tmuxPane: undefined, deadline: 0 };
			}
			rawWrite(request) { this.request = request; }
			settleCursorQuery() {}
			${query}
		}
		class MouseProbe {
			#lastCursorVisibility;
			constructor() {
				this.mouseLeases = new Map();
				this.mouseBlockers = new Set();
				this.events = [];
				this.placementEpoch = 0;
				this.mouseExternalWritePending = false;
				this.stopped = true;
				this.terminalColorSchemeNotificationsEnabled = false;
				this.terminal = {
					start() {},
					write() {},
					observeExternalWrites: () => { this.events.push("observe"); return () => this.events.push("unobserve"); },
				};
			}
			get mouseCaptureEnabled() { return this.mouseLeases.size > 0 && this.mouseBlockers.size === 0; }
			applyMouseTracking(enabled) { this.events.push(enabled); }
			calibrateMouseAnchor() {}
			beforeTerminalStart() {}
			afterTerminalStart() {}
			queryCellSize() {}
			requestRender() {}
			#setCursorVisibility() {}
			${captureMethods}
			resetMouseCaptureState() {
				this.mouseLeases.clear();
				this.mouseBlockers.clear();
				this.mouseWriteUnsubscribe?.();
				this.mouseWriteUnsubscribe = undefined;
				this.placementEpoch++;
			}
			stop() { this.events.push("stop"); this.resetMouseCaptureState(); }
			setFocus() {}
			detachAll() {}
			${start}
		}
		export function createCursorProbe() { return new CursorProbe(); }
		export function createMouseProbe() { return new MouseProbe(); }
		export function replaceBundledRenderer(previousUi) {
			class TuiMainScreen {}
			const isViewportTUI = () => false;
			const getAgentDir = () => "/owned-qa";
			const mode = "regular", showHardwareCursor = false, terminal = previousUi.terminal;
			const createInteractiveTui = () => { previousUi.events.push("create"); return new MouseProbe(); };
			${bundleHandoff.after};
			return nextUi;
		}
	`;
	const namespace: unknown = await import(`data:text/javascript;base64,${Buffer.from(moduleSource).toString("base64")}`);
	const parse = exported(namespace, "parseCursorPositionResponse");
	const parsePrefix = exported(namespace, "isKeyboardProtocolNegotiationSequencePrefix");
	const createCursorProbe = exported(namespace, "createCursorProbe");
	const createMouseProbe = exported(namespace, "createMouseProbe");
	if (typeof parse !== "function" || typeof parsePrefix !== "function" || typeof createCursorProbe !== "function" || typeof createMouseProbe !== "function") {
		throw new Error("The native recipe did not export its executable probe fragments");
	}
	const cursor: unknown = Reflect.apply(createCursorProbe, undefined, []);
	const oldUi: unknown = Reflect.apply(createMouseProbe, undefined, []);
	const nextUi: unknown = Reflect.apply(createMouseProbe, undefined, []);
	if (!isCursorProbe(cursor) || !isMouseProbe(oldUi) || !isMouseProbe(nextUi)) throw new Error("Native recipe probe shape is invalid");

	// Then: the request matches both CPR replies and dispose releases capture on the replacement renderer.
	cursor.issueCursorQuery();
	expect(cursor.request).toBe("\x1b[6n");
	expect(Reflect.apply(parse, undefined, ["\x1b[49;1R"])).toEqual({ row: 49, column: 1 });
	expect(Reflect.apply(parse, undefined, ["\x1b[?49;1R"])).toEqual({ row: 49, column: 1 });
	expect(Reflect.apply(parsePrefix, undefined, ["\x1b[49;"])).toBe(true);
	expect(Reflect.apply(parsePrefix, undefined, ["\x1b[?49;"])).toBe(true);
	oldUi.stopped = false;
	const release = oldUi.acquireMouseCapture("dashboard-window");
	oldUi.transferMouseCaptureTo(nextUi);
	oldUi.resetMouseCaptureState();
	nextUi.start();
	expect(nextUi.events).toContain(true);
	release();
	expect(nextUi.mouseLeases.size).toBe(0);
	expect(nextUi.events.at(-1)).toBe(false);
	// The actual bundled replacement must transfer before stop clears the old map.
	const replaceBundled = exported(namespace, "replaceBundledRenderer");
	if (typeof replaceBundled !== "function") throw new Error("Bundled replacement probe missing");
	const bundledOld: unknown = Reflect.apply(createMouseProbe, undefined, []);
	if (!isMouseProbe(bundledOld)) throw new Error("Bundled old renderer shape is invalid");
	const releaseBundled = bundledOld.acquireMouseCapture("dashboard-window");
	const bundledNext: unknown = Reflect.apply(replaceBundled, { pauseQuestionMouseCapture() {}, terminalMouseMode: "all" }, [bundledOld]);
	if (!isMouseProbe(bundledNext)) throw new Error("Bundled next renderer shape is invalid");
	expect(bundledOld.events.indexOf("create")).toBeLessThan(bundledOld.events.indexOf("stop"));
	bundledNext.start();
	expect(bundledNext.mouseLeases.size).toBe(1);
	releaseBundled();
	expect(bundledNext.mouseLeases.size).toBe(0);
});

test("native widget remounts preserve capture until explicit removal", async () => {
	const bundle = senpiRecipe.files.find((file) => file.path === "dist/bundle/chunks/chunk-63QHOG5A.js");
	const mount = bundle?.edits.find((edit) => edit.before.startsWith("renderWidgetContainer(container,widgets,"));
	// Exercise the installed host method, including the buggy input before its repair exists.
	const method = mount?.after ?? "renderWidgetContainer(container,widgets,spacerWhenEmpty,leadingSpacer){if(container.clear(),widgets.size===0){spacerWhenEmpty&&container.addChild(new Spacer(1));return}leadingSpacer&&container.addChild(new Spacer(1));for(let component of widgets.values())container.addChild(component)}";
	const namespace: unknown = await import(`data:text/javascript;base64,${Buffer.from(`
		class Spacer {}
		class Host {
			${method}
		}
		export function exercise() {
			let released = 0;
			const widget = { dispose() { released++; } };
			const container = {
				children: [widget],
				clear() { for (const child of this.children) child.dispose?.(); this.children = []; },
				detachAll() { this.children = []; },
				addChild(child) { this.children.push(child); },
			};
			const widgets = new Map([["dashboard-window", widget]]);
			const host = new Host();
			host.renderWidgetContainer(container, widgets, false, false);
			host.renderWidgetContainer(container, widgets, false, false);
			const remounted = released;
			widget.dispose();
			widgets.clear();
			host.renderWidgetContainer(container, widgets, false, false);
			return { remounted, removed: released, children: container.children.length };
		}
	`).toString("base64")}`);
	const exercise = exported(namespace, "exercise");
	if (typeof exercise !== "function") throw new Error("Native widget lifecycle probe missing");
	expect(Reflect.apply(exercise, undefined, [])).toEqual({ remounted: 0, removed: 1, children: 0 });
});
