import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isRecord, readJson, writeJsonAtomic } from "./data.ts";
import { coreRunner, inHerdrCore, inLegacyHerdr } from "./herdr-core.ts";
import { socketSend } from "./herdr-socket.ts";
import { powershellQuote } from "./shell.ts";

export { herdrHost, inHerdrCore, inLegacyHerdr } from "./herdr-core.ts";

export type HerdrRunner = (args: string[]) => Promise<string>;
export type SplitDirection = "right" | "down";
export interface PaneRect {
	width: number;
	height: number;
}

export type PaneSize = "side" | "strip" | "panel";

export interface PaneSpec {
	title: string;
	command: readonly string[];
	size: PaneSize;
	/** Forces the split side; omitted, the direction follows the session pane's shape. */
	direction?: SplitDirection;
	/** Pane to split instead of the session's own, e.g. to tile beside an earlier feature pane. */
	from?: string;
	/** Share of the split the new pane gets, overriding the size preset. */
	ratio?: number;
	/** Wanted size of the new pane in terminal cells along the split (columns right, rows down). */
	cells?: number;
}

const execFileAsync = promisify(execFile);

/** Inside Herdr.app the same command lines go to herdr-core and herdr-app instead of the `herdr` CLI. */
export const defaultRunner: HerdrRunner = async (args) =>
	inHerdrCore() ? coreRunner()(args) : (await execFileAsync(process.env.HERDR_BIN_PATH || "herdr", args, { timeout: 8_000 })).stdout;

/** defaultRunner whose calls end when `signal` aborts, so a closing session leaves no Herdr call (or its timeout) running. */
export function abortableRunner(signal: AbortSignal): HerdrRunner {
	return async (args) => (inHerdrCore() ? coreRunner({ signal })(args) : (await execFileAsync(process.env.HERDR_BIN_PATH || "herdr", args, { timeout: 8_000, signal })).stdout);
}

/** The session's own pane: HERDR_PANE_ID in the terminal multiplexer, the terminal address (HC_TERMINAL_ID) in Herdr.app. */
export function ownPaneId(env: NodeJS.ProcessEnv = process.env): string | undefined {
	return inHerdrCore(env) ? env.HC_TERMINAL_ID : env.HERDR_PANE_ID;
}

type SocketCall = { method: string; params: Record<string, unknown>; mutates: boolean };

/** The CLI calls that open panes, as Herdr API socket requests; any other command line is left to the CLI. */
export function socketCall(args: readonly string[]): SocketCall | undefined {
	const [group, verb, ...rest] = args;
	if (group !== "pane") return undefined;
	if ((verb === "layout" || verb === "process-info") && rest.length === 2 && rest[0] === "--pane") {
		return { method: verb === "layout" ? "pane.layout" : "pane.process_info", params: { pane_id: rest[1] }, mutates: false };
	}
	if (verb === "get" && rest.length === 1) return { method: "pane.get", params: { pane_id: rest[0] }, mutates: false };
	if (verb === "rename" && rest.length === 2) return { method: "pane.rename", params: { pane_id: rest[0], label: rest[1] }, mutates: true };
	// `pane run` sends the text and Enter as one input; the socket's send_input does the same.
	if (verb === "run" && rest.length === 2) return { method: "pane.send_input", params: { pane_id: rest[0], text: rest[1], keys: ["enter"] }, mutates: true };
	if (verb === "split" && rest.length === 7 && rest[0] === "--pane" && rest[2] === "--direction" && rest[4] === "--ratio" && rest[6] === "--no-focus") {
		const ratio = Number(rest[5]);
		if ((rest[3] === "right" || rest[3] === "down") && Number.isFinite(ratio)) {
			return { method: "pane.split", params: { target_pane_id: rest[1], direction: rest[3], ratio, focus: false }, mutates: true };
		}
	}
	return undefined;
}

/**
 * Pane calls over Herdr's API socket instead of a `herdr` process each: a CLI spawn costs 20-70 ms, more on a busy
 * machine, and opening the dashboard takes about fifteen of them in a row. Replies keep the CLI's `{ result }` shape.
 * A failed read is asked again through the CLI, which reports the real error; a failed change is not repeated,
 * since the socket may have carried it out (a second split would open a second pane).
 */
export function socketRunner(socketPath: string, cli: HerdrRunner, signal?: AbortSignal): HerdrRunner {
	const send = socketSend(socketPath, 3_000, signal);
	return async (args) => {
		const call = socketCall(args);
		if (!call) return cli(args);
		const result = await send(call.method, call.params);
		if (result !== undefined) return JSON.stringify({ result });
		if (call.mutates) throw new Error(`herdr ${args.slice(0, 2).join(" ")} failed over the API socket`);
		return cli(args);
	};
}

/** Running in a Herdr pane: the terminal multiplexer's or Herdr.app's (herdr-core). */
export function inHerdr(env: NodeJS.ProcessEnv = process.env, argv: readonly string[] = process.argv): boolean {
	return inLegacyHerdr(env, argv) || inHerdrCore(env, argv);
}

/** Terminal cells are about twice as tall as wide, so a pane is visually wide when columns exceed twice its rows. */
export function chooseDirection(rect: PaneRect): SplitDirection {
	return rect.width >= rect.height * 2 ? "right" : "down";
}

/** Share of the split the new pane gets. Herdr's --ratio is the share the original pane keeps, so the split call passes 1 - ratio. */
export function splitRatio(direction: SplitDirection, size: PaneSize, rect: PaneRect): number {
	if (size === "side") return direction === "right" ? 0.36 : 0.4;
	if (size === "panel") return direction === "right" ? clamp(52 / rect.width, 0.25, 0.45) : clamp(14 / rect.height, 0.2, 0.45);
	if (direction === "right") return clamp(38 / rect.width, 0.18, 0.4);
	return clamp(9 / rect.height, 0.12, 0.4);
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, Number(value.toFixed(2))));
}

/** What a started command shows in its process list: its script, or its program. `env NAME=value` is replaced by the program it runs. */
export function commandMarker(command: readonly string[]): string {
	const program = command[0] === "env" ? command.findIndex((part, index) => index > 0 && !/^\w+=/.test(part)) : 0;
	return command[program + 1] ?? command[program] ?? "";
}

/** The command as a new pane's shell reads it. Herdr starts PowerShell on Windows, which has no `env NAME=value` prefix. */
export function shellLine(argv: readonly string[], platform: NodeJS.Platform = process.platform): string {
	if (platform === "win32") {
		const program = argv[0] === "env" ? argv.findIndex((part, index) => index > 0 && !/^\w+=/.test(part)) : 0;
		const settings = argv.slice(1, Math.max(program, 1)).map((part) => `$env:${part.slice(0, part.indexOf("="))}=${powershellQuote(part.slice(part.indexOf("=") + 1))}; `);
		return `${settings.join("")}& ${argv.slice(program).map(powershellQuote).join(" ")}`;
	}
	return argv.map((part) => (/^[\w./:=@%+-]+$/.test(part) ? part : `'${part.replace(/'/g, "'\\''")}'`)).join(" ");
}

/**
 * Herdr.app starts a new pane in its space's folder, not the session's, and that folder may since have
 * been moved or deleted; a pane command then starts from this session's own directory instead.
 */
function inDirectory(command: readonly string[]): string {
	let cwd: string | undefined;
	try {
		cwd = process.cwd();
	} catch {
		cwd = undefined;
	}
	if (!cwd) return shellLine(command);
	return process.platform === "win32" ? `Set-Location -LiteralPath ${powershellQuote(cwd)} -ErrorAction Stop; ${shellLine(command)}` : `cd ${shellLine([cwd])} && ${shellLine(command)}`;
}

export interface HerdrOptions {
	startPollMs?: number;
	startAttempts?: number;
	wait?: (ms: number) => Promise<void>;
	/** Ends this client's work: Herdr calls (with the default runner) and start waits stop once it aborts. */
	signal?: AbortSignal;
	/** Talks to Herdr.app (herdr-core); defaults to whether this session runs there with the default runner. */
	core?: boolean;
}

function abortableWait(signal: AbortSignal | undefined): (ms: number) => Promise<void> {
	return (ms) =>
		new Promise((resolve) => {
			if (signal?.aborted) return resolve();
			const timer = setTimeout(done, ms);
			function done(): void {
				clearTimeout(timer);
				signal?.removeEventListener("abort", done);
				resolve();
			}
			signal?.addEventListener("abort", done, { once: true });
		});
}

export class Herdr {
	private readonly run: HerdrRunner;
	readonly selfPane: string | undefined;
	private readonly startPollMs: number;
	private readonly startAttempts: number;
	private readonly wait: (ms: number) => Promise<void>;
	private readonly signal: AbortSignal | undefined;
	private readonly core: boolean;

	constructor(run: HerdrRunner = defaultRunner, selfPane: string | undefined = ownPaneId(), options: HerdrOptions = {}) {
		this.signal = options.signal;
		this.core = options.core ?? (run === defaultRunner && inHerdrCore());
		const cli = run === defaultRunner && options.signal ? abortableRunner(options.signal) : run;
		const socketPath = inLegacyHerdr() ? process.env.HERDR_SOCKET_PATH : undefined;
		this.run = run === defaultRunner && socketPath ? socketRunner(socketPath, cli, options.signal) : cli;
		this.selfPane = selfPane;
		this.startPollMs = options.startPollMs ?? 250;
		this.startAttempts = options.startAttempts ?? 12;
		this.wait = options.wait ?? abortableWait(options.signal);
	}

	/** True once a foreground process in the pane carries `marker` on its command line. */
	async started(paneId: string, marker: string): Promise<boolean> {
		for (let attempt = 0; attempt < this.startAttempts; attempt++) {
			this.signal?.throwIfAborted();
			const info = await this.json(["pane", "process-info", "--pane", paneId]).catch(() => ({}) as Record<string, unknown>);
			const processes = isRecord(info.process_info) && Array.isArray(info.process_info.foreground_processes) ? info.process_info.foreground_processes : [];
			if (processes.some((p) => isRecord(p) && Array.isArray(p.argv) && p.argv.includes(marker))) return true;
			await this.wait(this.startPollMs);
		}
		return false;
	}

	private async json(args: string[]): Promise<Record<string, unknown>> {
		const json: unknown = JSON.parse(await this.run(args));
		return isRecord(json) && isRecord(json.result) ? json.result : {};
	}

	async rectOf(paneId: string): Promise<PaneRect | undefined> {
		const layout = (await this.json(["pane", "layout", "--pane", paneId])).layout;
		if (!isRecord(layout) || !Array.isArray(layout.panes)) return undefined;
		const pane = layout.panes.find((p) => isRecord(p) && p.pane_id === paneId);
		const rect = isRecord(pane) && isRecord(pane.rect) ? pane.rect : undefined;
		return rect && typeof rect.width === "number" && typeof rect.height === "number" ? { width: rect.width, height: rect.height } : undefined;
	}

	/** The tab's area and every pane in it, from one layout call. */
	async tabLayout(paneId: string): Promise<{ area: PaneRect; rects: Record<string, PaneRect>; zoomed: boolean; focusedPane?: string }> {
		const layout = (await this.json(["pane", "layout", "--pane", paneId])).layout;
		const rects: Record<string, PaneRect> = {};
		for (const pane of isRecord(layout) && Array.isArray(layout.panes) ? layout.panes : []) {
			if (!isRecord(pane) || typeof pane.pane_id !== "string" || !isRecord(pane.rect)) continue;
			if (typeof pane.rect.width === "number" && typeof pane.rect.height === "number") rects[pane.pane_id] = { width: pane.rect.width, height: pane.rect.height };
		}
		const area = isRecord(layout) && isRecord(layout.area) && typeof layout.area.width === "number" && typeof layout.area.height === "number" ? { width: layout.area.width, height: layout.area.height } : { width: 0, height: 0 };
		return { area, rects, zoomed: isRecord(layout) && layout.zoomed === true, ...(isRecord(layout) && typeof layout.focused_pane_id === "string" ? { focusedPane: layout.focused_pane_id } : {}) };
	}

	async rects(paneId: string): Promise<Record<string, PaneRect>> {
		return (await this.tabLayout(paneId)).rects;
	}

	/**
	 * Sizes a pane through its movable border: on its left or top (`start`), as for the dashboard's
	 * right column and bottom row, or on its right or bottom (`end`), as for the leftmost pane of a row.
	 * Herdr moves the border on the named side when a pane is there, else the opposite one. Its resize
	 * amount is a share of the tab, so the step is measured, applied, and corrected once for rounding.
	 * Returns the size reached.
	 */
	async resizeTo(paneId: string, axis: "width" | "height", cells: number, edge: "start" | "end" = "start"): Promise<number | undefined> {
		if (this.core) return this.resizeInApp(paneId, axis, cells);
		let reached: number | undefined;
		for (let attempt = 0; attempt < 3; attempt++) {
			const { area, rects } = await this.tabLayout(paneId);
			const rect = rects[paneId];
			if (!rect) return undefined;
			reached = axis === "width" ? rect.width : rect.height;
			const total = axis === "width" ? area.width : area.height;
			const delta = reached - cells;
			if (Math.abs(delta) < 1 || total <= 0 || attempt === 2) return reached;
			const shrink = (delta > 0) === (edge === "start");
			const direction = axis === "width" ? (shrink ? "right" : "left") : shrink ? "down" : "up";
			await this.run(["pane", "resize", "--pane", paneId, "--direction", direction, "--amount", (Math.abs(delta) / total).toFixed(4)]);
		}
		return reached;
	}

	/** Herdr.app sizes a pane by its share of the split, set in one call; the window applies it on its next frame. */
	private async resizeInApp(paneId: string, axis: "width" | "height", cells: number): Promise<number | undefined> {
		const measure = async (): Promise<number | undefined> => {
			const rect = (await this.tabLayout(paneId)).rects[paneId];
			return rect ? (axis === "width" ? rect.width : rect.height) : undefined;
		};
		await this.run(["pane", "size", "--pane", paneId, "--axis", axis, "--cells", String(Math.round(cells))]);
		return measure();
	}

	/**
	 * Herdr.app splits evenly and a share only approximates cells, so once a new pane runs it is sized to
	 * what the split asked for: `cells` for the new pane, or what `ratio` leaves the pane it split from.
	 */
	private settleSplit(options: PaneSpec, from: string, paneId: string, direction: SplitDirection, rect: PaneRect, ratio: number): Promise<unknown> {
		const axis = direction === "right" ? "width" : "height";
		const span = direction === "right" ? rect.width : rect.height;
		if (options.cells) return this.resizeTo(paneId, axis, options.cells);
		if (options.ratio !== undefined) return this.resizeTo(from, axis, Math.round((1 - options.ratio) * span));
		return this.resizeTo(paneId, axis, Math.round(ratio * span));
	}

	async alive(paneId: string): Promise<boolean> {
		try {
			const pane = (await this.json(["pane", "get", paneId])).pane;
			return isRecord(pane) && pane.pane_id === paneId;
		} catch {
			return false;
		}
	}

	/** Splits beside this session's own pane (never the pane the user happens to focus), picking the direction from its shape. */
	async split(options: PaneSpec): Promise<{ paneId: string; direction: SplitDirection }> {
		const { started, ...pane } = await this.splitLaunching(options);
		await started;
		return pane;
	}

	/**
	 * Like split(), but returns once the pane exists and its command was sent; `started` settles when the
	 * command is confirmed running. A pane's shell takes about a second to start, so callers that open
	 * several panes split them all first and await the starts together instead of paying that second per pane.
	 */
	async splitLaunching(options: PaneSpec): Promise<{ paneId: string; direction: SplitDirection; started: Promise<void> }> {
		const from = options.from ?? this.selfPane;
		if (!from) throw new Error("not running inside Herdr");
		const rect = (await this.rectOf(from)) ?? { width: 160, height: 48 };
		const direction = options.direction ?? chooseDirection(rect);
		const span = direction === "right" ? rect.width : rect.height;
		const ratio = options.ratio ?? (options.cells && span > 0 ? clamp(options.cells / span, 0.1, 0.7) : splitRatio(direction, options.size, rect));
		const created = (await this.json(["pane", "split", "--pane", from, "--direction", direction, "--ratio", String(Number((1 - ratio).toFixed(2))), "--no-focus"])).pane;
		const paneId = isRecord(created) && typeof created.pane_id === "string" ? created.pane_id : undefined;
		if (!paneId) throw new Error("herdr did not report the new pane id");
		await this.run(["pane", "rename", paneId, options.title]).catch(() => "");
		const started = this.launch(paneId, options.command);
		// Handled here so a pane whose start is awaited later never counts as an unhandled rejection meanwhile.
		started.catch(() => undefined);
		if (this.core) void started.then(() => this.settleSplit(options, from, paneId, direction, rect, ratio)).catch(() => undefined);
		return { paneId, direction, started };
	}

	/** Runs `command` in a fresh pane and waits until it is really running there. */
	private async launch(paneId: string, command: readonly string[]): Promise<void> {
		const line = this.core ? inDirectory(command) : shellLine(command);
		const marker = commandMarker(command);
		await this.run(["pane", "run", paneId, line]);
		// Herdr 0.9.1 can drop input sent to a fresh --no-focus pane before its shell is ready (herdr#4537).
		if (marker && !(await this.started(paneId, marker))) {
			await this.run(["pane", "run", paneId, line]);
			if (!(await this.started(paneId, marker))) throw new Error(`herdr did not start the command in pane ${paneId}`);
		}
	}

	/** The tab and workspace a pane lives in. */
	async paneInfo(paneId: string): Promise<{ tabId?: string; workspaceId?: string }> {
		const pane = (await this.json(["pane", "get", paneId])).pane;
		if (!isRecord(pane)) return {};
		return { ...(typeof pane.tab_id === "string" ? { tabId: pane.tab_id } : {}), ...(typeof pane.workspace_id === "string" ? { workspaceId: pane.workspace_id } : {}) };
	}

	/** Opens a background tab (focus stays where it is) running `command`; returns the tab and its one pane. */
	async openTab(options: { label: string; command: readonly string[]; workspace?: string; cwd?: string }): Promise<{ tabId: string; paneId: string }> {
		const created = await this.json([
			"tab", "create",
			...(options.workspace ? ["--workspace", options.workspace] : []),
			...(options.cwd ? ["--cwd", options.cwd] : []),
			"--label", options.label, "--no-focus",
		]);
		const tabId = isRecord(created.tab) && typeof created.tab.tab_id === "string" ? created.tab.tab_id : undefined;
		const paneId = isRecord(created.root_pane) && typeof created.root_pane.pane_id === "string" ? created.root_pane.pane_id : undefined;
		if (!tabId || !paneId) throw new Error("herdr did not report the new tab");
		try {
			await this.launch(paneId, options.command);
		} catch (error) {
			await this.closeTab(tabId).catch(() => undefined);
			throw error;
		}
		return { tabId, paneId };
	}

	async closeTab(tabId: string): Promise<void> {
		await this.run(["tab", "close", tabId]);
	}

	async focusTab(tabId: string): Promise<void> {
		await this.run(["tab", "focus", tabId]);
	}

	async renameTab(tabId: string, label: string): Promise<void> {
		await this.run(["tab", "rename", tabId, label]);
	}

	/** Every pane Herdr knows, across workspaces and tabs. */
	async paneIds(): Promise<string[]> {
		const list = (await this.json(["pane", "list"])).panes;
		return (Array.isArray(list) ? list : []).flatMap((pane) => (isRecord(pane) && typeof pane.pane_id === "string" ? [pane.pane_id] : []));
	}

	/** The processes in a pane's foreground, with their command lines. */
	async foreground(paneId: string): Promise<Array<{ pid: number; argv: string[] }>> {
		const info = await this.json(["pane", "process-info", "--pane", paneId]);
		const processes = isRecord(info.process_info) && Array.isArray(info.process_info.foreground_processes) ? info.process_info.foreground_processes : [];
		return processes.flatMap((p) =>
			isRecord(p) && typeof p.pid === "number" && Array.isArray(p.argv) && p.argv.every((part) => typeof part === "string") ? [{ pid: p.pid, argv: p.argv as string[] }] : [],
		);
	}

	/** Runs `command` again in a pane whose earlier command has exited, and waits until it is running. */
	async relaunch(paneId: string, command: readonly string[]): Promise<void> {
		await this.launch(paneId, command);
	}

	async paneOfProcess(pid: number): Promise<string | undefined> {
		const list = (await this.json(["pane", "list"])).panes;
		for (const pane of Array.isArray(list) ? list : []) {
			if (!isRecord(pane) || typeof pane.pane_id !== "string") continue;
			const info = await this.json(["pane", "process-info", "--pane", pane.pane_id]).catch(() => ({}) as Record<string, unknown>);
			const processes = isRecord(info.process_info) && Array.isArray(info.process_info.foreground_processes) ? info.process_info.foreground_processes : [];
			if (processes.some((p) => isRecord(p) && p.pid === pid)) return pane.pane_id;
		}
		return undefined;
	}

	async close(paneId: string): Promise<void> {
		await this.run(["pane", "close", paneId]);
	}

	async zoom(paneId: string, mode: "toggle" | "on" | "off" = "toggle"): Promise<void> {
		await this.run(["pane", "zoom", paneId, `--${mode}`]);
	}

	async focusAgent(paneId: string): Promise<void> {
		await this.run(["agent", "focus", paneId]);
	}

	async promptAgent(paneId: string, text: string): Promise<void> {
		try {
			await this.run(["agent", "prompt", paneId, text]);
		} catch (error) {
			// Herdr refuses when OmO's MCP servers share its foreground process group (agent_not_ready) or when it has not registered an agent in a pane yet (agent_not_found); the pane still takes typed input.
			if (!/agent_not_ready|agent_not_found/.test(String(error instanceof Error ? error.message : error))) throw error;
			await this.run(["pane", "send-text", paneId, text]);
			await this.run(["pane", "send-keys", paneId, "enter"]);
		}
	}

	async interruptAgent(paneId: string): Promise<void> {
		await this.run(["agent", "send-keys", paneId, "esc"]);
	}

	async notify(title: string, body: string, sound: "none" | "done" | "request" = "none"): Promise<void> {
		await this.run(["notification", "show", title, "--body", body, "--sound", sound]).catch(() => "");
	}
}

interface ManagedPaneDoc {
	owners?: Record<string, { paneId: string; openedAt: number }>;
}

/**
 * A pane owned by one feature of one OmO session, remembered on disk: reused while alive,
 * re-created when the user closed it. Entries are keyed by the session's own pane, so sessions
 * in other workspaces never reuse or close each other's panes.
 */
export class ManagedPane {
	private readonly herdr: Herdr;
	private readonly statePath: string;

	constructor(herdr: Herdr, statePath: string) {
		this.herdr = herdr;
		this.statePath = statePath;
	}

	private owner(): string {
		return this.herdr.selfPane ?? "unknown";
	}

	private read(): Record<string, { paneId: string; openedAt: number }> {
		const doc = readJson<ManagedPaneDoc>(this.statePath, {});
		return isRecord(doc.owners) ? { ...doc.owners } : {};
	}

	private write(owners: Record<string, { paneId: string; openedAt: number }>): void {
		writeJsonAtomic(this.statePath, { owners });
	}

	async ensure(spec: PaneSpec): Promise<{ paneId: string; created: boolean }> {
		const known = this.read()[this.owner()]?.paneId;
		if (known && (await this.herdr.alive(known))) return { paneId: known, created: false };
		const { paneId } = await this.herdr.split(spec);
		this.write({ ...this.read(), [this.owner()]: { paneId, openedAt: Date.now() } });
		return { paneId, created: true };
	}

	/** ensure() without waiting for a new pane's command to start; `started` settles once it runs (at once for a reused pane). */
	async ensureLaunching(spec: PaneSpec): Promise<{ paneId: string; created: boolean; started: Promise<void> }> {
		const known = this.read()[this.owner()]?.paneId;
		if (known && (await this.herdr.alive(known))) return { paneId: known, created: false, started: Promise.resolve() };
		const { paneId, started } = await this.herdr.splitLaunching(spec);
		this.write({ ...this.read(), [this.owner()]: { paneId, openedAt: Date.now() } });
		return { paneId, created: true, started };
	}

	async current(): Promise<string | undefined> {
		const known = this.read()[this.owner()]?.paneId;
		return known && (await this.herdr.alive(known)) ? known : undefined;
	}

	async close(): Promise<boolean> {
		const owners = this.read();
		const known = owners[this.owner()]?.paneId;
		delete owners[this.owner()];
		this.write(owners);
		if (!known || !(await this.herdr.alive(known))) return false;
		await this.herdr.close(known);
		return true;
	}
}
