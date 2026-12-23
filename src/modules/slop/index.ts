import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../../hub/hub.ts";
import { patchTargets } from "../../shared/harness.ts";
import { health } from "../../shared/health.ts";
import { extensionPackageRoot, slashPath } from "../../shared/paths.ts";

export interface Line { number: number; text: string }
export interface Finding { path: string; number: number; kind: string; text: string; fix: string; accepted?: string }
export interface SlopCore {
	CONFIG_FILE: string;
	addedLines(before: string, after: string): Line[];
	findings(path: string, lines: Line[], project?: unknown): Finding[];
	advisories(path: string, lines: Line[], project?: unknown): Finding[];
	loadProject(root: string): unknown;
	describe(finding: Finding): string;
}

const EDIT_TOOLS = new Set(["edit", "write"]);
const MAX_BYTES = 1_000_000;
const CUSTOM_TYPE = "omo-mods.slop";

export async function loadCore(): Promise<SlopCore> {
	return (await import(pathToFileURL(join(extensionPackageRoot(), "skills/max-build/scripts/slop-core.mjs")).href)) as SlopCore;
}

function readText(path: string): string | undefined {
	try {
		const stat = statSync(path);
		if (!stat.isFile() || stat.size > MAX_BYTES) return undefined;
		const body = readFileSync(path);
		return body.includes(0) ? undefined : body.toString("utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
		throw error;
	}
}

export function projectRoot(file: string, configFile: string, fallback: string): string {
	for (let dir = dirname(file); ; dir = dirname(dir)) {
		if (existsSync(join(dir, configFile)) || existsSync(join(dir, ".git"))) return dir;
		if (dirname(dir) === dir) return fallback;
	}
}

export interface Verdict { findings: Finding[]; readonly advisories?: Finding[]; problem?: string }

export class SlopGate {
	private readonly baselines = new Map<string, string>();
	private lastNudge = "";
	private readonly core: SlopCore;

	constructor(core: SlopCore) {
		this.core = core;
	}

	reset(): void {
		this.baselines.clear();
		this.lastNudge = "";
	}

	before(file: string): void {
		if (this.baselines.has(file)) return;
		const text = readText(file);
		if (text !== undefined) this.baselines.set(file, text);
	}

	check(file: string, cwd: string, phase: "edit" | "end" = "edit"): Verdict {
		const baseline = this.baselines.get(file);
		const now = baseline === undefined ? undefined : readText(file);
		if (baseline === undefined || now === undefined) return { findings: [] };
		const root = projectRoot(file, this.core.CONFIG_FILE, cwd);
		let project: unknown;
		try {
			project = this.core.loadProject(root);
		} catch (error) {
			return { findings: [], problem: `${join(relative(cwd, root) || ".", this.core.CONFIG_FILE)} cannot be used: ${(error as Error).message}` };
		}
		const added = this.core.addedLines(baseline, now);
		const path = slashPath(relative(root, file));
		return {
			findings: this.core.findings(path, added, project).filter((f) => !f.accepted),
			advisories: phase === "edit" ? this.core.advisories(path, added, project) : [],
		};
	}

	afterEdit(file: string, cwd: string): string | undefined {
		const { findings, advisories = [], problem } = this.check(file, cwd);
		if (problem) return `omo-mods slop gate: ${problem}`;
		const notes = [];
		if (findings.length) {
			notes.push(`omo-mods slop gate: ${findings.length} line${findings.length === 1 ? "" : "s"} this session added to ${findings[0]?.path} need a change. Fix the cause, not the wording. A line the user asked for stays, with \`slop-ok: user asked\` on it:`);
			for (const f of findings) notes.push(`- ${this.core.describe(f)}`);
		}
		for (const f of advisories) notes.push(`omo-mods slop advisory (nonblocking) ${this.core.describe(f)}`);
		return notes.length ? notes.join("\n") : undefined;
	}

	remindOncePerFindingSet(cwd: string): string | undefined {
		const open = [...this.baselines.keys()].flatMap((file) => this.check(file, cwd, "end").findings);
		const signature = open.map((f) => `${f.path}:${f.number}:${f.text}`).join("\n");
		if (!open.length || signature === this.lastNudge) {
			if (!open.length) this.lastNudge = "";
			return undefined;
		}
		this.lastNudge = signature;
		return [`omo-mods slop gate: before this is done, ${open.length} added line${open.length === 1 ? "" : "s"} still need a change:`, ...open.map((f) => `- ${this.core.describe(f)}`), "Fix each one. A line the user asked for, a license, public API doc, issue link or external constraint stays, with `slop-ok: <reason>` on that line."].join("\n");
	}
}

export default function slopModule(pi: ExtensionAPI, _hub: Hub, core: () => Promise<SlopCore> = loadCore): void {
	let gate: SlopGate | undefined;
	const ready = async (): Promise<SlopGate | undefined> => {
		try {
			gate ??= new SlopGate(await core());
		} catch (error) {
			health.recordError("slop gate: load checker", error);
		}
		return gate;
	};
	const targets = (tool: string, input: unknown, cwd: string): string[] => {
		if (tool === "apply_patch") return [...new Set(patchTargets(input, cwd).map(edit => edit.path))];
		if (!EDIT_TOOLS.has(tool)) return [];
		const path = (input as { path?: unknown } | undefined)?.path;
		return typeof path === "string" && path ? [resolve(cwd, path)] : [];
	};

	pi.on("session_start", () => gate?.reset());
	pi.on("tool_call", async (event, ctx) => {
		const files = targets(event.toolName, event.input, ctx.cwd);
		if (!files.length) return undefined;
		try {
			const current = await ready();
			for (const file of files) current?.before(file);
		} catch (error) {
			health.recordError("slop gate: baseline", error);
		}
		return undefined;
	});
	pi.on("tool_result", async (event, ctx) => {
		if (event.isError || !gate) return undefined;
		try {
			const note = targets(event.toolName, event.input, ctx.cwd).map(file => gate?.afterEdit(file, ctx.cwd)).filter(Boolean).join("\n");
			return note ? { content: [...event.content, { type: "text" as const, text: `\n\n${note}` }] } : undefined;
		} catch (error) {
			health.recordError("slop gate: check edit", error);
			return undefined;
		}
	});
	pi.on("agent_end", (event, ctx) => {
		if (!gate || event.aborted || event.willRetry) return;
		try {
			const note = gate.remindOncePerFindingSet(ctx.cwd);
			if (note) void pi.sendMessage({ customType: CUSTOM_TYPE, content: note, display: true }, { triggerTurn: true, deliverAs: "followUp" });
		} catch (error) {
			health.recordError("slop gate: final check", error);
		}
	});
}
