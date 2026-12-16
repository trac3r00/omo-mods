import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startTunnel } from "../herdr-app/mods/omo-files/tunnel.mjs";

// A stand-in for ssh. It records its argv and emulates the `-W` hop (directly or inside the nested remote
// command) by connecting to that port on this machine's 127.0.0.1, standing in for the remote loopback. At
// LogLevel=DEBUG2 it logs OpenSSH's channel "open confirm" line, split across writes, around debug noise.
// It fails like OpenSSH for refused ports and unknown hosts, and "silent" hops never answer.
const FAKE = String.raw`
import { appendFileSync } from "node:fs";
import { connect } from "node:net";
const argv = process.argv.slice(2);
appendFileSync(import.meta.dir + "/ssh.log", JSON.stringify({ pid: process.pid, argv }) + "\n");
let at = argv.indexOf("--"), opts = argv.slice(0, at), dest = argv[at + 1];
const remote = argv[at + 2];
if (remote !== undefined) {
  const words = [...remote.matchAll(/'((?:[^']|'\\'')*)'/g)].map((m) => m[1].replaceAll("'\\''", "'"));
  if (words[0] !== "ssh") process.exit(127);
  at = words.indexOf("--"); opts = words.slice(1, at); dest = words[at + 1];
}
const debug = opts.find((o) => o.startsWith("LogLevel=")) === "LogLevel=DEBUG2";
if (debug) process.stderr.write("debug1: Authenticated to " + dest + " using \"publickey\".\r\n");
if (dest.startsWith("unknown")) { process.stderr.write("Host key verification failed.\r\n"); process.exit(255); }
if (dest.startsWith("silent")) { process.stdin.resume(); } else {
  const port = Number(/:(\d+)$/.exec(opts[opts.indexOf("-W") + 1])[1]);
  const sock = connect({ host: "127.0.0.1", port });
  sock.on("connect", () => {
    if (debug) {
      process.stderr.write("debug2: channel_input_open_confirmation: channel 0: open con");
      process.stderr.write("firm rwindow 2097152 rmax 32768\r\ndebug2: channel 0: rcvd adjust 65536\r\n");
    }
    process.stdin.on("data", (d) => sock.write(d));
    process.stdin.on("end", () => sock.end());
  });
  sock.on("data", (d) => process.stdout.write(d));
  sock.on("end", () => process.stdout.write("", () => process.exit(0)));
  sock.on("error", (e) => {
    process.stderr.write("channel 0: open failed: connect failed: " + (e.code === "ECONNREFUSED" ? "Connection refused" : e.message) + "\r\nstdio forwarding failed\r\n");
    process.exit(255);
  });
}
`;

const dir = mkdtempSync(join(tmpdir(), "omo-tunnel-test-"));
const fake = join(dir, "fake-ssh.mjs");
writeFileSync(fake, FAKE);
const log = join(dir, "ssh.log");
writeFileSync(log, "");
const ssh = [process.execPath, fake];
const owned = [];
afterEach(async () => {
  for (const close of owned.splice(0)) await close();
  writeFileSync(log, "");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const calls = () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const STRICT = ["BatchMode=yes", "StrictHostKeyChecking=yes", "UpdateHostKeys=no", "ControlMaster=no", "ControlPath=none", "ClearAllForwardings=yes", "ForwardAgent=no", "PermitLocalCommand=no", "EscapeChar=none"];
const options = (args) => args.filter((a, i) => args[i - 1] === "-o");
const strict = (args) => STRICT.every((o) => options(args).includes(o));
const level = (args) => options(args).filter((o) => o.startsWith("LogLevel="));
const failure = (promise) => promise.then(() => null, (e) => e);
const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

// A TCP echo service that records, per connection, how many bytes it was sent.
async function echo() {
  const received = [];
  const sockets = new Set();
  const server = createServer((sock) => {
    const i = received.push(0) - 1;
    sockets.add(sock);
    sock.on("data", (d) => { received[i] += d.length; sock.write(d); });
    sock.on("end", () => sock.end());
    sock.on("close", () => sockets.delete(sock));
  });
  const port = await listen(server);
  owned.push(() => { for (const s of sockets) s.destroy(); return new Promise((resolve) => server.close(resolve)); });
  return { port, received };
}
function roundTrip(port, payload) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const sock = connect({ host: "127.0.0.1", port }, () => sock.write(payload));
    sock.on("data", (d) => { chunks.push(d); size += d.length; if (size >= payload.length) sock.end(); });
    sock.on("close", () => resolve(Buffer.concat(chunks)));
    sock.on("error", reject);
  });
}
const refused = (port) => new Promise((resolve) => {
  const sock = connect({ host: "127.0.0.1", port });
  sock.on("connect", () => { sock.destroy(); resolve(false); });
  sock.on("error", (e) => resolve(e.code === "ECONNREFUSED"));
});
// Every byte value, ssh escape sequences and a TLS ClientHello prefix, then incompressible bulk.
const PAYLOAD = Buffer.concat([
  Buffer.from(Array.from({ length: 256 }, (_, i) => i)), Buffer.from("\r\n~.\n~C\r\n"),
  Buffer.from([0x16, 0x03, 0x01, 0x02, 0x00, 0x01]), crypto.getRandomValues(new Uint8Array(256 * 1024)),
]);

test("rejects unsafe targets, hosts and ports before spawning anything", async () => {
  const bad = [
    { targets: [] }, { targets: ["a", "b", "c"] }, { targets: "bob@bob-mini" }, { targets: ["-oProxyCommand=sh"] },
    { targets: ["bob@bob-mini; rm -rf ~"] }, { targets: ["a b"] }, { targets: ["host:22"] }, { targets: ["%h"] },
    { targets: ["bob@"] }, { targets: ["$(id)"] }, { targets: ["a", "-J"] }, { targets: ["a'b"] },
    { host: "0.0.0.0" }, { host: "example.com" }, { host: "[::1]" }, { port: 0 }, { port: 65536 }, { port: "80" }, { port: 1.5 },
  ];
  for (const override of bad) {
    const err = await failure(startTunnel({ targets: ["bob@bob-mini"], host: "127.0.0.1", port: 8080, ssh, ...override }));
    expect(err).toBeInstanceOf(TypeError);
  }
  expect(calls()).toEqual([]);
});

test("direct tunnel: ready without touching the service, bytes preserved, activity reported, everything closed", async () => {
  const service = await echo();
  let activity = 0;
  const tunnel = await startTunnel({ targets: ["bob@bob-mini"], host: "127.0.0.1", port: service.port, ssh, onActivity: () => activity++ });
  owned.push(tunnel.close);
  expect(service.received).toEqual([0]); // the readiness probe connected and sent nothing
  expect(tunnel.host).toBe("127.0.0.1");
  expect(tunnel.port).not.toBe(service.port);
  expect((await roundTrip(tunnel.port, PAYLOAD)).equals(PAYLOAD)).toBe(true);
  expect(service.received).toEqual([0, PAYLOAD.length]);
  expect(activity).toBeGreaterThan(0);
  const runs = calls();
  expect(runs.map(({ argv }) => level(argv))).toEqual([["LogLevel=DEBUG2"], ["LogLevel=ERROR"]]);
  for (const { argv } of runs) {
    expect(strict(argv)).toBe(true);
    expect(argv.slice(-4)).toEqual(["-W", `127.0.0.1:${service.port}`, "--", "bob@bob-mini"]);
  }
  await tunnel.close();
  await tunnel.close();
  expect(await refused(tunnel.port)).toBe(true);
  for (const { pid } of runs) expect(alive(pid)).toBe(false);
});

for (const [host, spelled] of [["127.0.0.1", "127.0.0.1"], ["::1", "[::1]"], ["localhost", "localhost"]]) {
  test(`nested bob@bob-mini -> omo-runner-01 to ${host}: strict on both hops, only the inner ssh forwards`, async () => {
    const service = await echo();
    const tunnel = await startTunnel({ targets: ["bob@bob-mini", "omo-runner-01"], host, port: service.port, ssh });
    owned.push(tunnel.close);
    expect((await roundTrip(tunnel.port, PAYLOAD)).equals(PAYLOAD)).toBe(true);
    expect(service.received).toEqual([0, PAYLOAD.length]);
    const runs = calls();
    expect(runs.length).toBe(2);
    runs.forEach(({ argv }, i) => {
      expect(argv[0]).toBe("-o");
      expect(strict(argv)).toBe(true);
      expect(level(argv)).toEqual(["LogLevel=ERROR"]);
      expect(argv).not.toContain("-W");
      expect(argv.slice(-3, -1)).toEqual(["--", "bob@bob-mini"]);
      const inner = [...argv.at(-1).matchAll(/'([^']*)'/g)].map((m) => m[1]);
      expect(argv.at(-1)).toBe(inner.map((w) => `'${w}'`).join(" "));
      expect(inner[0]).toBe("ssh");
      expect(strict(inner)).toBe(true);
      expect(level(inner)).toEqual([i === 0 ? "LogLevel=DEBUG2" : "LogLevel=ERROR"]);
      expect(inner.slice(-4)).toEqual(["-W", `${spelled}:${service.port}`, "--", "omo-runner-01"]);
    });
  });
}

test("unreachable service or untrusted host rejects with ssh's reason, no debug noise, nothing left running", async () => {
  const server = createServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  const err = await failure(startTunnel({ targets: ["bob@bob-mini"], host: "::1", port, ssh }));
  expect(err.message).toContain("Connection refused");
  expect(err.message).not.toContain("debug");
  expect(calls()[0].argv.slice(-4)).toEqual(["-W", `[::1]:${port}`, "--", "bob@bob-mini"]);
  const hostKey = await failure(startTunnel({ targets: ["bob@bob-mini", "unknown-runner"], host: "localhost", port, ssh }));
  expect(hostKey.message).toContain("Host key verification failed");
  for (const { pid } of calls()) expect(alive(pid)).toBe(false);
});

test("startup is bounded when a hop never answers", async () => {
  const err = await failure(startTunnel({ targets: ["bob@bob-mini", "silent-runner"], host: "127.0.0.1", port: 8080, ssh, timeoutMs: 400 }));
  expect(err.message).toMatch(/timed out after 400 ms/);
  const runs = calls();
  expect(runs.length).toBe(1);
  expect(alive(runs[0].pid)).toBe(false);
});
