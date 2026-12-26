// Runs locally under Bun, outside the short-lived QuickJS click context.
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { prepareFile, windowsOpen } from "./snapshot.mjs";

/** @typedef {{machine?:string|null, runner?:string, path?:string, line?:number, column?:number, url?:string}} Request */
/** @typedef {{command:string,args:string[],close:()=>Promise<void>,snapshot?:string,forwarded?:boolean}} Task */
const execute = promisify(execFile);
const destination = /^(?:[a-zA-Z0-9_][\w.-]*@)?[a-zA-Z0-9_][\w.-]*$/;
const sshOptions = ["-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes", "-oConnectTimeout=5", "-oClearAllForwardings=yes",
  "-oControlPath=none", "-oUpdateHostKeys=no", "-oForwardAgent=no", "-oForwardX11=no", "-oPermitLocalCommand=no"];
const quote = (/** @type {string} */ value) => `'${value.replaceAll("'", "'\\''")}'`;
/** @param {NodeJS.ProcessEnv} env */
export function localHcPath(env = process.env, platform = process.platform, home = homedir()) {
  const name = platform === "win32" ? "hc.exe" : "hc";
  const places = [join(home, ".local", "bin", name)];
  if (platform === "win32") places.push(join(env.LOCALAPPDATA || join(home, "AppData", "Local"), "Programs", "herdr-core", name));
  return places.find((path) => existsSync(path)) ?? "hc";
}

/** @param {string} command @param {string[]} args */
async function run(command, args) {
  try {
    const { stdout } = await execute(command, args, { timeout: 12000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
    return stdout;
  } catch (error) {
    const stderr = error instanceof Error && "stderr" in error ? String(error.stderr) : "";
    for (const message of ["The file is too large to copy.", "Only regular files can be opened.", "The file changed during transfer."]) {
      if (stderr.split(/\r?\n/).includes(message)) throw new Error(message);
    }
    // execFile's default message contains the entire command, possibly including a private URL.
    const killed = error instanceof Error && "killed" in error && error.killed;
    throw new Error(`${killed ? "Timed out running" : "Could not run"} ${command}. Check the connection and retry.`);
  }
}

/** @param {Request} request */
export async function transport({ machine, runner }, invoke = run) {
  if (!machine && !runner) throw new Error("Missing remote origin.");
  if ((machine && !/^[\w][\w.-]*$/.test(machine)) || (runner && !destination.test(runner))) throw new Error("Invalid remote origin.");
  const hc = localHcPath();
  /** @type {string[] | null} */
  let targets = [];
  if (machine) {
    /** @type {{machines: {name:string,state:string,via:boolean,target:string}[]}} */
    const { machines } = JSON.parse(await invoke(hc, ["machine", "ls", "--json"]));
    const matches = machines.filter(m => m.name === machine);
    const entry = matches.length === 1 ? matches[0] : undefined;
    if (entry?.state !== "connected") throw new Error(`${machine} is not connected. Reconnect in Herdr and retry.`);
    if (entry.via || !destination.test(entry.target ?? "")) targets = null;
    else targets.push(entry.target);
  }
  if (runner) targets?.push(runner);
  const runRemote = (/** @type {string[]} */ argv) => {
    // hc preserves argument boundaries. Only the inner OpenSSH hop needs POSIX quoting.
    const args = runner ? ["ssh", ...sshOptions, runner, argv.map(quote).join(" ")] : argv;
    return machine ? invoke(hc, ["exec", "--on", machine, "--timeout", "10", "--", ...args])
      : invoke(args[0], args.slice(1));
  };
  return { targets, runRemote };
}

/** @param {string} url */
function browser(url) {
  const [command, args] = process.platform === "win32" ? windowsOpen(url)
    : [process.platform === "darwin" ? "/usr/bin/open" : "xdg-open", [url]];
  return { command, args, close: async () => {} };
}

/** @param {Request} request @param {()=>void} [onActivity] @returns {Promise<Task>} */
export async function prepare(request, onActivity) {
  if (!request.url) {
    if (!request.path) throw new Error("Missing remote file.");
    return prepareFile({ path: request.path, line: request.line, column: request.column, ...await transport(request) });
  }
  const url = new URL(request.url);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Invalid web link.");
  const name = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!["localhost", "127.0.0.1", "[::1]", "0.0.0.0", "[::]"].includes(name)) {
    if (/^127\.|\.localhost$|^\[::ffff:/.test(name)) throw new Error("Use localhost, 127.0.0.1 or [::1] for this remote link.");
    return browser(url.href);
  }
  const { targets } = await transport(request);
  if (!targets) throw new Error("This Herdr connection has no SSH destination for forwarding.");
  const { startTunnel } = await import("./tunnel.mjs");
  const host = name === "[::1]" || name === "[::]" ? "::1" : name === "localhost" ? "localhost" : "127.0.0.1";
  const tunnel = await startTunnel({ targets, host, port: Number(url.port || (url.protocol === "https:" ? 443 : 80)), onActivity, timeoutMs: 12000 });
  url.hostname = name === "localhost" ? "localhost" : "127.0.0.1";
  url.port = String(tunnel.port);
  return { ...browser(url.href), close: tunnel.close, forwarded: true };
}

// A single worker owns exactly one lease. The parent only acknowledges the
// click once the system opener has succeeded. No persistent daemon or registry.
/** @param {Request} request @param {(command:string,args:string[])=>Promise<unknown>} launch
 * @param {number} idleMs @param {AbortSignal} [signal] */
export async function serve(request, launch = run, idleMs = 10 * 60_000, signal) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @type {Promise<void> | undefined} */
  let closing;
  const task = await prepare(request, () => timer?.refresh());
  const closed = Promise.withResolvers();
  const close = () => {
    signal?.removeEventListener("abort", close);
    clearTimeout(timer);
    return closing ??= task.close().then(() => closed.resolve(undefined));
  };
  signal?.addEventListener("abort", close, { once: true });
  try {
    signal?.throwIfAborted();
    await launch(task.command, task.args);
    signal?.throwIfAborted();
    if (task.snapshot || task.forwarded) timer = setTimeout(close, idleMs);
    else await close();
    return { close, closed: closed.promise, notice: task.snapshot ? "Opened a read-only copy. The temporary copy expires in 10 minutes." : undefined };
  } catch (error) {
    await close();
    throw error;
  }
}

async function worker() {
  const controller = new AbortController();
  process.once("SIGTERM", () => controller.abort());
  process.once("SIGINT", () => controller.abort());
  const request = JSON.parse(await Bun.stdin.text());
  const lease = await serve(request, run, undefined, controller.signal);
  process.stdout.write(JSON.stringify({ notice: lease.notice }) + "\n");
}

/** @param {string} payload */
async function dispatch(payload) {
  const child = spawn(process.execPath, ["--no-env-file", import.meta.path, "--worker"], {
    detached: true, stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
  });
  const deadline = setTimeout(() => { child.kill(); child.stdout.destroy(); }, 22000);
  child.stdin.on("error", () => {});
  child.stdin.end(payload);
  const replies = createInterface({ input: child.stdout });
  try {
    for await (const line of replies) {
      const result = JSON.parse(line);
      if (result.error) throw new Error(result.error);
      console.log(JSON.stringify(result));
      return;
    }
    throw new Error("Remote opener stopped. Check the connection and retry.");
  } finally {
    clearTimeout(deadline);
    replies.close();
    child.stdout.destroy();
    child.unref();
  }
}

if (import.meta.main) {
  const child = process.argv[2] === "--worker";
  try {
    if (child) await worker();
    else await dispatch(process.argv[2]);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Remote open failed.";
    if (child) console.log(JSON.stringify({ error: message }));
    else console.error(message);
    process.exitCode = 1;
  }
}
