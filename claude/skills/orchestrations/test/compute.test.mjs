import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test as nodeTest } from "node:test";
import { fileURLToPath } from "node:url";

// slop-ok: the ssh stand-in is a shell script; on Windows these would reach the real ssh and hosts
const test = process.platform === "win32" ? nodeTest.skip : nodeTest;

const script = fileURLToPath(new URL("../scripts/compute.mjs", import.meta.url));
const ENTRY = { name: "cms-desktop", host: "cms-desktop", user: "runner", computeVia: "bob-mini" };
const IDLE = { load: "0.50", availKb: 8192000 };

const FAKES = {
  ssh: `for last; do :; done
case " $* " in *" BatchMode=yes "*" StrictHostKeyChecking=yes "*) ;; *) echo "ssh is not strict" >&2; exit 98;; esac
echo hop >>"$FAKE/hops"
[ ! -e "$FAKE/down" ] || exit 255
sh -c "$last"
code=$?
[ ! -e "$FAKE/drop" ] || exit 255
exit $code`,
  "wsl.exe": `if [ "$1" = --list ]; then
  [ ! -e "$FAKE/stopped" ] || exit 1
  [ ! -e "$FAKE/other" ] || { printf 'D\\0e\\0b\\0i\\0a\\0n\\0\\r\\0\\n\\0'; exit; }
  printf 'd\\0o\\0c\\0k\\0e\\0r\\0-\\0d\\0e\\0s\\0k\\0t\\0o\\0p\\0\\r\\0\\n\\0U\\0b\\0u\\0n\\0t\\0u\\0\\r\\0\\n\\0'
  exit
fi
[ "$1 $2 $3 $4 $5 $6 $7" = "-d Ubuntu -u runner --cd $HOME --" ] || { echo "unexpected wsl.exe $*" >&2; exit 97; }
echo session >>"$FAKE/sessions"
shift 7
exec "$@"`,
  cat: `[ "$1" = /proc/loadavg ] || exec /bin/cat "$@"
/bin/cat "$FAKE/proc"`,
  nproc: "echo 14",
  hostname: "echo DESKTOP",
  flock: `exec perl -e 'open(my $f, "<&=", $ARGV[0]) or exit 1; exit(flock($f, 6) ? 0 : 1)' "$2"`,
  setsid: `exec perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or exit 127' "$@"`,
  timeout: `shift 3
exec "$@"`,
  sha256sum: `shift 2
exec shasum -a 256 -c --status`,
};

function desktop(t, { runners = [ENTRY], load = IDLE.load, availKb = IDLE.availKb } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "compute-test-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ["bin", "home", "tmp", "cwd"]) mkdirSync(join(root, dir));
  for (const [name, body] of Object.entries(FAKES)) {
    writeFileSync(join(root, "bin", name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(root, "bin", name), 0o755);
  }
  writeFileSync(join(root, "proc"), `${load} 0 0 1/1 1\nMemTotal: 24576000 kB\nMemAvailable: ${availKb} kB\n`);
  writeFileSync(join(root, "config.json"), JSON.stringify({ runners }));
  const options = {
    cwd: join(root, "cwd"),
    env: { PATH: `${join(root, "bin")}:${process.env.PATH}`, HOME: join(root, "home"), TMPDIR: join(root, "tmp"), FAKE: root, MODS_RUNNER_CONFIG: join(root, "config.json"), LOCAL_ONLY: "leak" },
  };
  const count = (name) => (existsSync(join(root, name)) ? readFileSync(join(root, name), "utf8").trim().split("\n").length : 0);
  return {
    root,
    hops: () => count("hops"),
    sessions: () => count("sessions"),
    leftovers: () => readdirSync(join(root, "tmp")).filter((n) => n.startsWith("mods-compute.")),
    flag: (name) => writeFileSync(join(root, name), ""),
    file: (path, data) => {
      mkdirSync(dirname(join(root, "cwd", path)), { recursive: true });
      writeFileSync(join(root, "cwd", path), data);
    },
    start: (...args) => spawn(process.execPath, [script, ...args], { ...options, stdio: ["ignore", "pipe", "pipe"] }),
    compute: (...args) => new Promise((resolve, reject) => {
      execFile(process.execPath, [script, ...args], { ...options, timeout: 20000 }, (error, out, err) => {
        if (error && typeof error.code !== "number") reject(error);
        else resolve({ code: error?.code ?? 0, out, err });
      });
    }),
  };
}

test("probe prints the desktop's capacity as JSON", async (t) => {
  const r = await desktop(t).compute("probe");
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out), { hostname: "DESKTOP", cores: 14, load1: 0.5, availMb: 8000, totalMb: 24000 });
});

test("an unavailable desktop exits 75 without running the command", { concurrency: 4 }, async (t) => {
  const cases = {
    "no compute runner": { setup: { runners: [{ name: "mods-runner-01", host: "mods-runner-01" }] }, sessions: 0 },
    "self": { setup: { runners: [{ ...ENTRY, host: "localhost" }] }, sessions: 0 },
    "root user": { setup: { runners: [{ ...ENTRY, user: "root" }] }, sessions: 0 },
    "missing host": { setup: { runners: [{ ...ENTRY, host: undefined }] }, sessions: 0 },
    "shell syntax in the host": { setup: { runners: [{ ...ENTRY, host: "x;touch pwned" }] }, sessions: 0 },
    "ssh down": { flag: "down", sessions: 0 },
    "WSL stopped": { flag: "stopped", sessions: 0 },
    "only another distro running": { flag: "other", sessions: 0 },
    "CPU busy": { setup: { load: "11.30" }, sessions: 1 },
    "memory low": { setup: { availKb: 1024000 }, sessions: 1 },
    "capacity unreadable": { setup: { load: "n/a" }, sessions: 1 },
  };
  await Promise.all(Object.entries(cases).map(([name, { setup, flag, sessions }]) =>
    t.test(name, async (t) => {
      const d = desktop(t, setup);
      if (flag) d.flag(flag);
      const r = await d.compute("run", "--", "touch", join(d.root, "ran"));
      assert.equal(r.code, 75, r.err);
      assert.equal(r.out, "");
      assert.equal(existsSync(join(d.root, "ran")), false);
      assert.equal(d.sessions(), sessions);
      assert.equal((await d.compute("probe")).code, 75);
    })));
});

test("run keeps argv exact, sends only named files and cleans up", async (t) => {
  const d = desktop(t);
  const bytes = Buffer.from(Array.from({ length: 70000 }, (_, i) => i % 256));
  d.file("in/it's data.bin", bytes);
  d.file("in/other.txt", "stays here");
  const words = ["a b", "it's", "$HOME", "", "*", "two\nlines"];
  const report = `const fs = require("fs");
    process.stdout.write(JSON.stringify({ args: process.argv.slice(1), files: fs.readdirSync("in"), data: fs.readFileSync("in/it's data.bin", "base64"), home: process.env.HOME, leak: process.env.LOCAL_ONLY }));
    process.stderr.write("warned");`;
  const r = await d.compute("run", "--input", "in/it's data.bin", "--", process.execPath, "-e", report, "--", ...words);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.err, "warned");
  const seen = JSON.parse(r.out);
  assert.deepEqual(seen.args, words);
  assert.deepEqual(seen.files, ["it's data.bin"]);
  assert.ok(Buffer.from(seen.data, "base64").equals(bytes));
  assert.match(seen.home, /mods-compute\.[^/]+\/home$/);
  assert.equal(seen.leak, undefined);
  assert.deepEqual(d.leftovers(), []);
});

test("a command that ran never reports 75 and its own failure comes back", async (t) => {
  const d = desktop(t);
  assert.equal((await d.compute("run", "--", "sh", "-c", "exit 37")).code, 37);
  const r = await d.compute("run", "--", "sh", "-c", "exit 75");
  assert.equal(r.code, 1);
  assert.match(r.err, /exited 75/);
  assert.deepEqual(d.leftovers(), []);
});

test("a connection lost after dispatch fails once without a replay", async (t) => {
  const d = desktop(t);
  const r = await d.compute("run", "--", "sh", "-c", 'echo ran >>"$0"; touch "$1"', join(d.root, "ran"), join(d.root, "drop"));
  assert.equal(r.code, 255);
  assert.equal(readFileSync(join(d.root, "ran"), "utf8"), "ran\n");
  assert.equal(d.sessions(), 1);
});

test("the slot is exclusive while a command runs and a cancelled run is cleaned up", async (t) => {
  const d = desktop(t);
  const child = d.start("run", "--", "sh", "-c", "echo started; exec sleep 60");
  t.after(() => child.kill("SIGKILL"));
  const signal = AbortSignal.timeout(15000);
  const once = (emitter, event) => new Promise((resolve, reject) => {
    emitter.once(event, resolve);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  assert.equal(String(await once(child.stdout, "data")), "started\n");
  const busy = await d.compute("run", "--", "touch", join(d.root, "ran"));
  assert.equal(busy.code, 75, busy.err);
  assert.match(busy.err, /slot is busy/);
  assert.equal(existsSync(join(d.root, "ran")), false);
  const ended = once(child, "close");
  child.kill("SIGTERM");
  await ended;
  assert.equal(child.exitCode, 143);
  assert.deepEqual(d.leftovers(), []);
  assert.equal((await d.compute("probe")).code, 0);
});

test("unsafe inputs are refused before any connection", async (t) => {
  const d = desktop(t);
  d.file("ok.txt", "ok");
  d.file("dir/.env.local", "A=1");
  d.file("config/auth.json", "{}");
  d.file("key.txt", ["-----BEGIN", "PRIVATE KEY-----"].join(" "));
  writeFileSync(join(d.root, "outside.txt"), "outside");
  symlinkSync(join(d.root, "outside.txt"), join(d.root, "cwd", "link.txt"));
  symlinkSync(d.root, join(d.root, "cwd", "linkdir"));
  await Promise.all(["../outside.txt", "dir/../ok.txt", join(d.root, "outside.txt"), "dir", "missing", "link.txt", "linkdir/outside.txt", "dir/.env.local", "config/auth.json", "key.txt"].map(async (path) => {
    assert.equal((await d.compute("run", "--input", path, "--", "true")).code, 2, path);
  }));
  await Promise.all([["run"], ["run", "--"], ["run", "true"], ["run", "--input", "--", "true"], ["run", "ok.txt", "--", "true"], ["probe", "x"], []].map(async (args) => {
    assert.equal((await d.compute(...args)).code, 2, args.join(" "));
  }));
  assert.equal(d.hops(), 0);
  d.file("src/auth/token.ts", "export {};");
  assert.equal((await d.compute("run", "--input", "src/auth/token.ts", "--", "test", "-f", "src/auth/token.ts")).code, 0);
});

test("direct SSH starts empty without a jump or WSL", async (t) => {
  const d = desktop(t, { runners: [{ name: "linux", host: "linux", user: "worker", computeOnly: true }] });
  const r = await d.compute("run", "--", "ls", "-A");
  assert.deepEqual(r, { code: 0, out: "", err: "" });
  assert.equal(d.hops(), 1);
  assert.equal(d.sessions(), 0);
  assert.deepEqual(d.leftovers(), []);
});
