import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { mkdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { safeInterval } from "../../shared/timers.ts";

/**
 * The `render` tool: the agent shows a json-render spec (https://json-render.dev, `{ root, elements }`) in the Render
 * pane Herdr.app opens beside the session, drawn natively by the omo-render mod, and can wait for what the person did there.
 * Each session has its own folder, <data>/render/<terminal>/: the agent writes current.json there, Herdr opens an
 * omo-render pane to the right of that terminal, and the pane answers in result.json.
 */

/** The json-render components the Render tab draws, with the props each reads. */
export const COMPONENTS = {
	Stack: "direction (vertical|horizontal), gap, padding, border (none|rounded), title",
	Text: "content, tone (default|muted|success|warning|danger|primary)",
	Markdown: "content",
	Button: "label, tone; on.press",
	Meter: "label, value, max (default 100)",
	Table: "columns (string[]), rows (cell[][])",
	Listbox: "items ({ label, value }[]); on.select (params get value)",
	Input: "label, placeholder, value ({ $bindState: '/path' }); on.submit",
} as const;

export type Element = { type: string; props?: Record<string, unknown>; children?: string[]; on?: Record<string, { action: string; params?: Record<string, unknown> }> };
export type Spec = { root: string; elements: Record<string, Element> };
export type View = { id: string; title?: string; spec: Spec; state: Record<string, unknown>; at: number };
export type Result = { id: string; action: string; params?: Record<string, unknown>; state?: Record<string, unknown>; at: number };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every problem with a spec, so the agent can fix them all at once; [] means the panel can draw it. */
export function specErrors(spec: unknown): string[] {
	if (!isObject(spec)) return ["spec must be an object { root, elements }"];
	const { root, elements } = spec;
	if (!isObject(elements)) return ["spec.elements must be an object of id -> element"];
	const errors: string[] = [];
	if (typeof root !== "string" || !(root in elements)) errors.push(`spec.root must name an element (got ${JSON.stringify(root)})`);
	for (const [id, el] of Object.entries(elements)) {
		if (!isObject(el)) { errors.push(`${id}: element must be an object`); continue; }
		if (typeof el.type !== "string" || !(el.type in COMPONENTS)) errors.push(`${id}: unsupported type ${JSON.stringify(el.type)} (supported: ${Object.keys(COMPONENTS).join(", ")})`);
		if (el.props !== undefined && !isObject(el.props)) errors.push(`${id}: props must be an object`);
		if (el.children !== undefined && (!Array.isArray(el.children) || el.children.some((c) => typeof c !== "string" || !(c in elements)))) errors.push(`${id}: children must list element ids`);
		if (el.on !== undefined && (!isObject(el.on) || Object.values(el.on).some((b) => !isObject(b) || typeof b.action !== "string"))) errors.push(`${id}: on must map events to { action, params? }`);
	}
	if (errors.length === 0) {
		// A cycle would recurse forever in the panel.
		const walk = (id: string, path: string[]): void => {
			if (path.includes(id)) { errors.push(`cycle: ${[...path, id].join(" -> ")}`); return; }
			for (const child of (elements[id] as Element).children ?? []) if (errors.length === 0) walk(child, [...path, id]);
		};
		walk(root as string, []);
	}
	return errors;
}

export const renderDir = (dataDir: string, terminal: string): string => join(dataDir, "render", terminal.replace(/[^\w.-]/g, "_"));

function writeWhole(path: string, value: unknown): void {
	const tmp = `${path}.${process.pid}.tmp`;
	writeFileSync(tmp, `${JSON.stringify(value)}\n`);
	renameSync(tmp, path);
}

export function showView(dir: string, view: Omit<View, "at">, now = Date.now()): View {
	mkdirSync(dir, { recursive: true });
	rmSync(join(dir, "result.json"), { force: true });
	const written = { ...view, at: now };
	writeWhole(join(dir, "current.json"), written);
	return written;
}

export function clearView(dir: string): void {
	for (const name of ["current.json", "result.json"]) rmSync(join(dir, name), { force: true });
}

export function readResult(dir: string, id: string): Result | null {
	try {
		const result = JSON.parse(readFileSync(join(dir, "result.json"), "utf8")) as Result;
		return result?.id === id ? result : null;
	} catch { return null; }
}

/** Resolves with the panel's answer for view `id`, or null once `timeoutMs` passes or `signal` aborts. */
export function waitResult(dir: string, id: string, timeoutMs: number, signal?: AbortSignal): Promise<Result | null> {
	mkdirSync(dir, { recursive: true });
	return new Promise((resolve) => {
		const check = () => { const r = readResult(dir, id); if (r) done(r); };
		const watcher = watch(dir, check);
		// macOS can drop folder events under load; a slow re-read keeps a missed answer from hanging until the deadline.
		const backstop = safeInterval("render.wait", check, 1_000);
		const timer = setTimeout(() => done(null), timeoutMs);
		const onAbort = () => done(null);
		signal?.addEventListener("abort", onAbort);
		function done(r: Result | null): void {
			watcher.close(); clearInterval(backstop); clearTimeout(timer); signal?.removeEventListener("abort", onAbort); resolve(r);
		}
		// Checked after the watch is set, so an answer landing in between is not missed.
		const early = readResult(dir, id);
		if (early) done(early);
	});
}

export function registerRenderTool(pi: ExtensionAPI, dataDir: () => string | undefined, terminal = process.env.HC_TERMINAL_ID): void {
	const catalog = Object.entries(COMPONENTS).map(([name, props]) => `${name}(${props})`).join("; ");
	pi.registerTool({
		name: "render", label: "Render tab",
		description: `Show an interactive json-render UI in a pane Herdr opens to the right of this session and read what the person does. show: spec { root, elements: { id: { type, props, children, on } } } plus optional state; props may be { "$state": "/path" }. Components: ${catalog}. Actions: setState { statePath, value } updates the panel; any other action (e.g. exit, approve) ends the view and is returned by wait. wait: block until that answer (timeoutMs, default 300000). clear: remove the view.`,
		parameters: { type: "object", properties: {
			op: { type: "string", enum: ["show", "wait", "clear"] },
			id: { type: "string", description: "show: optional view id; wait: the id show returned" },
			title: { type: "string" }, spec: { type: "object" }, state: { type: "object" },
			timeoutMs: { type: "number" },
		}, required: ["op"], additionalProperties: false },
		async execute(_id, params, signal) {
			const p = params as unknown as { op: string; id?: string; title?: string; spec?: unknown; state?: unknown; timeoutMs?: number };
			const data = dataDir();
			const fail = (text: string) => ({ content: [{ type: "text" as const, text }], details: { op: p.op }, isError: true });
			if (!terminal) return fail("render: this session is not running in a Herdr.app terminal, so there is no pane to show it in");
			if (!data) return fail("render: OmO's data folder is not known yet; try again after the session starts");
			const dir = renderDir(data, terminal);
			if (p.op === "clear") { clearView(dir); return { content: [{ type: "text", text: "cleared" }], details: { op: p.op } }; }
			if (p.op === "show") {
				const errors = specErrors(p.spec);
				if (p.state !== undefined && !isObject(p.state)) errors.push("state must be an object");
				if (errors.length) return fail(`render: spec rejected:\n- ${errors.join("\n- ")}`);
				const view = showView(dir, { id: p.id || `v${Date.now().toString(36)}`, title: p.title, spec: p.spec as Spec, state: (p.state as Record<string, unknown>) ?? {} });
				return { content: [{ type: "text", text: `shown as ${view.id} in the render pane beside this session` }], details: { op: p.op, id: view.id } };
			}
			if (p.op === "wait") {
				if (!p.id) return fail("render wait needs the id that show returned");
				const result = await waitResult(dir, p.id, p.timeoutMs ?? 300_000, signal);
				return result
					? { content: [{ type: "text", text: JSON.stringify(result) }], details: { op: p.op, id: p.id } }
					: { content: [{ type: "text", text: `no answer for ${p.id} yet` }], details: { op: p.op, id: p.id } };
			}
			return fail(`render: unknown op ${p.op}`);
		},
	});
}
