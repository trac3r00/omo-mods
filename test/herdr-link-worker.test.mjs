import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { prepare, transport } from "../herdr-app/mods/omo-files/open-link.mjs";

const script = fileURLToPath(new URL("../herdr-app/mods/omo-files/open-link.mjs", import.meta.url));
test("unknown, duplicate and disconnected machine entries never run remote commands", async () => {
  const live = { name: "mini", target: "dev@mini", state: "connected" };
  for (const machines of [[], [live, live], [{ ...live, state: "disconnected" }]]) {
    const calls = [];
    await expect(transport({ machine: "mini" }, async (_, args) => {
      calls.push(args);
      return JSON.stringify({ machines });
    })).rejects.toThrow();
    expect(calls).toEqual([["machine", "ls", "--json"]]);
  }
});

test("hc via does not invent an SSH target; shell metacharacters cannot become destinations", async () => {
  const calls = [];
  const via = await transport({ machine: "main" }, async (_, args) => {
    calls.push(args);
    return JSON.stringify({ machines: [{ name: "main", via: true, target: "other", state: "connected" }] });
  });
  expect(via.targets).toBeNull();
  await via.runRemote(["cat", "/a b"]);
  expect(calls[1].slice(-3)).toEqual(["--", "cat", "/a b"]);
  for (const runner of ["--help", "a;whoami", "a/b", "user@host\ncmd"]) {
    await expect(transport({ runner })).rejects.toThrow();
  }
});

test("web routing neither opens credentials nor mistakes lookalikes for loopback", async () => {
  for (const url of ["file:///bad", "http://u:p@localhost:8080/", "http://127.0.0.2/", "http://[::ffff:127.0.0.1]/"]) {
    await expect(prepare({ url })).rejects.toThrow();
  }
  const url = "https://localhost.example.com/a?x=2#b";
  const { args } = await prepare({ url });
  const powershell = Buffer.from(args.at(-1), "base64").toString("utf16le");
  if (process.platform === "win32") expect(Buffer.from(/FromBase64String\('([^']+)/.exec(powershell)?.[1] ?? "", "base64").toString()).toBe(url);
  else expect(args).toEqual([url]);
});

test("the real detached worker reports an invalid route to the caller and exits", async () => {
  const proc = Bun.spawn([process.execPath, script,
    JSON.stringify({ machine: "bad/name", url: "http://localhost:4567" })], { stdout: "pipe", stderr: "pipe", timeout: 4000 });
  const [code, out, err] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  expect(code).toBe(1);
  expect(out).toBe("");
  expect(err.trim()).not.toBe("");
  expect(err).not.toContain("4567");
});

test.skipIf(process.platform === "win32")("the detached copy survives dispatch and is removed on worker shutdown", async () => {
  const root = mkdtempSync(join(tmpdir(), "omo-lease-"));
  const receipt = join(root, "opened");
  let pid, watcher, deadline;
  try {
    // Only these two executables are visible. No connection or real GUI launch.
    writeFileSync(join(root, "ssh"), `#!/bin/sh\nprintf '%s' '{"data":"Y29weQ=="}'\n`, { mode: 0o700 });
    writeFileSync(join(root, "code"), `#!/bin/sh\nprintf '%s\\n%s' "$PPID" "$1" > "$HOME/opened"\n`, { mode: 0o700 });
    const child = Bun.spawn([process.execPath, script, JSON.stringify({ runner: "box", path: "/x.ts" })], {
      env: { HOME: root, TMPDIR: root, PATH: root }, stdout: "pipe", stderr: "pipe", timeout: 5000,
    });
    const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    const [worker, copy] = readFileSync(receipt, "utf8").split("\n");
    pid = Number(worker);
    expect(pid).toBeGreaterThan(1);
    expect(code, err).toBe(0);
    expect(JSON.parse(out).notice).toBeTruthy();
    expect(readFileSync(copy, "utf8")).toBe("copy");
    const removed = new Promise((resolve, reject) => {
      watcher = watch(root, () => { if (!existsSync(copy)) resolve(); });
      deadline = setTimeout(() => reject(new Error("worker did not remove snapshot")), 3000);
    });
    process.kill(pid, "SIGTERM");
    pid = undefined;
    await removed;
    expect(existsSync(copy)).toBe(false);
  } finally {
    if (pid > 1) process.kill(pid, "SIGTERM");
    watcher?.close();
    clearTimeout(deadline);
    rmSync(root, { recursive: true, force: true });
  }
}, 10000);
