// Explicit integration check: bun scripts/herdr-link-qa.mjs bob-mini omo-runner-01
// The SSH fixture owns a private directory and loopback socket until stdin closes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { createConnection } from "node:net";
import { serve, transport } from "../herdr-app/mods/omo-files/open-link.mjs";

const fixture = String.raw`
import http.server, json, os, pathlib, secrets, select, sys, tempfile, threading
token = secrets.token_hex(12)
class Fixture(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write((token + self.path).encode())
with tempfile.TemporaryDirectory(prefix="omo-link-") as root, http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
    p = pathlib.Path(root)/"한 file's.ts"
    p.write_text(token)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(json.dumps(dict(path=str(p), port=server.server_port, token=token)), flush=True)
    select.select([sys.stdin], [], [], 60)
    server.shutdown()
assert not os.path.exists(root)
print("clean", flush=True)
`;
const quote = text => `'${text.replaceAll("'", "'\\''")}'`;
const ssh = ["-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes", "-oControlPath=none", "-oClearAllForwardings=yes", "-oForwardAgent=no", "-oConnectTimeout=5"];

async function verifyExpiry(lease) {
  let timeout;
  try {
    await Promise.race([lease.closed, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error("lease failed to expire")), 6000);
    })]);
  } finally {
    clearTimeout(timeout);
    await lease.close();
  }
}

async function exercise(origin) {
  const { targets } = await transport(origin);
  assert.ok(targets);
  const python = `python3 -u -c ${quote(fixture)}`;
  const cmd = targets.length === 1 ? python : ["ssh", ...ssh, targets[1], python].map(quote).join(" ");
  const child = spawn("ssh", [...ssh, targets[0], cmd], { stdio: ["pipe", "pipe", "inherit"] });
  const exited = once(child, "exit");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const deadline = setTimeout(() => child.kill(), 70000);
  try {
    const { port, token, path } = JSON.parse((await lines.next()).value);
    let snapshot, address;
    const file = await serve({ ...origin, path, line: 2, column: 1 }, async (_, args) => {
      if (args.includes("--remote")) {
        assert.equal(targets.length, 1);
        assert.ok(args.includes(`ssh-remote+${targets[0]}`));
        assert.equal(args.at(-1), `${path}:2:1`);
      } else {
        snapshot = args.at(-1).replace(/:2:1$/, "");
        assert.notEqual(snapshot, path);
        assert.equal(readFileSync(snapshot, "utf8"), token);
      }
    }, 1);
    await verifyExpiry(file);
    if (snapshot) assert.equal(existsSync(snapshot), false);
    console.log(targets.join(" → "), snapshot ? "snapshot verified and removed" : "remote editor destination verified");
    const link = await serve({ ...origin, url: `http://127.0.0.1:${port}/a%20b?x=2#hash` }, async (_, [url]) => {
      address = new URL(url);
      assert.equal(address.hostname, "127.0.0.1");
      assert.equal(address.hash, "#hash");
      const response = await fetch(url, { signal: AbortSignal.timeout(12000), redirect: "error" });
      assert.equal(response.status, 200);
      assert.equal(await response.text(), `${token}/a%20b?x=2`);
    }, 1);
    await verifyExpiry(link);
    const socket = createConnection(Number(address.port), "127.0.0.1");
    try { await assert.rejects(once(socket, "connect"), { code: "ECONNREFUSED" }); }
    finally { socket.destroy(); }
    console.log(targets.join(" → "), "HTTP 200, origin token matched, port closed");
  } finally {
    child.stdin.end();
    try {
      assert.equal((await lines.next()).value, "clean");
      assert.equal((await exited)[0], 0);
      console.log("remote fixture removed");
    } finally {
      clearTimeout(deadline);
      if (child.exitCode === null) child.kill();
    }
  }
}

const [machine, runner] = process.argv.slice(2);
assert.ok(machine && runner, "provide a connected Herdr machine and one of its SSH runner aliases");
await exercise({ machine });
await exercise({ machine, runner });
