import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { statSync } from "node:fs";
import { hostname } from "node:os";
import type { Hub } from "../../hub/hub.ts";
import { health } from "../../shared/health.ts";
import { Herdr, inHerdr, ownPaneId } from "../../shared/herdr.ts";
import { extensionDataDir, omoVersion, resolveAgentDir } from "../../shared/paths.ts";
import { readOmoVersionInfo, refreshOmoVersionInfo } from "../../shared/version.ts";
import { guarded, safeInterval, safeTimeout } from "../../shared/timers.ts";
import { collectTasks, goalScope, sessionTasks, taskDirs } from "../activity/collect.ts";
import { showAgentPane, syncAgentPanes, type TilerDeps } from "./agents.ts";
import { deliver, deliveryTarget, inboxDir, pendingMessages, writeReceipt } from "./agent-inbox.ts";
import { closeSessionPanes, pruneStaleDashboardData, restartSessionPanes } from "./teardown.ts";
import { followJobs, isJobKey, JobBook, opensOwnTab, writeJobs } from "./jobs.ts";
import { clearResume, type DashboardConfig, HEARTBEAT_MS, MAX_AGENT_PANES, readDashboardConfig, readSlots, writeDashboardConfig, writeOwner } from "./config.ts";
import { followGoalHud, type HudSnapshot, readGoalHud, readSessionAccount, writeHud } from "./hud.ts";
import { isRecord } from "../usage/util.ts";
import { SessionLogFollower, todosFromPayload } from "./log.ts";
import { readWatchdogState } from "../control/watch-state.ts";
import { nowLine } from "./now.ts";
import { Subagents } from "./watch.ts";
import { HandoffWatch } from "../runner/handoffs.ts";
import { rosterAgents, rosterRunners, writeRoster } from "./roster.ts";
import { captureStatuses, HudExtras } from "./hud-extras.ts";
import { handlePanelRequest, PanelRequests } from "./requests.ts";
import { pluginsSnapshot, writePlugins } from "./plugins.ts";
import { rosterDags } from "./dags.ts";
import { DashboardFooter, detectRemoteApp, footerMode, hasAppPanels } from "./footer.ts";
import { routeTaskWidget } from "./task-widget.ts";
import { applyMcpRequest, McpQueue } from "./mcp.ts";
import { applyAgentRequest } from "./agent-requests.ts";
import { addAutomation, cancelAutomation, publishAutomations } from "./automations.ts";
import { applyRunnerRequest, canPullRunner } from "./runner-requests.ts";
import { applyBotRequest } from "../bots/index.ts";
import { AgentFeeds } from "./feeds.ts";
import { nativeAgentTabs, openAgentMonitor } from "./monitor-tab.ts";
import { hasApp, inHerdrCore } from "../../shared/herdr-core.ts";
import { ownHandoff } from "../runner/handoffs.ts";
import { DashboardNotifications } from "./notifications.ts";
import { HerdrFileLinks } from "../herdr/file-links-runtime.ts";
import { registerSessionSendTool } from "./session-ref.ts";

const COMMANDS = ["help", "close", "status", "subagents on", "subagents off", "subagents max", "mouse on", "mouse off", "footer native", "footer hidden", "notify on", "notify off", "links on", "links off"];
const USAGE = `usage: /dashboard [help|close|status|subagents on|off|subagents max 1-${MAX_AGENT_PANES}|mouse on|off|footer native|hidden|notify on|off|links on|off]`;

export default function dashboardModule(pi: ExtensionAPI, _hub: Hub): void {
	const fileLinks = new HerdrFileLinks(pi);
	registerSessionSendTool(pi, extensionDataDir(resolveAgentDir()));
	let dataDir: string | undefined;
	let watcher: ReturnType<typeof setInterval> | undefined;
	let syncing = false;
	let inboxTimer: ReturnType<typeof setInterval> | undefined;
	let delivering = false;
	/** Delivers what was typed in this session's subagent panes; see agent-inbox.ts. */
	const deliverInbox = async (): Promise<void> => {
		const ctx = ctxRef;
		const owner = selfPane();
		if (delivering || !ctx || !dataDir || !owner) return;
		const dir = inboxDir(dataDir, owner);
		const messages = pendingMessages(dir);
		if (messages.length === 0) return;
		delivering = true;
		try {
			for (const message of messages) {
				const receipt = await deliver(message, {
					...(ctx.evalHandleHost ? { sender: ctx.evalHandleHost } : {}),
					ownerSessionId: ctx.sessionManager.getSessionId(),
					task: (id) => deliveryTarget(taskDirs(ctx.cwd), id),
					viaSession: async (text) => pi.sendUserMessage(text, ctx.isIdle() ? {} : { deliverAs: "followUp" }),
				});
				writeReceipt(dir, receipt);
			}
		} finally {
			delivering = false;
		}
	};
	let follower: SessionLogFollower | undefined;

	// On an omo-runner (no Herdr there) the panels' files are published under the runner handoff instead; the
	// launching machine's panels find them through its runner/spaces.json.
	let runnerOwner: string | undefined;
	const selfPane = (): string | undefined => ownPaneId() ?? runnerOwner;
	const publishing = (): boolean => inHerdr() || runnerOwner !== undefined;
	// Aborted at session_shutdown: Herdr calls and start waits still in flight then (panes opening as the
	// session closes) end instead of outliving it. Closing the panes at quit uses its own client.
	let session = new AbortController();
	const herdr = (): Herdr => new Herdr(undefined, undefined, { signal: session.signal });
	/** guarded(), except that work cut short by the session closing is not reported as an error. */
	const untilShutdown = (scope: string, fn: () => Promise<unknown>): (() => void) => {
		const signal = session.signal;
		return guarded(scope, async () => {
			try {
				await fn();
			} catch (error) {
				if (!signal.aborted) throw error;
			}
		});
	};
	let ctxRef: ExtensionContext | undefined;
	const statuses = new Map<string, string>();
	let restoreStatuses: (() => void) | undefined;
	let extras = new HudExtras();
	let extrasBusy = false;
	let subagents: Subagents | undefined;
	let handoffs: HandoffWatch | undefined;
	let feeds = new AgentFeeds();
	let notifications: DashboardNotifications | undefined;
	let feedTimer: ReturnType<typeof setInterval> | undefined;
	const notify = (snapshot: Parameters<DashboardNotifications["collect"]>[0]): void => {
		if (!dataDir || !notifications || !ctxRef) return;
		for (const notice of notifications.collect(snapshot, readDashboardConfig(dataDir).notify !== false)) {
			if (notice.error) ctxRef.ui.notify(`${notice.title}: ${notice.body}`, "error");
			guarded("dashboard notification", () => herdr().notify(notice.title, notice.body, notice.error ? "request" : "done"))();
		}
	};
	let requests: PanelRequests | undefined;
	let pluginsTimer: ReturnType<typeof setInterval> | undefined;
	let lastPlugins = "";
	const footer = new DashboardFooter();
	let taskWidget: ReturnType<typeof routeTaskWidget> | undefined;
	let mcpInventory: unknown;
	const mcpQueue = new McpQueue();
	let stopInventory: (() => void) | undefined;
	let stopGoal: (() => void) | undefined;
	let stopGoalEvent: (() => void) | undefined;
	const inventoryChanged = (raw: unknown): void => {
		if (!ctxRef || !isRecord(raw) || raw.sessionId !== ctxRef.sessionManager.getSessionId()) return;
		mcpInventory = raw.snapshot;
		snapshotPlugins(ctxRef, true);
	};

	function snapshotPlugins(ctx: ExtensionContext, force = false, model = ctx.model): void {
		const owner = selfPane();
		if (!dataDir || !owner || ctx.mode !== "tui" || !publishing()) return;
		const snapshot = pluginsSnapshot(pi, ctx, model, mcpInventory);
		const key = JSON.stringify({ ...snapshot, updatedAt: 0 });
		if (!force && key === lastPlugins) return;
		lastPlugins = key;
		writePlugins(dataDir, owner, snapshot);
	}
	/** Queued MCP changes run at agent_end or on the plugins tick, whichever first finds the session idle (agent_end can still be busy). */
	function flushQueuedMcp(ctx: ExtensionContext): void {
		guarded("dashboard queued MCP change", async () => {
			const now = Date.now();
			const channel = requests;
			const outcomes = await mcpQueue.flush(ctx, (request, index) => applyMcpRequest(request, ctx, pluginsSnapshot(pi, ctx, ctx.model, mcpInventory).mcp.map((item) => item.name), now + index));
			// Failures last: the result file keeps one answer, so the one that needs attention stays readable.
			for (const outcome of outcomes) {
				channel?.report(outcome);
				if (!outcome.ok) ctx.ui.notify(`Queued MCP change failed: ${outcome.error}`, "error");
			}
		})();
	}

	function requestInventory(ctx: ExtensionContext): void {
		pi.events?.emit("senpi.rpc.mcp_inventory.request", {
			sessionId: ctx.sessionManager.getSessionId(),
			respond: (snapshot: unknown) => guarded("dashboard MCP inventory", async () => { mcpInventory = await snapshot; snapshotPlugins(ctxRef ?? ctx, true); })(),
		});
	}

	function snapshotRoster(ctx: ExtensionContext): void {
		const owner = selfPane();
		if (!dataDir || !owner || ctx.mode !== "tui" || !inHerdr() || !subagents || !handoffs) return;
		const now = Date.now();
		const rosterDataDir = dataDir;
		const sessionId = ctx.sessionManager.getSessionId();
		const scope = goalScope(ctx.sessionManager.getSessionDir(), sessionId);
		jobBook.setScope(sessionId, scope?.id);
		const dags = rosterDags(taskDirs(ctx.cwd), sessionId, now);
		const agents = feeds.publish(dataDir, subagents.of(sessionId, now, ctx.cwd, scope?.startedAt), now, owner);
		const snapshot = {
			sessionId, updatedAt: now,
			subagents: rosterAgents(agents, dags),
			runners: rosterRunners(handoffs.rows(now)).map((row) => ({ ...row, canPull: canPullRunner(rosterDataDir, row.id, ctx.cwd) })),
			runnerHosts: handoffs.hosts(),
			dags,
		};
		writeRoster(dataDir, owner, snapshot);
		notify(snapshot);
	}

	const refreshExtras = (ctx: ExtensionContext): void => {
		if (extrasBusy) return;
		extrasBusy = true;
		const current = extras;
		const signal = session.signal;
		guarded("dashboard HUD extras", async () => {
			try {
				await current.refresh(ctx.cwd, (footer.data?.getExtensionStatuses() ?? statuses).get("memory"), signal);
				if (!signal.aborted && current === extras) snapshotHud(ctxRef ?? ctx);
			} finally {
				extrasBusy = false;
			}
		})();
	};

	// Followed from load on: OmO sends each source's list at session_start, possibly before this module's own handler runs.
	// OmO's own emitters treat the bus as optional (SDK hosts), so a host without one just shows no jobs.
	const jobBook = new JobBook();
	let jobsFlush: ReturnType<typeof setTimeout> | undefined;
	const flushJobs = (): void => {
		jobsFlush = undefined;
		const owner = selfPane();
		if (!dataDir || !owner || !ctxRef || ctxRef.mode !== "tui" || !inHerdr()) return;
		const dags = rosterDags(taskDirs(ctxRef.cwd), ctxRef.sessionManager.getSessionId());
		const jobs = jobBook.jobs().map((job) => {
			const dag = job.kind === "dag" ? dags.find((run) => run.id === job.id) : undefined;
			return dag ? { ...job, progress: dag.progress, progressLabel: `${Math.round(dag.progress * dag.nodes.length)} / ${dag.nodes.length} nodes` } : job;
		});
		writeJobs(dataDir, owner, { sessionId: ctxRef.sessionManager.getSessionId(), updatedAt: Date.now(), jobs });
		notify({ jobs });
	};
	const jobsChanged = (): void => {
		jobsFlush ??= safeTimeout("dashboard background jobs", flushJobs, 250);
	};
	const jobFeed = followJobs(pi.events, jobBook, jobsChanged);
	jobFeed.start();

	// In Herdr.app a subagent's tab is the native agent view, not a terminal running one more bun process per tab.
	const tiler = (dir: string, owner: string): TilerDeps => ({ herdr: herdr(), dataDir: dir, ownerPane: owner, ...(inHerdrCore() && hasApp() ? { native: nativeAgentTabs(owner, undefined, dir) } : {}) });

	let lastHud = "";
	let lastHudNow: string | undefined;
	let hudAt = 0;
	let busy = false;
	let waitingForUser = false;
	const activeTools = new Map<string, { tool: string; startedAt: number }>();

	function currentNow(ctx: ExtensionContext, now: number): string {
		const sessionId = ctx.sessionManager.getSessionId();
		const dirs = taskDirs(ctx.cwd);
		const scope = goalScope(ctx.sessionManager.getSessionDir(), sessionId);
		const subagents = sessionTasks(collectTasks(now, dirs), sessionId, dirs, scope?.startedAt).filter((task) => task.state === "running").length;
		const jobs = jobBook.jobs().filter((job) => job.endedAt === undefined).length;
		const tool = [...activeTools.values()].at(-1);
		const paused = dataDir !== undefined && readWatchdogState(dataDir, sessionId)?.mode === "paused";
		return nowLine({
			busy,
			...(tool ? { tool: tool.tool, toolStartedAt: tool.startedAt } : {}),
			subagents,
			jobs,
			paused,
			waitingForUser,
			now,
		});
	}

	/** Publishes OmO's HUD figures for native Herdr.app panels; an unchanged snapshot is rewritten once per heartbeat. */
	function snapshotHud(ctx: ExtensionContext, force = false, model = (ctxRef ?? ctx).model): void {
		const owner = selfPane();
		if (!dataDir || !owner || ctx.mode !== "tui" || !publishing()) return;
		const path = ctx.sessionManager.getSessionFile();
		if (path && follower?.path !== path) follower = new SessionLogFollower(path);
		const view = path && follower ? follower.refresh() : undefined;
		const todos = view?.todos ?? [];
		const usage = ctx.getContextUsage();
		const manager = ctx.sessionManager as unknown as { getUsageTotals?: () => Record<string, unknown> };
		const raw = typeof manager.getUsageTotals === "function" ? manager.getUsageTotals() : undefined;
		const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
		// Interval callbacks retain the context from session_start.
		const modelContext = ctxRef ?? ctx;
		const thinking = model?.reasoning ? `:${pi.getThinkingLevel()}` : "";
		const branch = footer.data ? footer.data.getGitBranch() ?? undefined : extras.branch;
		const sessionName = ctx.sessionManager.getSessionName();
		const now = Date.now();
		const version = readOmoVersionInfo(now);
		const hostVersion = version.current ?? omoVersion();
		const nowText = currentNow(ctx, now);
		const goal = readGoalHud(ctx.sessionManager.getSessionDir(), ctx.sessionManager.getSessionId());
		const account = readSessionAccount(dataDir, ctx.sessionManager.getSessionId(), model?.provider);
		const hud: HudSnapshot = {
			statuses: Object.fromEntries(footer.data?.getExtensionStatuses() ?? statuses),
			...(goal ? { goal } : {}),
			...(account ? { account } : {}),
			thinking: pi.getThinkingLevel(),
			host: hostname(),
			sessionId: ctx.sessionManager.getSessionId(),
			cwd: ctx.cwd,
			...(path ? { sessionFile: path, lastRunAt: statSync(path, { throwIfNoEntry: false })?.mtimeMs } : {}),
			...(branch ? { branch } : {}),
			...(extras.memory ? { memory: extras.memory } : {}),
			todos,
			...(usage ? { context: { tokens: usage.tokens, window: usage.contextWindow, percent: usage.percent } } : {}),
			totals: {
				input: num(raw?.input), output: num(raw?.output), cacheRead: num(raw?.cacheRead), cacheWrite: num(raw?.cacheWrite), cost: num(raw?.cost),
				requests: view?.usage.turns ?? 0,
				...(typeof raw?.latestCacheHitRate === "number" ? { latestCacheHitRate: raw.latestCacheHitRate } : {}),
			},
			...(model ? { model: `${model.id}${thinking}`, provider: model.provider, fastMode: (modelContext.effectiveServiceTier ?? modelContext.serviceTier) === "priority" } : {}),
			...(hostVersion ? { omoVersion: hostVersion } : {}),
			...(version.available ? { omoUpdateVersion: version.available } : {}),
			...(sessionName ? { sessionName } : {}),
			now: nowText,
			updatedAt: now,
		};
		const key = JSON.stringify({ ...hud, now: undefined, updatedAt: 0 });
		if (!force && key === lastHud && nowText === lastHudNow && now - hudAt < HEARTBEAT_MS) return;
		lastHud = key;
		lastHudNow = nowText;
		hudAt = now;
		writeHud(dataDir, owner, hud);
	}

	function publish(ctx: ExtensionContext): void {
		const owner = selfPane();
		if (!dataDir || !owner || ctx.mode !== "tui" || !publishing()) return;
		const sessionFile = ctx.sessionManager.getSessionFile();
		const contextWindow = ctx.model?.contextWindow;
		writeOwner(dataDir, owner, {
			sessionId: ctx.sessionManager.getSessionId(),
			sessionDir: ctx.sessionManager.getSessionDir(),
			cwd: ctx.cwd,
			pid: process.pid,
			updatedAt: Date.now(),
			...(sessionFile ? { sessionFile } : {}),
			...(typeof contextWindow === "number" ? { contextWindow } : {}),
		});
	}

	/**
	 * Gives this session's running subagents their tabs; overlapping ticks are skipped rather than queued.
	 * Tabs leave the session's own layout alone, so they open in a maximized or narrow window too.
	 */
	async function syncAgents(ctx: ExtensionContext): Promise<{ opened: string[]; assigned: string[]; closed: string[] }> {
		const owner = selfPane();
		const none = { opened: [], assigned: [], closed: [] };
		if (!dataDir || !owner || syncing) return none;
		syncing = true;
		try {
			const sessionId = ctx.sessionManager.getSessionId();
			const dirs = taskDirs(ctx.cwd);
			const scope = goalScope(ctx.sessionManager.getSessionDir(), sessionId);
			jobBook.setScope(sessionId, scope?.id);
			const mine = sessionTasks(collectTasks(Date.now(), dirs), sessionId, dirs, scope?.startedAt);
			const jobs = jobBook.jobs();
			const firstRow = readSlots(dataDir, owner).length === 0;
			if (firstRow && !mine.some((task) => task.state === "running") && !jobs.some(opensOwnTab)) return none;
			publish(ctx);
			return await syncAgentPanes(tiler(dataDir, owner), mine, readDashboardConfig(dataDir).maxAgentPanes, jobs);
		} finally {
			syncing = false;
		}
	}

	pi.on("session_start", async (_event, ctx) => {
		if (session.signal.aborted) session = new AbortController();
		dataDir = extensionDataDir(ctx.agentDir);
		try { pruneStaleDashboardData(dataDir); } catch { /* best-effort startup hygiene */ }
		ctxRef = ctx;
		await fileLinks.start(ctx, readDashboardConfig(dataDir).links !== false);
		mcpInventory = undefined;
		busy = false;
		waitingForUser = false;
		activeTools.clear();
		follower = undefined;
		lastHud = "";
		jobBook.setScope(ctx.sessionManager.getSessionId(), goalScope(ctx.sessionManager.getSessionDir(), ctx.sessionManager.getSessionId())?.id);
		jobFeed.start();
		void refreshOmoVersionInfo().catch(() => undefined);
		const handoff = inHerdr() ? undefined : ownHandoff();
		runnerOwner = handoff ? `handoff-${handoff}` : undefined;
		if (ctx.mode !== "tui" || !publishing()) return;
		restoreStatuses?.();
		statuses.clear();
		restoreStatuses = captureStatuses(ctx.ui, statuses);
		extras = new HudExtras();
		subagents = new Subagents({ dataDir, ownerPane: selfPane() ?? "", sessionsDir: ctx.sessionManager.getSessionDir() });
		handoffs = new HandoffWatch(dataDir, undefined, true);
		feeds = new AgentFeeds();
		notifications = inHerdr() ? new DashboardNotifications(dataDir, selfPane() ?? "", ctx.sessionManager.getSessionId()) : undefined;
		stopGoal?.();
		stopGoalEvent?.();
		const goalChanged = guarded("dashboard goal", () => snapshotHud(ctxRef ?? ctx, true));
		const sessionDir = ctx.sessionManager.getSessionDir();
		stopGoal = sessionDir ? followGoalHud(sessionDir, ctx.sessionManager.getSessionId(), goalChanged) : undefined;
		stopGoalEvent = pi.events?.on("goal_store_changed", (raw) => {
			if (isRecord(raw) && raw.threadId === (ctxRef ?? ctx).sessionManager.getSessionId()) goalChanged();
		});
		footer.apply(ctx, readDashboardConfig(dataDir), () => snapshotHud(ctxRef ?? ctx, true));
		taskWidget?.dispose();
		taskWidget = routeTaskWidget(ctx.ui);
		taskWidget.setHidden(footerMode(readDashboardConfig(dataDir)) === "hidden");
		if (!hasAppPanels()) {
			const dir = dataDir;
			untilShutdown("dashboard remote Herdr.app", async () => {
				if (!await detectRemoteApp() || ctxRef !== ctx) return;
				footer.apply(ctx, readDashboardConfig(dir), () => snapshotHud(ctxRef ?? ctx, true));
				taskWidget?.setHidden(footerMode(readDashboardConfig(dir)) === "hidden");
			})();
		}
		stopInventory?.();
		stopInventory = pi.events?.on("senpi.rpc.mcp_inventory.changed", inventoryChanged);
		requestInventory(ctx);
		publish(ctx);
		snapshotHud(ctx);
		snapshotPlugins(ctx, true);
		snapshotRoster(ctx);
		refreshExtras(ctx);
		if (jobsFlush) clearTimeout(jobsFlush);
		flushJobs();
		inboxTimer ??= safeInterval("dashboard agent inbox", () => deliverInbox(), 500);
		await requests?.stop();
		const pane = selfPane();
		if (pane) requests = new PanelRequests(dataDir, pane, async (raw) => {
			const current = ctxRef ?? ctx;
			const scope = { dataDir: extensionDataDir(current.agentDir), agentDir: current.agentDir, sessionId: current.sessionManager.getSessionId(), pane };
			try {
				return await handlePanelRequest(raw, pi, current, {
					mcp: async (request) => {
						if (!current.isIdle() || current.isCompacting?.()) {
							const replaced = mcpQueue.add(request, request.id);
							if (replaced) requests?.report({ id: replaced, ok: false, error: `replaced by a newer change to ${request.name}` });
							return { data: { queued: true } };
						}
						return applyMcpRequest(request, current, pluginsSnapshot(pi, current, current.model, mcpInventory).mcp.map((item) => item.name));
					},
					runner: (request) => applyRunnerRequest(request, { dataDir: scope.dataDir, cwd: current.cwd }),
					bot: (request) => applyBotRequest(pi, current, request),
					message: async (request) => {
						if (request.sessionId && request.sessionId !== scope.sessionId) throw new Error(`Session ${request.sessionId} is no longer in this pane (it now runs ${scope.sessionId})`);
						const queued = !current.isIdle();
						pi.sendUserMessage(request.text, queued ? { deliverAs: "followUp" } : {});
						return { data: { queued } };
					},
					agent: (request) => applyAgentRequest(request, {
						ownerSessionId: scope.sessionId,
						...(current.evalHandleHost ? { host: current.evalHandleHost, sender: current.evalHandleHost } : {}),
						task: (id) => {
							const dirs = taskDirs(current.cwd);
							if (!sessionTasks(collectTasks(Date.now(), dirs), scope.sessionId, dirs).some((task) => task.id === id)) return undefined;
							return deliveryTarget(dirs, id);
						},
						open: async (id) => {
							const dirs = taskDirs(current.cwd);
							const task = sessionTasks(collectTasks(Date.now(), dirs), scope.sessionId, dirs).find((task) => task.id === id);
							if (!task) throw new Error("Subagent is not owned by this session");
							await openAgentMonitor(task, { dataDir: scope.dataDir, owner: pane, fallback: () => showAgentPane(tiler(scope.dataDir, pane), task) });
						},
						viaSession: async (text) => pi.sendUserMessage(text, current.isIdle() ? {} : { deliverAs: "followUp" }),
					}),
					automation: async (request) => {
						if (request.op === "add") addAutomation(scope, request.kind, Date.now() + request.minutes * 60_000, "panel", request.label, Date.now(), (text) => current.ui.notify(text, "info"));
						else await cancelAutomation(scope, request.automationId, async (id) => {
							const result = await pi.executeTool("schedule_prompt", { action: "cancel", id });
							if (result.isError) throw new Error("Schedule cancellation failed");
						}, Date.now());
						publishAutomations(scope);
					},
				});
			} finally {
				if (!session.signal.aborted) {
					snapshotHud(ctxRef ?? current, true);
					snapshotPlugins(ctxRef ?? current, true);
				}
			}
		});
		pluginsTimer ??= safeInterval("dashboard plugins", () => { requestInventory(ctxRef ?? ctx); snapshotPlugins(ctxRef ?? ctx); flushQueuedMcp(ctxRef ?? ctx); }, 10_000);
		feedTimer ??= safeInterval("dashboard live feeds", () => {
			snapshotRoster(ctxRef ?? ctx);
			flushJobs();
		}, 1_500);
		if (watcher) return;
		watcher = safeInterval("dashboard agent tabs", untilShutdown("dashboard agent tabs", async () => {
			if (!dataDir) return;
			publish(ctxRef ?? ctx);
			snapshotHud(ctxRef ?? ctx);
			refreshExtras(ctxRef ?? ctx);
			if (!inHerdr() || !health.enabled("herdr")) return;
			if (!readDashboardConfig(dataDir).subagentPane) return;
			const agentTabs = (await syncAgents(ctx)).assigned.filter((key) => !isJobKey(key)).length;
			if (agentTabs > 0 && footerMode(readDashboardConfig(dataDir)) !== "hidden") ctx.ui.notify(`${agentTabs > 1 ? `${agentTabs} subagents are` : "A subagent is"} working in ${agentTabs > 1 ? "their own tabs" : "its own tab"} · OmO Agents lists them`, "info");
		}), 3_000);
	});

	pi.on("model_select", async (event, ctx) => {
		ctxRef = ctx;
		publish(ctx);
		// This hook runs before the engine commits the switch; ctx.model still names the old model.
		snapshotHud(ctx, true, event.model);
		snapshotPlugins(ctx, true, event.model);
	});

	pi.on("thinking_level_select", async (_event, ctx) => {
		ctxRef = ctx;
		snapshotHud(ctx, true);
		snapshotPlugins(ctx, true);
	});

	pi.on("mcp_servers_change", async (_event, ctx) => {
		ctxRef = ctx;
		snapshotPlugins(ctx, true);
	});

	pi.on("agent_start", async (_event, ctx) => {
		busy = true;
		snapshotHud(ctx);
	});

	pi.on("agent_end", async (_event, ctx) => {
		busy = false;
		activeTools.clear();
		snapshotHud(ctx);
		requestInventory(ctx);
		flushQueuedMcp(ctx);
	});

	pi.on("tool_execution_start", async (event, ctx) => {
		activeTools.set(event.toolCallId, { tool: event.toolName, startedAt: Date.now() });
		snapshotHud(ctx);
	});

	pi.on("tool_execution_end", async (event, ctx) => {
		activeTools.delete(event.toolCallId);
		if (event.toolName === "todo" && !event.isError && follower && isRecord(event.result)) {
			// The tool-end event can precede the transcript writer flushing its tool result.
			const todos = todosFromPayload(event.result.details);
			if (todos) follower.refresh().todos = todos;
		}
		snapshotHud(ctx);
	});

	pi.on("ui_prompt_start", async (event, ctx) => {
		waitingForUser = event.kind === "question";
		snapshotHud(ctx);
	});

	pi.on("ui_prompt_end", async (event, ctx) => {
		if (event.kind === "question") waitingForUser = false;
		snapshotHud(ctx);
	});

	pi.on("session_shutdown", async (event) => {
		fileLinks.stop();
		session.abort();
		await requests?.stop();
		requests = undefined;
		if (pluginsTimer) clearInterval(pluginsTimer);
		pluginsTimer = undefined;
		if (feedTimer) clearInterval(feedTimer);
		feedTimer = undefined;
		lastPlugins = "";
		footer.restore();
		taskWidget?.dispose();
		taskWidget = undefined;
		stopInventory?.();
		stopInventory = undefined;
		stopGoal?.();
		stopGoal = undefined;
		stopGoalEvent?.();
		stopGoalEvent = undefined;
		restoreStatuses?.();
		restoreStatuses = undefined;
		statuses.clear();
		if (inboxTimer) clearInterval(inboxTimer);
		inboxTimer = undefined;
		if (watcher) clearInterval(watcher);
		watcher = undefined;
		jobFeed.stop();
		jobBook.endSession();
		if (jobsFlush) clearTimeout(jobsFlush);
		jobsFlush = undefined;
		// A reload or a switch to another session keeps the panes for the next session_start; a quit takes them along.
		if (event.reason !== "quit" || !dataDir || !inHerdr()) return;
		const pane = selfPane();
		if (pane && pane === process.env.HC_TERMINAL_ID) {
			try { clearResume(dataDir, pane, process.pid); }
			catch (error) { health.recordError("clear Herdr resume pointer", error); }
		}
		const { errors } = await closeSessionPanes(new Herdr(), dataDir);
		for (const error of errors) health.recordError("agent tabs at quit", error);
	});

	const describe = (config: DashboardConfig): string => [
		`Subagent and background job tabs: ${config.subagentPane ? `on · up to ${config.maxAgentPanes} tabs` : "off"}`,
		`Agent-tab mouse: ${config.mouse ? "on" : "off (native scrolling and selection)"}`,
		`Footer: ${footerMode(config)}${config.footer ? ` (configured ${config.footer})` : " (host default)"}`,
		`Notifications: ${config.notify === false ? "off" : "on"}`,
		`Herdr file links: ${config.links === false ? "off" : "on (requires registered omo-open handler)"}`,
	].join("\n");

	// The pane views are separate processes running omo-mods' code from disk: this restarts the ones this
	// session opened, in place, so they show the code on disk now. OmO's /reload is left alone.
	pi.registerCommand("omo-mods", {
		description: "omo-mods for this session only: reload restarts this session's agent tabs that run older code than is on disk",
		argumentHint: "reload",
		getArgumentCompletions: (prefix) => ("reload".startsWith(prefix.trim()) ? [{ value: "reload", label: "reload" }] : []),
		handler: async (args, ctx) => {
			if (args.trim() !== "reload") return ctx.ui.notify("usage: /omo-mods reload", "info");
			if (!inHerdr() || !selfPane()) return ctx.ui.notify("/omo-mods reload restarts agent tabs, which need OmO running inside a Herdr pane", "error");
			try {
				const { restarted, current, errors } = await restartSessionPanes(herdr());
				for (const error of errors) health.recordError("omo-mods reload", error);
				const panes = (n: number): string => `${n} agent tab${n === 1 ? "" : "s"}`;
				const upToDate = current ? ` · ${panes(current)} already on the current code` : "";
				if (errors.length > 0) return ctx.ui.notify(`Restarted ${panes(restarted)}; ${errors.length} did not restart (/dashboard close lets running tabs reopen)${upToDate}`, "warning");
				if (restarted) return ctx.ui.notify(`Restarted ${panes(restarted)} of this session on the current code${upToDate}`, "info");
				ctx.ui.notify(current ? `Nothing to restart: ${panes(current)} already on the current code` : "This session has no agent tab open", "info");
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
			}
		},
	});

	pi.registerCommand("dashboard", {
		description: "Herdr subagent tabs: status, automatic tabs, tab limit and mouse controls (omo-mods)",
		argumentHint: USAGE.slice("usage: /dashboard ".length),
		getArgumentCompletions: (prefix) => COMMANDS.filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
		handler: async (args, ctx) => {
			dataDir ??= extensionDataDir(ctx.agentDir);
			const [sub = "status", value, count] = args.trim().split(/\s+/).filter(Boolean);
			try {
				if (sub === "help") return ctx.ui.notify(USAGE, "info");
				if (sub === "links" && (value === "on" || value === "off")) {
					const config = writeDashboardConfig(dataDir, { links: value === "on" });
					await fileLinks.start(ctx, config.links !== false);
					return ctx.ui.notify(describe(config), "info");
				}
				if (sub === "notify" && (value === "on" || value === "off")) {
					return ctx.ui.notify(describe(writeDashboardConfig(dataDir, { notify: value === "on" })), "info");
				}
				if (sub === "status") return ctx.ui.notify("now  " + currentNow(ctx, Date.now()) + "\n" + describe(readDashboardConfig(dataDir)), "info");
				if (sub === "footer" && (value === "native" || value === "hidden")) {
					const config = writeDashboardConfig(dataDir, { footer: value });
					footer.apply(ctx, config, () => snapshotHud(ctxRef ?? ctx, true));
					taskWidget?.setHidden(footerMode(config) === "hidden");
					snapshotHud(ctx, true);
					return ctx.ui.notify(describe(config), "info");
				}
				if (sub === "subagents" && (value === "on" || value === "off")) {
					return ctx.ui.notify(describe(writeDashboardConfig(dataDir, { subagentPane: value === "on" })), "info");
				}
				if (sub === "subagents" && value === "max") {
					const max = Number(count);
					if (!Number.isInteger(max) || max < 1 || max > MAX_AGENT_PANES) throw new Error(USAGE);
					return ctx.ui.notify(describe(writeDashboardConfig(dataDir, { maxAgentPanes: max })), "info");
				}
				if (sub === "mouse" && (value === "on" || value === "off")) {
					return ctx.ui.notify(describe(writeDashboardConfig(dataDir, { mouse: value === "on" })), "info");
				}
				if (sub === "close") {
					if (!inHerdr() || !selfPane()) throw new Error("subagent tabs need OmO running inside Herdr");
					const { agents, errors } = await closeSessionPanes(new Herdr(), dataDir);
					if (errors.length > 0) throw errors[0];
					return ctx.ui.notify("Closed " + agents + " subagent tabs", "info");
				}
				throw new Error(USAGE);
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
			}
		},
	});
}
