// Each mod runs in its own sandbox. The installer puts this module beside each consumer.
import * as core from "herdr";
import { exec, focused, panes, readTextFile, spaces, terminals, writeTextFile } from "herdr";

/** @param {string | null | undefined} address */
const machineOf = address => address?.includes("/") ? address.split("/")[0] : null;

// Layout/overlay terminals and terminal.show replacements keep the underlying
// window's tab and space. Neither is a fallback source for those terminals.
/** @param {string | null} pin */
export function panelFocus(pin = null) {
  const f = focused(), all = panes();
  const address = pin || f?.shown || f?.terminal;
  const on = machineOf(address || f?.tab);
  const own = new Set(address ? [address] : []);
  const isolated = pin || f?.shown || f?.pane === null;
  if (f && !isolated) {
    for (const p of all) if (p.tab === f.tab && p.terminal && machineOf(p.terminal) === on) own.add(p.terminal);
  }
  return { f, all, address, own, monitorTab: !isolated && !on ? f?.tab : null };
}

export function workspaceLocation() {
  const f = focused(), space = spaces().find(s => f?.space ? s.id === f.space : s.active);
  const address = f?.shown || f?.terminal;
  const pane = address ? panes().find(p => p.terminal === address) : f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = address ? machineOf(address) : space?.machine || machineOf(f?.space);
  const cwd = pane?.cwd || (f?.shown ? terminals().find(t => t.address === address)?.cwd : f?.cwd);
  return { cwd: cwd || (on === (space?.machine ?? null) ? space?.folder : undefined), on, space: space?.id };
}

/** @param {string} address @param {string} data */
export function remoteNotice(address, data) {
  const machine = machineOf(address);
  return `No ${data} available from ${address}. Check that omo-mods is installed and enabled on ${machine}, then start a new OmO session there.`;
}

const nativeReads = new Set();

// Some Herdr versions implement remote readTextFile via cat. Ask the core
// directly for dashboard JSON, without launching a process on the runner.
/** @param {string} path @param {string} on */
export async function remoteText(path, on) {
  if (typeof core !== "undefined" && typeof core.hc === "function" && path.startsWith(".omo/agent/omo-mods/dashboard/") && path.endsWith(".json")) {
    const r = await core.hc(["file", "read", "--on", on, "--", path]);
    if (r.code === 0) return r.stdout;
    if (!/unrecognized subcommand|unknown command|unsupported operation|unknown method|file too large|exceeds .*limit/i.test(r.stderr)) return null;
  }
  if (!nativeReads.has(on)) {
    try {
      const r = await exec("cat", [path], { on });
      if (r.code === 0) return r.stdout;
      if (!/cannot start cat|program not found/i.test(r.stderr)) return null;
    } catch (error) {
      if (!/cannot start cat|program not found|ENOENT/i.test(String(error))) throw error;
    }
    nativeReads.add(on);
  }
  return readTextFile(path, { on });
}

const publish = `const fs=require("node:fs"), [dir,id,text]=process.argv.slice(1);
fs.mkdirSync(dir,{recursive:true});
const tmp=dir+"/."+id+".tmp";
fs.writeFileSync(tmp,text,{flag:"wx",mode:0o600});
try {fs.renameSync(tmp,dir+"/"+id+".json")} finally {fs.rmSync(tmp,{force:true})}`;

/** @param {string} folder @param {object} body @param {string | null} on */
export async function sendPanelRequest(folder, body, on) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const text = JSON.stringify({ id, ...body });
  if (!on) {
    await writeTextFile(`${folder}/${id}.json`, text, null);
    return id;
  }
  // Retry only a missing executable, never an ambiguous delivery. Payloads
  // are argv, not interpolated into shell or interpreter source.
  const args = [folder, id, text];
  const script = 'mkdir -p "$1" && printf %s "$3" > "$1/.$2.tmp" && mv "$1/.$2.tmp" "$1/$2.json"';
  let r;
  try {
    r = await exec("sh", ["-c", script, "sh", ...args], { on });
  } catch (error) {
    if (!/cannot start sh\b|spawn sh ENOENT/i.test(String(error))) throw error;
    r = await exec("bun.exe", ["-e", publish, "--", ...args], { on });
  }
  if (r.code !== 0) throw new Error(r.stderr.trim() || "could not reach the session");
  return id;
}

// OSC reports from an SSH child say "omo" too. Never identify it from a
// project name, the latest session, or a substring of a different transcript.
/** @param {string} address @param {import("herdr").PaneInfo | undefined} pane @param {(path: string) => any} read */
export function liveSession(address, pane, read) {
  const term = typeof terminals === "function" ? terminals().find(t => t.address === address) : null;
  const app = term?.report?.app ?? pane?.app ?? pane?.program?.key;
  const argv = term?.foreground?.argv?.length ? term.foreground.argv : term?.argv;
  const ssh = Array.isArray(argv) && /(^|[\\/])ssh(?:\.exe)?$/i.test(argv[0]);
  if (app !== "omo" && !ssh) return null;
  const report = { status: pane?.status ?? term?.status, message: term?.report?.msg, cwd: pane?.cwd ?? term?.cwd, ssh };
  if (!ssh) return { report };
  const command = argv.at(-1);
  const session = typeof command === "string" && /(?:^|\s)--session(?:=|\s+)(?:'([^']+)'|"([^"]+)"|([^\s'"]+))(?=\s|$)/.exec(command);
  const fallback = app === "omo" ? { report } : null;
  if (!session) return fallback;
  const ref = session[1] ?? session[2] ?? session[3];
  const target = argv.at(-2);
  const statuses = read("runner/status.json")?.statuses;
  if (!Array.isArray(statuses)) return fallback;
  const matches = statuses.filter(s => {
    const r = s?.runner;
    if (!r?.name) return false;
    const host = r.host ?? r.ip ?? r.name;
    return target === r.name || target === (r.user && !r.host ? `${r.user}@${host}` : host);
  });
  if (matches.length !== 1) return fallback;
  const host = matches[0];
  const sessions = host.sessions;
  const found = Array.isArray(sessions) && sessions.find(s => s?.file === ref || s?.id === ref);
  if (!found || typeof found.id !== "string" || typeof found.cwd !== "string") return fallback;
  const state = !host.up ? "offline" : Date.now() - host.checkedAt > 180_000 || !found.live ? "unknown" : "running";
  return { report, source: { via: target, file: found.file }, job: { runner: host.runner.name, jobId: found.id, title: found.title, cwd: found.cwd, state,
    todo: found.todo, last: found.last, at: host.checkedAt } };
}
