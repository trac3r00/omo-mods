#!/usr/bin/env node
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { RoomAction } from "../src/modules/activity/control-room.ts";
import type { TaskActivity } from "../src/modules/activity/collect.ts";
import type { Ledger } from "../src/modules/usage/ledger.ts";
import type { ThemeLike } from "../src/modules/usage/render.ts";
import type { UsageStore } from "../src/modules/usage/store.ts";
import type { DashboardState } from "../src/modules/usage/view.ts";

delete process.env.BUN_BE_BUN; // slop-ok: Bun's own flag, set by scriptCommand; an `omo` that inherited it would run as Bun

// Repair, version and status must remain usable even when the normal dashboard/runtime imports are broken.
if (process.argv[2] === "--version" || process.argv[2] === "-v" || process.argv[2] === "version") {
	const { packageVersion } = await import("../src/modules/status.ts");
	process.stdout.write(`omo-mods ${packageVersion()}\n`);
} else if (process.argv[2] === "status") {
	const { statusCommand } = await import("../src/modules/status.ts");
	process.exitCode = await statusCommand(process.argv.slice(3));
} else if (process.argv[2] === "doctor") {
	const { doctorCommand } = await import("../src/modules/doctor.ts");
	process.exitCode = await doctorCommand(process.argv.slice(3));
} else if (process.argv[2] === "skills") {
	const { skillsCommand } = await import("../src/modules/manager/skill-health.ts");
	process.exitCode = skillsCommand(process.argv.slice(3));
} else if (process.argv[2] === "repair") {
	const { repairCommand } = await import("../src/modules/repair/index.ts");
	process.exitCode = await repairCommand(process.argv.slice(3));
} else if (process.argv[2] === "hotfix") {
	const [{ hotfixCommand }, { locateRepairEngine }, { installedStandaloneOmo, resolveAgentDir }] = await Promise.all([import("../src/modules/repair/hotfix.ts"), import("../src/modules/repair/engine.ts"), import("../src/shared/paths.ts")]);
	process.exitCode = await hotfixCommand(process.argv.slice(3), () => locateRepairEngine(), resolveAgentDir(), installedStandaloneOmo());
} else if (process.argv[2] === "upgrade") {
	const { upgradeCommand } = await import("../src/modules/repair/upgrade.ts");
	process.exitCode = await upgradeCommand(process.argv.slice(3));
} else if (process.argv[2] === "update") {
	const { updateCommand } = await import("../src/modules/update-cli.ts");
	process.exitCode = await updateCommand(process.argv.slice(3));
} else if (process.argv[2] === "setup") {
	const { setupCommand } = await import("../src/modules/setup.ts");
	process.exitCode = await setupCommand(process.argv.slice(3));
} else if (process.argv[2] === "export-setup" || process.argv[2] === "import-setup") {
	process.exitCode = await setupBundleCommand(process.argv[2], process.argv.slice(3));
} else if (process.argv[2] === "aside-mcp") {
	const { serveAsideMcp } = await import("../src/modules/aside/mcp.ts");
	await serveAsideMcp();
} else if (process.argv[2] === "slack" || process.argv[2] === "discord") {
	const service = process.argv[2];
	const { messagingCommand } = await import("../src/modules/messaging/index.ts");
	process.exitCode = await messagingCommand(service, process.argv.slice(3));
} else if (process.argv[2] === "runner" && process.argv[3] !== "switch") {
	const { runnerCommand } = await import("../src/modules/runner/cli.ts");
	process.exitCode = await runnerCommand(process.argv.slice(3));
} else if (process.argv[2] === "sync") {
	const { syncCommand } = await import("../src/modules/sync/cli.ts");
	process.exitCode = await syncCommand(process.argv.slice(3));
} else if (process.argv[2] === "session") {
	const { sessionCommand } = await import("../src/modules/dashboard/session-cli.ts");
	process.exitCode = await sessionCommand(process.argv.slice(3));
} else if (process.argv[2] === "proxy") {
	const { proxyCommand } = await import("../src/modules/proxy/cli.ts");
	process.exitCode = await proxyCommand(process.argv.slice(3));
} else if (process.argv[2] === "herdr" && process.argv[3] === "link-handler") {
	const { linkHandlerCommand } = await import("../src/modules/herdr/link-handler.ts");
	process.exitCode = await linkHandlerCommand(process.argv.slice(4));
} else if (process.argv[2] === "usage" && ["pin", "auto", "pins"].includes(process.argv[3] ?? "")) {
	const { accountRoutingCommand } = await import("../src/modules/usage/account-routing.ts");
	process.exitCode = await accountRoutingCommand(process.argv.slice(3));
} else {
	process.exitCode = await dashboardMain();
}

async function setupBundleCommand(command: "export-setup" | "import-setup", args: string[]): Promise<number> {
	const { exportSetup, importSetup } = await import("../src/modules/console/bundle.ts");
	const { resolveAgentDir } = await import("../src/shared/paths.ts");
	const { writeFileSync } = await import("node:fs");
	const withCredentials = args.includes("--with-credentials");
	try {
		if (command === "export-setup") {
			const flag = args.indexOf("-o");
			const bundle = await exportSetup({ agentDir: resolveAgentDir(), home: homedir(), withCredentials });
			const target = resolve(flag >= 0 && args[flag + 1] ? (args[flag + 1] as string) : bundle.filename);
			writeFileSync(target, bundle.data, { mode: withCredentials ? 0o600 : 0o644 });
			process.stdout.write(`${target}\n${bundle.files.map((file) => `  ${file}`).join("\n")}\n`);
			if (withCredentials) process.stdout.write("WARNING: this bundle contains your credentials (auth.json). Keep it private and delete it after use.\n");
			return 0;
		}
		const source = args.find((arg) => !arg.startsWith("-"));
		if (!source) {
			process.stdout.write("usage: omo-mods import-setup <FILE|DIR> [--dry-run] [--with-credentials]\n");
			return 1;
		}
		const dryRun = args.includes("--dry-run");
		const result = await importSetup(resolve(source), { agentDir: resolveAgentDir(), home: homedir(), dryRun, withCredentials });
		process.stdout.write(`${result.actions.map((line) => `  ${line}`).join("\n")}\n${result.applied ? "Applied." : "Dry run: nothing was written."}\n`);
		return 0;
	} catch (error) {
		process.stderr.write(`${command}: ${error instanceof Error ? error.message : String(error)}\n`);
		return 1;
	}
}

async function dashboardMain(): Promise<number> {
const views = ["runner", "usage", "activity", "dashboard", "timer", "herdr", "web"] as const;
const requested = process.argv[2];
const view = views.find((name) => name === requested);
if (!view) {
	printHelp();
	return requested === undefined || requested === "help" || requested === "--help" ? 0 : 1;
}

const [
	{ Hub }, { collectActivity }, { ControlRoom, taskRequest }, { SessionLocator },
	{ renderActivity }, { activitySection }, { readTimer, renderTimer, timerPath },
	{ createManagers, managerSections }, { Ledger }, { renderDashboard }, { UsageStore },
	{ buildDashboard, quotaLines }, { Herdr, inHerdrCore, ownPaneId }, { errorLines, Screen }, { FreezeDetector, freezeSummary },
	{ doctorReport }, { handleFreeze, probeClients, readHerdrConfig, sampleProcess }, { Analytics },
	{ ExternalUsage }, { publicSnapshot }, { writeJsonAtomic }, { openInBrowser },
	{ extensionDataDir, resolveAgentDir }, { leaveWhenOwnerGone },
] = await Promise.all([
	import("../src/hub/hub.ts"), import("../src/modules/activity/collect.ts"),
	import("../src/modules/activity/control-room.ts"), import("../src/modules/activity/detail.ts"),
	import("../src/modules/activity/render.ts"), import("../src/modules/activity/section.ts"),
	import("../src/modules/control/timer.ts"), import("../src/modules/manager/section.ts"),
	import("../src/modules/usage/ledger.ts"), import("../src/modules/usage/render.ts"),
	import("../src/modules/usage/store.ts"), import("../src/modules/usage/view.ts"),
	import("../src/shared/herdr.ts"), import("../src/shared/screen.ts"),
	import("../src/modules/herdr/freeze.ts"), import("../src/modules/herdr/index.ts"),
	import("../src/modules/herdr/runtime.ts"), import("../src/modules/usage/analytics.ts"),
	import("../src/modules/usage/external.ts"), import("../src/modules/usage/insights.ts"),
	import("../src/shared/data.ts"), import("../src/shared/open.ts"), import("../src/shared/paths.ts"),
	import("../src/modules/dashboard/teardown.ts"),
]);

function printHelp(): void {
	process.stdout.write(`omo-mods - add-ons for OmO

  omo-mods --version                                    Print this extension's version
  omo-mods status [--json] [--offline]                  Version, OmO registration, update check, installed OmO and its repair state; exit 1 if something needs attention
  omo-mods doctor [--json] [--engine-root PATH]         Read-only registration, repair and engine-contract diagnostics, including unreviewed builds
  omo-mods skills health [--json]                       Read-only skill check: active vs shadowed copies and routing references to skills that are not installed
  omo-mods doctor --fleet [--json]                      Compare OmO, omo-mods, hotfixes, PATH and Herdr reporters across every machine hc reaches
  omo-mods web [usage|skills|activity|setup]            Open the dashboard in your browser (chat needs a running OmO: /mods chat)
  omo-mods usage [status|json]                          Usage, quota and token stats from stored data
  omo-mods usage pin <provider> <name> | auto <provider>  Select a subscription account or resume automatic routing
  omo-mods usage pins --json                            Live subscription pins and account names (no secrets)
  omo-mods usage snapshot [--write path]                Versioned machine-readable snapshot; exit 0 ok, 3 stale, 4 all exhausted, 5 spend cap reached
  omo-mods activity [--watch]                           Background tasks and Herdr agents
  omo-mods dashboard agent --owner PANE               A subagent or background job's live tab view
  omo-mods timer [--watch]                              The running OmO timer
  omo-mods herdr doctor|recover|watch                   Check a Herdr window for a freeze, end a frozen one, or watch continuously
  omo-mods herdr install                                Install the OmO, Quota and Agents panels and the omo-main layout into Herdr.app
  omo-mods herdr link-handler install|uninstall|status   Register or remove the macOS omo-open file handler
  omo-mods runner status|run|resume|push|pull|switch|setup  Heavy work on remote omo-runner hosts; switch = pane over every runner session (omo-mods runner help)
  omo-mods session send <omo://ref> [text|-] [--json]   Message the session a Session Ref names over its SSH/Herdr route (no OmO account relay); session resolve <ref> shows the route
  omo-mods sync preview|fetch|once|watch|status|apply-settings   Share selected OmO project context via a private hub (see docs/sync.md)
  omo-mods setup                                        Register this npm install with OmO (once, after npm i -g omo-mods)
  omo-mods update [--ref BRANCH|TAG]                     Update omo-mods through the public installer (not OmO itself)
  omo-mods export-setup [-o FILE] [--with-credentials]  Pack your models, roles, providers and skills into one .tar.gz for another machine (secrets redacted unless --with-credentials)
  omo-mods import-setup <FILE|DIR> [--dry-run] [--with-credentials]  Apply such a bundle: backs up what it changes, never overwrites your skills or providers
  omo-mods upgrade [version|latest|beta|installed|reviewed] [--no-wait|--force|--when-idle] [--allow-unreviewed]  Update OmO and apply reviewed repairs; explicit --allow-unreviewed permits stock OmO without repairs
  omo-mods repair status|apply|recover|revert [--engine-root PATH]   Offline runtime repairs (stop OmO first)
  omo-mods hotfix status [--json] [--engine-root PATH]    Inspect engine fixes and runtime copies without applying changes
  omo-mods hotfix apply|revert [--engine-root PATH]       Manage engine fixes; applied automatically at session start and after OmO updates
  omo-mods slack chats|unread|open [CHAT]|read|draft|send|clear|status-set|status-clear|dnd|login|logout|status [--json] Slack API + desktop control; sends/status/DND changes need approval
  omo-mods discord chats|read|draft|send|clear|login|logout|status [--json]   Discord: bot API, desktop app as fallback; sends only an approved draft
  omo-mods proxy start|stop|status --provider opencode-go [--port N]  OpenCode Go gateway with bounded pre-output retries
  omo-mods aside-mcp                                    Read-only MCP server Aside starts itself (set up with /aside mcp install)

Inside OmO: /mods, /usage, /skills, /activity. Live quota refresh and account routing run inside OmO.\n`);
}

const color: ThemeLike = {
	fg: (c, text) => {
		const codes: Record<string, string> = { accent: "38;5;141", success: "32", warning: "33", error: "31", muted: "90", dim: "2", borderMuted: "90" };
		const code = codes[c];
		return code && process.stdout.isTTY ? `\x1b[${code}m${text}\x1b[0m` : text;
	},
	bold: (text) => (process.stdout.isTTY ? `\x1b[1m${text}\x1b[0m` : text),
};

function usageState(store: UsageStore, ledger: Ledger, agentDir: string = resolveAgentDir()): DashboardState {
	ledger.scan();
	const analytics = new Analytics(join(agentDir, "sessions"), store.path("analytics.json"));
	analytics.scan();
	const external = new ExternalUsage(store.path("external.json"));
	external.scan();
	return buildDashboard({ store, ledgerDays: ledger.days(), steeringAvailable: false, analytics: analytics.data(), externalDays: external.days(), now: Date.now() });
}

async function watch(
	render: (width: number, frame: number) => Promise<string[]> | string[],
	shouldExit: () => boolean | Promise<boolean> = () => false,
	onKey: (key: string) => "quit" | undefined = (key) => (key === "q" || key === "\u0003" ? "quit" : undefined),
	mouse: boolean | "hover" | (() => boolean | "hover") = false,
	/** Milliseconds to wait before the next frame; a key press or a resize cuts the wait short. */
	delay: () => number = () => 250,
): Promise<void> {
	// 1000 reports clicks, 1003 adds pointer motion (hover), 1006 makes both SGR-encoded.
	// Any of them makes Herdr hand wheel and drag to this pane, so native scroll and selection stop while they are on.
	const modesFor = (want: boolean | "hover"): string[] => (want === "hover" ? ["1000", "1003", "1006"] : want ? ["1000", "1006"] : []);
	const wanted = typeof mouse === "function" ? mouse : (): boolean | "hover" => mouse;
	let mouseModes: string[] = [];
	const mouseSet = (on: boolean, modes = mouseModes): string => modes.map((mode) => `\x1b[?${mode}${on ? "h" : "l"}`).join("");
	const syncMouse = (): void => {
		const next = modesFor(wanted());
		if (next.join() === mouseModes.join()) return;
		out.write(mouseSet(false) + mouseSet(true, next));
		mouseModes = next;
	};
	const out = process.stdout;
	const screen = new Screen(out);
	let frame = 0;
	let stopped = false;
	let wake: (() => void) | undefined;
	const stop = (): void => {
		if (stopped) return;
		stopped = true;
		try {
			if (process.stdin.isTTY) process.stdin.setRawMode(false);
			if (mouseModes.length) out.write(mouseSet(false));
			screen.leave();
		} catch {
			// The pane is already gone; there is no terminal left to restore.
		}
		process.exit(0);
	};
	screen.enter();
	syncMouse();
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, stop);
	out.on("error", stop);
	out.on("resize", () => {
		screen.invalidate();
		wake?.();
	});
	if (process.stdin.isTTY) {
		process.stdin.setRawMode(true);
		process.stdin.on("data", (data) => {
			try {
				if (onKey(data.toString()) === "quit") stop();
			} catch {
				// A key handler failure must not take the pane down with it.
			}
			wake?.();
		});
		process.stdin.on("end", stop);
	}
	for (;;) {
		// An exit probe that throws (an fs or Herdr race) must not kill the pane: Herdr keeps a dead pane's
		// last frame, which would freeze the Todo list at its old contents until the dashboard is reopened.
		try {
			if (await shouldExit()) stop();
		} catch {
			// Keep drawing; the next tick probes again.
		}
		if (frame % 4 === 0) syncMouse();
		const width = Math.max(1, (out.columns || 80) - 1);
		try {
			screen.draw(await render(width, frame++));
		} catch (error) {
			screen.draw(errorLines(error, width));
		}
		await new Promise<void>((resolve) => {
			const timer = setTimeout(resolve, delay());
			wake = () => {
				clearTimeout(timer);
				resolve();
			};
		});
		wake = undefined;
	}
}

function controlRoom(store: UsageStore, agentDir: string): { render: (width: number, frame: number) => Promise<string[]>; onKey: (key: string) => "quit" | undefined } {
	const room = new ControlRoom();
	const herdr = new Herdr();
	const locator = new SessionLocator(join(agentDir, "sessions"));
	const live = {
		locator,
		contextWindow: (key: string | undefined): number | undefined => {
			if (!key) return undefined;
			const model = Object.values(store.models()).find((m) => `${m.provider}/${m.id}` === key);
			return model?.contextWindow;
		},
	};
	const visibleTasks = (): TaskActivity[] => (snapshot?.tasks ?? []).filter((task) => task.state !== "stale");

	async function askOwner(action: { kind: "task-stop" | "task-resume"; task: TaskActivity }): Promise<void> {
		const { task } = action;
		const pane = task.hostPid ? await herdr.paneOfProcess(task.hostPid) : undefined;
		if (!pane) {
			room.flash = `the session that owns ${task.name} is not in a Herdr pane; ask it there`;
			return;
		}
		await herdr.promptAgent(pane, taskRequest(action.kind, task));
		room.flash = `asked the owning session (${pane}) to ${action.kind === "task-stop" ? "stop" : "resume"} ${task.name}`;
	}
	let snapshot: Awaited<ReturnType<typeof collectActivity>> | undefined;
	let lastCollect = 0;
	let quota: string[] = [];
	let lastQuota = 0;

	async function perform(action: Exclude<RoomAction, { kind: "quit" }>): Promise<void> {
		if (action.kind === "task-stop" || action.kind === "task-resume") {
			try {
				await askOwner(action);
			} catch (error) {
				room.flash = `could not reach the owning session: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
			}
			lastCollect = 0;
			return;
		}
		const agent = snapshot?.agents.find((a) => a.paneId === action.paneId);
		const name = agent?.title || agent?.agent || action.paneId;
		try {
			if (action.kind === "focus") await herdr.focusAgent(action.paneId);
			else if (action.kind === "prompt") await herdr.promptAgent(action.paneId, action.text);
			else await herdr.interruptAgent(action.paneId);
			room.flash = action.kind === "focus" ? `jumped to ${name}` : action.kind === "prompt" ? `steered ${name}` : `interrupted ${name}`;
		} catch (error) {
			room.flash = `could not reach ${name}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
		}
		lastCollect = 0;
	}

	return {
		render: async (width, frame) => {
			if (!snapshot || Date.now() - lastCollect >= 2_000) {
				snapshot = await collectActivity(Date.now(), live);
				lastCollect = Date.now();
			}
			if (Date.now() - lastQuota >= 10_000) {
				quota = quotaLines(buildDashboard({ store, ledgerDays: {}, steeringAvailable: false, now: Date.now() }));
				lastQuota = Date.now();
			}
			const selected = room.mode === "agents" ? room.selectedAgent(snapshot.agents) : undefined;
			const selectedTask = room.mode === "tasks" ? room.selectedTaskOf(visibleTasks()) : undefined;
			return renderActivity({ ...snapshot, at: Date.now() }, width, frame, [`\x1b[38;5;244m ${room.hint()}\x1b[0m`], {
				...(selected ? { selectedPane: selected.paneId } : {}),
				...(selectedTask ? { selectedTask: selectedTask.id } : {}),
				quota,
			});
		},
		onKey: (key) => {
			const action = room.mode === "tasks" && room.draft === undefined ? room.keyInTasks(key, visibleTasks()) : room.key(key, snapshot?.agents ?? []);
			if (action?.kind === "quit") return "quit";
			if (action) void perform(action);
			return undefined;
		},
	};
}

async function main(command: typeof views[number], argv: string[]): Promise<number> {
	const arg = argv[1];
	const paneView = command === "dashboard" || command === "timer" || command === "activity" || command === "runner";
	const agentDirFlag = paneView ? argv.indexOf("--agent-dir") : -1;
	const agentDir = (agentDirFlag >= 0 ? argv[agentDirFlag + 1] : undefined) ?? resolveAgentDir();
	const ownerFlag = paneView ? argv.indexOf("--owner") : -1;
	const ownerArg = ownerFlag >= 0 ? argv[ownerFlag + 1] : undefined;
	// The pane's own id: HERDR_PANE_ID in the terminal multiplexer, HC_TERMINAL_ID in Herdr.app.
	const ownPane = ownPaneId();
	const selfPane = ownPane ? { selfPane: ownPane } : {};
	// Panes opened by an OmO session name it with --owner and close themselves once it is gone; without it they stay.
	const leave = (ownerPane = ownerArg): (() => Promise<boolean>) =>
		ownerPane ? leaveWhenOwnerGone({ dataDir: extensionDataDir(agentDir), ownerPane, ...selfPane }) : async () => false;
	const store = new UsageStore(agentDir);
	// Parsing the ledger (megabytes) is only worth it for the commands that read it, never for a pane view.
	let ledgerOnce: Ledger | undefined;
	const ledger = (): Ledger => (ledgerOnce ??= new Ledger(join(agentDir, "sessions"), store.path("ledger.json")));
	switch (command) {
		case "runner": {
			const { runnerCommand } = await import("../src/modules/runner/cli.ts");
			const { PANE_IDLE_MS } = await import("../src/modules/dashboard/watch.ts");
			return runnerCommand(argv.slice(1), {
				dataDir: extensionDataDir(agentDir),
				watch: (pane) => watch(pane.render, leave(), pane.onKey, pane.mouse ?? false, () => pane.intervalMs?.() ?? PANE_IDLE_MS),
			});
		}
		case "usage": {
			const state = usageState(store, ledger(), agentDir);
			if (arg === "snapshot") {
				const accounts = state.providers.flatMap((provider) => provider.accounts);
				const snapshot = publicSnapshot({ accounts, config: state.config, spend: state.spend, ...(state.insights ? { insights: state.insights } : {}), now: state.generatedAt });
				const target = argv[2] === "--write" ? (argv[3] ?? store.path("state.json")) : undefined;
				if (target) writeJsonAtomic(target, snapshot);
				else process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`);
				return snapshot.exitCode;
			}
			if (arg === "json") process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
			else process.stdout.write(`${renderDashboard(state, process.stdout.columns || 110, color, { keyHints: false, steeringNote: false }).join("\n")}\n`);
			return 0;
		}
		case "activity":
			if (arg === "--watch" || arg === "-w") {
				const room = controlRoom(store, agentDir);
				await watch(room.render, leave(), room.onKey);
				return 0;
			}
			process.stdout.write(`${renderActivity(await collectActivity(), process.stdout.columns || 100).join("\n")}\n`);
			return 0;
		case "dashboard": {
			const ownerIndex = argv.indexOf("--owner");
			const ownerPane = ownerIndex >= 0 ? argv[ownerIndex + 1] : ownPane;
			if (arg !== "agent" || !ownerPane) {
				process.stdout.write("usage: omo-mods dashboard agent --owner <herdr pane id of the OmO session>\n");
				return 1;
			}
			const { agentPaneRenderer, mtimeCache, PANE_IDLE_MS } = await import("../src/modules/dashboard/watch.ts");
			const { readDashboardConfig } = await import("../src/modules/dashboard/config.ts");
			const models = mtimeCache(() => store.models());
			const options = {
				dataDir: extensionDataDir(agentDir),
				ownerPane,
				sessionsDir: join(agentDir, "sessions"),
				contextWindow: (key: string | undefined) => (key ? Object.values(models(store.path("models.json"))).find((m) => `${m.provider}/${m.id}` === key)?.contextWindow : undefined),
				rows: () => process.stdout.rows || 40,
				...selfPane,
			};
			const pane = agentPaneRenderer(options);
			await watch(pane.render, leave(ownerPane), pane.onKey, () => readDashboardConfig(options.dataDir).mouse ? pane.mouse ?? false : false, () => pane.intervalMs?.() ?? PANE_IDLE_MS);
			return 0;
		}
		case "timer": {
			const path = timerPath(extensionDataDir(agentDir));
			if (arg === "--watch" || arg === "-w") {
				let seen = false;
				const ownerGone = leave();
				await watch(
					(width) => renderTimer(readTimer(path), Date.now(), width),
					async () => {
						const timer = readTimer(path);
						seen ||= timer !== undefined;
						return (seen && timer === undefined) || (await ownerGone());
					},
				);
				return 0;
			}
			process.stdout.write(`${renderTimer(readTimer(path), Date.now(), process.stdout.columns || 80).join("\n")}\n`);
			return 0;
		}
		case "herdr": {
			const dataDir = extensionDataDir(agentDir);
			if (arg === "install") {
				const { herdrAppHome, installAppMods } = await import("../src/modules/herdr/app-mods.ts");
				const written = installAppMods(dataDir);
				process.stdout.write(written.length ? `Updated in ${herdrAppHome()}:\n${written.map((path) => `  ${path}`).join("\n")}\n` : `Herdr.app panels are up to date (${herdrAppHome()})\n`);
				return 0;
			}
			if (arg === "doctor" || arg === undefined) {
				process.stdout.write(`${await doctorReport()}\n`);
				return 0;
			}
			if ((arg === "recover" || arg === "watch") && inHerdrCore()) {
				process.stdout.write("Herdr.app (herdr-core) draws its own window; the freeze watchdog only applies to the terminal herdr client. omo-mods herdr doctor checks herdr-core.\n");
				return 0;
			}
			if (arg === "recover" || arg === "watch") {
				const detector = new FreezeDetector({ clients: () => probeClients(), sample: (pid) => sampleProcess(pid), now: Date.now, spotCheckMs: arg === "recover" ? 0 : 120_000 });
				const rounds = arg === "recover" ? 2 : Number.POSITIVE_INFINITY;
				let found = 0;
				for (let round = 0; round < rounds; round++) {
					for (const event of await detector.step()) {
						found++;
						const handled = await handleFreeze(dataDir, event, arg === "recover" ? "recover" : readHerdrConfig(dataDir).freeze, arg === "recover");
						process.stdout.write(`${freezeSummary(event)}\n  ${handled.freed ? "freed (stuck notification helper ended; window kept)" : handled.reattached ? "re-attached" : handled.ended ? "ended; run herdr to re-attach" : "left running"} · evidence: ${handled.evidence}\n`);
					}
					if (round + 1 < rounds) await new Promise((resolve) => setTimeout(resolve, arg === "recover" ? 2_000 : 10_000));
				}
				if (arg === "recover" && found === 0) process.stdout.write("No frozen Herdr window found.\n");
				return 0;
			}
			printHelp();
			return 1;
		}
		case "web": {
			const dataDir = extensionDataDir(agentDir);
			const hub = new Hub();
			hub.configure(dataDir);
			hub.register({
				id: "usage",
				title: "Usage",
				state: async () => usageState(store, ledger()),
				action: async (name, body) => {
					if (name === "paid") store.saveConfig({ paidPolicy: body.value === "never" ? "never" : "last-resort" });
					else if (name !== "refresh") throw new Error("account routing changes need a running OmO session: use /usage there");
					return usageState(store, ledger());
				},
			});
			const managers = createManagers(agentDir, process.cwd());
			for (const section of managerSections(() => managers)) hub.register(section);
			hub.register(activitySection(() => dataDir));
			const { consoleSection } = await import("../src/modules/console/section.ts");
			const { MODULE_INFO } = await import("../src/modules/registry.ts");
			const { exportSetup, importSetup } = await import("../src/modules/console/bundle.ts");
			hub.register(consoleSection({
				agentDir, dataDir, home: homedir(), moduleInfo: () => MODULE_INFO,
				exportSetup: (o) => exportSetup({ agentDir, home: homedir(), ...o }),
				importSetup: (d, o) => importSetup(d, { agentDir, home: homedir(), ...o }),
			}));
			const url = await hub.open(arg ?? "usage");
			openInBrowser(url);
			process.stdout.write(`OmO Mods dashboard: ${url}\n(ctrl+c to stop)\n`);
			setInterval(() => undefined, 60_000);
			await new Promise<void>((resolve) => process.once("SIGINT", () => resolve()));
			await hub.close();
			return 0;
		}
	}
}

return main(view, process.argv.slice(2));
}
