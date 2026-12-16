// A loopback tunnel to a service on a trusted machine. Each local connection runs its own `ssh -W` (stdio
// forwarding: bytes pass untouched, no listener on any remote side, no config forwards, no shared multiplexer).
// Two targets run the same strict ssh on the first hop, so the second name resolves in that machine's ssh config.
import { spawn } from "node:child_process";
import { createServer } from "node:net";

/** @typedef {import("node:child_process").ChildProcessWithoutNullStreams} Child */
/** @typedef {{ child: Child, exited: Promise<string> }} Run */
/** @typedef {"127.0.0.1" | "::1" | "localhost"} Host */

const TARGET = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]{0,31}@)?[A-Za-z0-9_][A-Za-z0-9._-]{0,252}$/;
/** @type {Record<Host, string>} */
const HOSTS = { "127.0.0.1": "127.0.0.1", "::1": "[::1]", localhost: "localhost" };
// Known hosts only, never prompt or write known_hosts, never use or start a ControlMaster, drop every config forward.
const STRICT = [
  "BatchMode=yes", "StrictHostKeyChecking=yes", "UpdateHostKeys=no", "CheckHostIP=no", "ConnectTimeout=10",
  "ControlMaster=no", "ControlPath=none", "ClearAllForwardings=yes", "ExitOnForwardFailure=yes", "ForwardAgent=no",
  "ForwardX11=no", "PermitLocalCommand=no", "RequestTTY=no", "RemoteCommand=none", "EscapeChar=none", "Tunnel=no",
  "ServerAliveInterval=15", "ServerAliveCountMax=3",
];
/** @param {"ERROR" | "DEBUG2"} level */
const sshOptions = (level) => [...STRICT, `LogLevel=${level}`].flatMap((option) => ["-o", option]);
// ssh's own record that the remote side connected the forwarded channel (OpenSSH logs it at debug2).
const OPENED = /^debug\d: (?:.*: )?channel \d+: open confirm\b/m;
/** @param {string} word */
const quote = (word) => `'${word.replaceAll("'", `'\\''`)}'`;

/**
 * Readiness never speaks the service's protocol: the probe's ssh reports that the remote TCP connection opened,
 * then the probe ends without sending or awaiting a byte.
 * @param {{ targets: string[], host: Host, port: number, onActivity?: () => void, timeoutMs?: number, ssh?: string[] }} options
 * @returns {Promise<{ host: "127.0.0.1", port: number, close: () => Promise<void> }>}
 */
export async function startTunnel({ targets, host, port, onActivity, timeoutMs = 20_000, ssh = ["ssh"] }) {
  if (!Array.isArray(targets) || targets.length < 1 || targets.length > 2 || !targets.every((t) => typeof t === "string" && TARGET.test(t)))
    throw new TypeError("targets must be one or two plain ssh destinations");
  if (!Object.hasOwn(HOSTS, host)) throw new TypeError("host must be 127.0.0.1, ::1 or localhost");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new TypeError("port must be an integer from 1 to 65535");
  const route = `${targets.join(" -> ")} ${HOSTS[host]}:${port}`;
  /** @param {"ERROR" | "DEBUG2"} level Only the -W ssh logs at `level`; a first hop stays at ERROR. */
  const command = (level) => {
    const forward = [...sshOptions(level), "-W", `${HOSTS[host]}:${port}`];
    return targets.length === 1
      ? [...ssh.slice(1), ...forward, "--", targets[0]]
      : [...ssh.slice(1), ...sshOptions("ERROR"), "--", targets[0], ["ssh", ...forward, "--", targets[1]].map(quote).join(" ")];
  };
  /** @type {Set<Run>} */
  const runs = new Set();
  /** @type {Set<import("node:net").Socket>} */
  const sockets = new Set();

  /** @param {"ERROR" | "DEBUG2"} level @param {(log: string) => void} [onLog] @returns {Run} */
  const open = (level, onLog) => {
    const child = spawn(ssh[0], command(level), { env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    let log = "";
    child.stdin.on("error", () => {});
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (/** @type {string} */ text) => { if (log.length < 262_144) log += text; onLog?.(log); });
    /** @type {Promise<string>} */
    const exited = new Promise((resolve) => {
      /** @param {number | null} code @param {Error} [error] */
      const done = (code, error) => {
        runs.delete(run);
        const reason = log.split(/\r?\n/).filter((line) => line && !line.startsWith("debug")).join("\n");
        resolve(reason || error?.message || `ssh exited ${code}`);
      };
      child.once("error", (error) => done(null, error));
      child.once("close", (code) => done(code));
    });
    const run = { child, exited };
    runs.add(run);
    return run;
  };
  /** @param {Run} run */
  const stop = async ({ child, exited }) => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    const escalate = setTimeout(() => child.kill("SIGKILL"), 3_000);
    await exited;
    clearTimeout(escalate);
  };

  /** @type {(value: null) => void} */
  let opened = () => {};
  /** @type {Promise<null>} */
  const confirmed = new Promise((resolve) => { opened = resolve; });
  const probe = open("DEBUG2", (log) => { if (OPENED.test(log)) opened(null); });
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let deadline;
  /** @type {Promise<Error>} */
  const expired = new Promise((resolve) => {
    deadline = setTimeout(() => resolve(new Error(`tunnel ${route} timed out after ${timeoutMs} ms`)), timeoutMs);
  });
  const failure = await Promise.race([confirmed, probe.exited.then((reason) => new Error(`tunnel ${route} unreachable: ${reason}`)), expired]);
  clearTimeout(deadline);
  await stop(probe);
  if (failure) throw failure;

  /** @type {Promise<void> | null} */
  let closing = null;
  const activity = () => { try { onActivity?.(); } catch {} };
  const server = createServer((socket) => {
    if (closing) return void socket.destroy();
    sockets.add(socket);
    const run = open("ERROR");
    socket.on("error", () => {});
    socket.on("data", activity);
    run.child.stdout.on("data", activity);
    socket.pipe(run.child.stdin);
    run.child.stdout.pipe(socket);
    socket.once("close", () => { sockets.delete(socket); void stop(run); });
    void run.exited.then(() => socket.end());
  });
  const close = () => closing ??= (async () => {
    /** @type {Promise<void>} */
    const shut = new Promise((resolve) => server.close(() => resolve()));
    for (const socket of sockets) socket.destroy();
    await Promise.all([...runs].map(stop));
    await shut;
  })();
  try {
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => resolve(null)); });
  } catch (error) {
    await close();
    throw error;
  }
  return { host: "127.0.0.1", port: /** @type {import("node:net").AddressInfo} */ (server.address()).port, close };
}
