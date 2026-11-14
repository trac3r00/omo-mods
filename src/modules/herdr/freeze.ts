export type FreezeCause = "selection-save" | "notification" | "terminal-output" | "unknown";

export const FREEZE_ISSUES: Record<FreezeCause, string | undefined> = {
	"selection-save": "https://github.com/herdrdev/herdr/issues/4540",
	notification: "https://github.com/herdrdev/herdr/issues/3213",
	"terminal-output": undefined,
	unknown: undefined,
};

export interface SocketRow {
	address: string;
	recvQ: number;
	sendQ: number;
	peer: string;
	rxBytes: number;
	pid?: number;
	command?: string;
	path?: string;
}

/** Parses `netstat -anv -f unix`: address, type, Recv-Q, Send-Q, inode, conn, refs, nextref, rxbytes, txbytes, rhiwat, shiwat, pid, ... path. */
export function parseNetstat(text: string): SocketRow[] {
	const rows: SocketRow[] = [];
	for (const line of text.split("\n")) {
		const cols = line.trim().split(/\s+/);
		if (cols.length < 13 || cols[1] !== "stream") continue;
		const owner = cols.find((col) => /^[^:\s]+:\d+$/.test(col));
		const [command, pid] = owner ? owner.split(":") : [];
		const last = cols.at(-1) ?? "";
		rows.push({
			address: cols[0] ?? "",
			recvQ: Number(cols[2]) || 0,
			sendQ: Number(cols[3]) || 0,
			peer: cols[5] ?? "0",
			rxBytes: Number(cols[8]) || 0,
			...(pid ? { pid: Number(pid) } : {}),
			...(command ? { command } : {}),
			...(last.startsWith("/") ? { path: last } : {}),
		});
	}
	return rows;
}

/** The client end of every connection accepted on Herdr's client socket, one per attached client process. */
export function clientSockets(rows: readonly SocketRow[], clientSocketPath: string): SocketRow[] {
	const accepted = new Set(rows.filter((row) => row.path === clientSocketPath && row.peer !== "0").map((row) => row.address));
	return rows.filter((row) => accepted.has(row.peer) && row.path === undefined && row.pid !== undefined);
}

function elapsedSeconds(etime: string): number {
	const [days, clock] = etime.includes("-") ? etime.split("-") : ["0", etime];
	const parts = (clock ?? "").split(":").map(Number).reverse();
	return Number(days) * 86_400 + (parts[0] ?? 0) + (parts[1] ?? 0) * 60 + (parts[2] ?? 0) * 3_600;
}

/** Reads `ps -A -o pid=,ppid=,etime=,command=` and returns, per client pid, its notification helpers running for at least `minSeconds`. */
export function stuckHelpers(psText: string, clientPids: readonly number[], minSeconds = 3): Map<number, number[]> {
	const clients = new Set(clientPids);
	const found = new Map<number, number[]>();
	for (const line of psText.split("\n")) {
		const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
		if (!match) continue;
		const ppid = Number(match[2]);
		if (!clients.has(ppid) || !/terminal-notifier|osascript/.test(match[4] ?? "") || elapsedSeconds(match[3] ?? "") < minSeconds) continue;
		found.set(ppid, [...(found.get(ppid) ?? []), Number(match[1])]);
	}
	return found;
}

export interface SampleVerdict {
	mainSamples: number;
	idleSamples: number;
	blocked: boolean;
	cause: FreezeCause;
	frames: string[];
}

const FRAME = /^[\s+!:|]*(\d+)\s+(.+?)\s+\(in /;

/** Reads the main thread out of a macOS `sample` report. A healthy Herdr client spends nearly all of it parked in kevent. */
export function classifySample(report: string): SampleVerdict {
	const lines = report.split("\n");
	const start = lines.findIndex((line) => line.includes("com.apple.main-thread"));
	if (start === -1) return { mainSamples: 0, idleSamples: 0, blocked: false, cause: "unknown", frames: [] };
	const mainSamples = Number(/(\d+)\s+Thread_/.exec(lines[start] ?? "")?.[1] ?? 0);
	const frames: string[] = [];
	let idleSamples = 0;
	for (let i = start + 1; i < lines.length; i++) {
		const line = lines[i] ?? "";
		if (/^\s{4}\d+\s+Thread_/.test(line) || line.trim() === "") break;
		const match = FRAME.exec(line);
		if (!match) continue;
		const count = Number(match[1]);
		const name = match[2] ?? "";
		frames.push(name);
		if (/\bkevent\b|park_internal|__psynch_cvwait|mach_msg/.test(name)) idleSamples = Math.max(idleSamples, count);
	}
	const main = frames.join("\n");
	const cause: FreezeCause = /store_selection|std::fs::rename|__rename/.test(main)
		? "selection-save"
		: /show_desktop_notification|run_notification_command|wait4/.test(main)
			? "notification"
			: /Stdout|frame_output::write/.test(main)
				? "terminal-output"
				: "unknown";
	return { mainSamples, idleSamples, blocked: mainSamples > 0 && idleSamples / mainSamples < 0.1, cause, frames: frames.slice(0, 40) };
}

export interface ClientProbe {
	pid: number;
	stat: string;
	tty?: string;
	recvQ: number;
	rxBytes: number;
	/** Notification helpers (terminal-notifier, osascript) the client has been waiting on for seconds. */
	helpers?: number[];
}

export interface FreezeEvent {
	pid: number;
	tty?: string;
	helpers?: number[];
	cause: FreezeCause;
	since: number;
	report: string;
	verdict: SampleVerdict;
}

export interface DetectorDeps {
	clients(): Promise<ClientProbe[]>;
	sample(pid: number): Promise<string>;
	now(): number;
	/** How often a client that shows no warning sign is still spot-checked, since a frozen client with nothing to draw never backs up its socket. */
	spotCheckMs?: number;
}

interface ClientTrack {
	suspicion: number;
	confirmations: number;
	lastRx?: number;
	lastSampleAt: number;
	firstBlockedAt?: number;
	reported: boolean;
}

/**
 * Watches attached Herdr clients. A client becomes suspicious when bytes sit unread in its socket
 * or it is in uninterruptible wait (a stuck file rename shows up as state `U`). Suspicion only
 * triggers a stack sample; a freeze is reported after two blocked samples in a row, once per episode.
 */
export class FreezeDetector {
	private readonly deps: DetectorDeps;
	private readonly spotCheckMs: number;
	private readonly tracks = new Map<number, ClientTrack>();

	constructor(deps: DetectorDeps) {
		this.deps = deps;
		this.spotCheckMs = deps.spotCheckMs ?? 120_000;
	}

	async step(): Promise<FreezeEvent[]> {
		const now = this.deps.now();
		const clients = await this.deps.clients();
		const events: FreezeEvent[] = [];
		const live = new Set(clients.map((client) => client.pid));
		for (const pid of this.tracks.keys()) if (!live.has(pid)) this.tracks.delete(pid);
		for (const client of clients) {
			const track = this.tracks.get(client.pid) ?? { suspicion: 0, confirmations: 0, lastSampleAt: now, reported: false };
			this.tracks.set(client.pid, track);
			const unread = client.recvQ > 0 && track.lastRx === client.rxBytes;
			track.lastRx = client.rxBytes;
			const waitingOnHelper = (client.helpers?.length ?? 0) > 0;
			track.suspicion = unread || waitingOnHelper || client.stat.startsWith("U") ? track.suspicion + 1 : 0;
			const due = track.suspicion >= (waitingOnHelper ? 1 : 2) || track.confirmations > 0 || now - track.lastSampleAt >= this.spotCheckMs;
			if (!due) continue;
			track.lastSampleAt = now;
			let report: string;
			try {
				report = await this.deps.sample(client.pid);
			} catch {
				continue;
			}
			const verdict = classifySample(report);
			if (!verdict.blocked) {
				track.confirmations = 0;
				track.firstBlockedAt = undefined;
				track.reported = false;
				continue;
			}
			track.firstBlockedAt ??= now;
			track.confirmations++;
			if (track.confirmations >= 2 && !track.reported) {
				track.reported = true;
				events.push({ pid: client.pid, ...(client.tty ? { tty: client.tty } : {}), ...(waitingOnHelper ? { helpers: client.helpers } : {}), cause: verdict.cause, since: track.firstBlockedAt, report, verdict });
			}
		}
		return events;
	}
}

export interface RecoveryDeps {
	kill(pid: number, signal: "SIGTERM" | "SIGKILL"): void;
	alive(pid: number): boolean;
	wait(ms: number): Promise<void>;
	reattach(tty: string): Promise<boolean>;
	responsive(pid: number): Promise<boolean>;
}

export interface Recovery {
	freed: boolean;
	ended: boolean;
	reattached: boolean;
}

async function end(pid: number, deps: RecoveryDeps): Promise<boolean> {
	deps.kill(pid, "SIGTERM");
	for (let i = 0; i < 12 && deps.alive(pid); i++) await deps.wait(250);
	if (deps.alive(pid)) deps.kill(pid, "SIGKILL");
	for (let i = 0; i < 8 && deps.alive(pid); i++) await deps.wait(250);
	return !deps.alive(pid);
}

/**
 * A client stuck on a notification helper is freed by ending just the helper, which keeps the window.
 * Otherwise the client is ended (the server and every pane keep running) and, where the terminal allows it, re-attached in the same tab.
 */
export async function recoverClient(event: FreezeEvent, deps: RecoveryDeps): Promise<Recovery> {
	if (event.cause === "notification" && event.helpers?.length) {
		for (const helper of event.helpers) await end(helper, deps);
		await deps.wait(500);
		if (await deps.responsive(event.pid).catch(() => false)) return { freed: true, ended: false, reattached: false };
	}
	const ended = await end(event.pid, deps);
	const reattached = ended && event.tty ? await deps.reattach(event.tty).catch(() => false) : false;
	return { freed: false, ended, reattached };
}

/**
 * A client blocked writing a frame to its terminal is waiting on the terminal emulator to read, which it does again
 * once that window is drawn or unthrottled. The watchdog leaves such a window open and notifies; only an explicit
 * `omo-mods herdr recover` ends it.
 */
export function keepsWindowOpen(event: FreezeEvent, manual: boolean): boolean {
	return event.cause === "terminal-output" && !manual;
}

export function freezeSummary(event: FreezeEvent): string {
	const issue = FREEZE_ISSUES[event.cause];
	const why =
		event.cause === "selection-save"
			? "stuck saving its tab selection"
			: event.cause === "notification"
				? "stuck waiting on a desktop-notification helper"
				: event.cause === "terminal-output"
					? "blocked writing to its terminal, which stopped reading output"
					: "blocked outside its event loop";
	return `Herdr's window (pid ${event.pid}) froze, ${why}${issue ? ` (${issue})` : ""}. Agents and panes kept running.`;
}
