// Runs on the worker, not the launcher. Keep credentials, messages and the
// transcript there. The client connects to an existing TUI; it never opens one.
export const runnerProbe = String.raw`
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const home = os.homedir(), agent = path.join(home, ".omo/agent");
const modules = path.join(home, ".omo/mods/omo-mods/dist/src/modules");
const { id, file, previous, action, socket } = JSON.parse(process.argv[1]);
const read = name => { try { return JSON.parse(fs.readFileSync(name, "utf8")); } catch {} };
async function project(state, pid) {
  const { readGoalHud } = await import(modules + "/dashboard/hud.js");
  const { readBranch } = await import(modules + "/dashboard/hud-extras.js");
  const { nowLine } = await import(modules + "/dashboard/now.js");
  const { readWatchdogState } = await import(modules + "/control/watch-state.js");
  const stat = fs.statSync(file);
  const stamp = [stat.ino, stat.size, stat.mtimeMs].join(":");
  let todos, requests;
  if (stamp !== previous) {
    const { SessionLogFollower } = await import(modules + "/dashboard/log.js");
    const view = new SessionLogFollower(file).refresh();
    if (view.sessionId !== id) throw Error("Transcript changed");
    todos = view.todos;
    requests = view.usage.turns;
  }
  const watchdog = readWatchdogState(agent + "/omo-mods", id);
  const { model, thinkingLevel, contextUsage: ctx, usageTotals: usage, cwd, sessionName } = state;
  let omoVersion;
  if (Number.isSafeInteger(pid) && process.platform === "linux") {
    try {
      const brand = fs.readFileSync("/proc/" + pid + "/environ", "utf8").split("\0").find(v => v.startsWith("SENPI_BRAND="));
      const display = brand && JSON.parse(brand.slice("SENPI_BRAND=".length)).displayVersion;
      if (typeof display === "string" && /^[\w.+-]{1,60}$/.test(display)) omoVersion = display;
    } catch {}
  }
  const hud = {
    sessionId: id, sessionFile: file, sessionName, cwd, omoVersion, host: os.hostname(),
    branch: await readBranch(cwd).catch(() => undefined), lastRunAt: stat.mtimeMs,
    now: nowLine({ busy: state.isStreaming || state.isCompacting || state.isBashRunning, paused: watchdog?.mode === "paused",
      waitingForUser: !!state.blocking_question, now: Date.now() }),
    provider: model?.provider, model: model?.id && model.id + (model.reasoning && thinkingLevel ? ":" + thinkingLevel : ""),
    thinking: thinkingLevel, fastMode: state.fastMode, todos, goal: readGoalHud(path.dirname(file), id),
    context: ctx && { tokens: ctx.tokens, window: ctx.contextWindow, percent: ctx.percent },
    totals: usage && { input: usage.input, output: usage.output, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite,
      latestCacheHitRate: usage.latestCacheHitRate, requests },
  };
  return { hud, watchdog, stamp };
}
async function probe() {
  if (!/^[\w-]+$/.test(id) || !file.endsWith(".jsonl") || !fs.realpathSync(file).startsWith(fs.realpathSync(agent + "/sessions") + "/")) return;
  const api = await import(home + "/.bun/install/global/node_modules/@code-yeongyu/senpi/dist/bundle/index.js");
  const open = [];
  try {
    for (const e of await api.listHostEndpoints(agent)) {
      if (e.endpoint_kind !== "tui" || !e.socket) continue;
      const owner = read(e.dir + "/tui-session.json");
      if (owner && (owner.id !== id || owner.path !== file)) continue;
      const client = new api.RpcClient({ socketPath: e.socket });
      try {
        await client.start();
        const rows = await client.listSessions();
        if (rows.length === 1 && rows[0].sessionId === id && rows[0].sessionPath === file) {
          open.push({ client, endpoint: e.socket, pid: owner?.pid });
          continue;
        }
      } catch {}
      await client.stop();
    }
    if (open.length !== 1) return;
    const { client, endpoint, pid } = open[0];
    const state = await client.getState();
    if (state.sessionId !== id || state.sessionFile !== file) return;
    if (action) {
      if (socket !== endpoint) return;
      if (action.action === "model") await client.setModel(action.provider, action.model);
      else if (action.action === "thinking") await client.setThinkingLevel(action.level);
      else return;
      return { ok: true };
    }
    const snapshot = await project(state, pid);
    const models = await client.getAvailableModels().catch(() => []);
    const thinkingLevels = await client.getAvailableThinkingLevels().catch(() => []);
    return { ...snapshot, socket: endpoint, plugins: {
      current: { provider: state.model?.provider, model: state.model?.id, thinking: state.thinkingLevel },
      models: models.map(({ provider, id, name, reasoning, contextWindow }) => ({ provider, id, name, reasoning, contextWindow })),
      thinkingLevels,
    } };
  } finally { for (const { client } of open) await client.stop(); }
}
const deadline = setTimeout(() => process.exit(1), 8000);
try { console.log(JSON.stringify(await probe() ?? null)); }
catch { process.exitCode = 1; }
finally { clearTimeout(deadline); }`;
