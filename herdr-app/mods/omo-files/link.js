import * as herdr from "herdr";
import { encoded, openFile, powershell } from "./media.js";
import { absolute, decodeFilePath, resolvePath } from "./paths.js";

// Use the clicked terminal, never the currently focused one. A runner pane's
// outer cwd and verified local path both belong to the SSH client.
/** @param {import("herdr").LinkClick["source"]} source */
async function origin(source) {
  const address = source.terminal ?? "";
  const parts = address.split("/");
  const prefix = parts.length > 1 ? parts[0] : null;
  if (prefix && source.machine && prefix !== source.machine) throw new Error("Conflicting terminal machine. Reconnect and retry.");
  const machine = source.machine || prefix;
  if (parts.length > 2) throw new Error("Ambiguous terminal address. Open the machine directly in Herdr.");
  const pane = herdr.panes?.().find(p => p.terminal === address && (!source.pane || p.pane === source.pane));
  if (source.pane && herdr.panes && !pane) throw new Error("The clicked terminal changed. Check the machine and click again.");
  if (pane?.program?.key !== "ssh") return { machine, cwd: source.cwd };
  const root = machine ? ".omo/agent/omo-mods" : (await paths()).dataDir || `${herdr.home()}/.omo/agent/omo-mods`;
  const load = async (/** @type {string} */ file) => JSON.parse(await herdr.readTextFile(`${root}/${file}`, { on: machine }) || "null");
  const rows = await load("runner/spaces.json");
  const row = Array.isArray(rows) && rows.reverse().find(r => r?.paneId === address || r?.paneId === parts.at(-1));
  const workspace = row && (row.workspaceId === "" || row.workspaceId === source.space || (machine && `${machine}/${row.workspaceId}` === source.space));
  if (!workspace || !source.space || !/^[\w-]+$/.test(row.handoffId ?? "") || !Number.isFinite(row.openedAt) ||
      Math.abs(Date.now() - row.openedAt) > 86400000) {
    throw new Error("Cannot verify this SSH terminal’s origin. Connect the machine directly in Herdr and retry.");
  }
  const config = await load("config-omo-runner.json");
  const entry = Array.isArray(config?.runners) && config.runners.find((/** @type {{name:string}} */ r) => r.name === row.runner);
  if (!entry) throw new Error("Runner configuration is missing. Reconnect the runner and retry.");
  const host = entry.host ?? entry.ip ?? entry.name;
  return { machine, runner: entry.user && !entry.host ? `${entry.user}@${host}` : host, cwd: row.remoteDir };
}

async function paths() {
  return JSON.parse(await herdr.readTextFile(`${herdr.appHome()}/mods/omo-runners/paths.json`) || "{}");
}

/** @param {{machine: string | null, runner?: string}} owner @param {{url:string} | {path:string,line?:number,column?:number}} request */
async function external({ machine, runner }, request) {
  const bun = (await paths()).bunPath || `${herdr.home()}/.bun/bin/bun${herdr.window()?.platform === "windows" ? ".exe" : ""}`;
  const script = `${herdr.appHome()}/mods/omo-files/open-link.mjs`;
  const result = await herdr.exec(bun, ["--no-env-file", script, JSON.stringify({ machine, runner, ...request })], { on: null, timeout: 26000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Cannot reach the link host. Reconnect and retry.");
  const notice = JSON.parse(result.stdout).notice;
  if (notice) herdr.notify({ title: "Remote file", body: notice });
  return "handled";
}

/** @param {import("herdr").LinkClick} click */
export async function handleLink({ link, source }) {
  const url = link.kind === "url" ? link.url || link.raw : link.raw;
  if (/^https?:\/\//i.test(url)) {
    // QuickJS has no WHATWG URL parser. Let Bun canonicalize numeric, IPv6
    // and escaped authorities rather than accidentally opening local loopback.
    const host = /^https?:\/\/([^/?#]+)/i.exec(url)?.[1] ?? "";
    if (!/^(?:[a-z0-9-]+\.)*[a-z][a-z0-9-]*(?::\d+)?$/i.test(host) || /(?:^|\.)localhost(?::\d+)?$/i.test(host)) {
      const owner = await origin(source);
      if (owner.machine || owner.runner) return external(owner, { url });
    }
    const platform = herdr.window()?.platform;
    const result = platform === "windows"
      ? await powershell(`$ErrorActionPreference='Stop'; Start-Process -FilePath (${encoded(url)})`)
      : await herdr.exec(platform === "linux" ? "xdg-open" : "/usr/bin/open", [url], { on: null });
    if (result.code !== 0) throw new Error(result.stderr || `open exited ${result.code}`);
    return "handled";
  }
  // Keep application schemes out of path resolution. Drive letters and
  // path:line[:column] references are not URI schemes.
  if (/^[a-z][a-z\d+.-]*:/i.test(url) && !/^(?:(?:file|omo-open):\/\/|[a-z]:[\\/]|[^:]+:\d+(?::\d+)?(?:-\d+)?$)/i.test(url)) return "pass";
  const owner = await origin(source);
  const outside = herdr.layoutOptions?.().panel_files === false || owner.runner;
  const remote = owner.machine || owner.runner;
  const custom = /^omo-open:\/\//i.test(link.raw);
  if (outside && !remote && !custom) return "pass";
  let path = link.kind === "file" && !owner.runner ? link.path : null;
  let line = link.kind === "file" ? link.line : undefined;
  let column = link.kind === "file" ? link.column : undefined;
  if (!path) {
    const uri = /^(?:omo-open|file):\/\/(?:localhost)?(\/[^?#]*)$/i.exec(link.raw);
    if (uri) {
      path = decodeFilePath(uri[1]);
      const hint = custom && /:(\d+)(?::(\d+))?$/.exec(path);
      if (hint) {
        path = path.slice(0, hint.index);
        line = Number(hint[1]);
        column = hint[2] ? Number(hint[2]) : undefined;
      }
    }
    else if (link.kind === "file" && !/^file:/i.test(link.raw)) {
      path = link.line ? link.raw.replace(/(?::\d+(?::\d+)?(?:-\d+)?|#L\d+(?:-L?\d+)?)$/, "") : link.raw;
    } else return "pass";
  }
  if (!owner.cwd && !absolute(path) && !path.startsWith("~/")) {
    if (remote && outside) throw new Error("No remote working directory. Click an absolute file path instead.");
    return "pass";
  }
  const target = resolvePath(path, owner.cwd);
  if (outside) {
    if (remote) return external(owner, { path: target, line, column });
    await openFile(target, null);
    return "handled";
  }
  herdr.setShared("omo.files.open", {
    path: target, machine: owner.machine, line: line ?? null, column: column ?? null, at: Date.now(),
  });
  herdr.run("layout.select", { stack: "panel-body", child: "files" });
  herdr.run("layout.show", { id: "panel" });
  return "handled";
}
