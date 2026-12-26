import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const python = process.platform === "win32" ? "python" : "python3";
const script = fileURLToPath(new URL("../scripts/appshot.py", import.meta.url));
const cases = process.argv.includes("--receipt")
  ? JSON.parse(readFileSync(new URL("../../../.qa/skill-improvements-20260927/appshot/cases.json", import.meta.url), "utf8")).cases
  : [
    { id: "enumeration_denied", argv: ["--list", "--json"] },
    { id: "enumeration_empty", argv: ["--list", "--json"] },
    { id: "enumeration_populated", argv: ["--list", "--json"] },
    { id: "unusual_app_name", argv: ["--app", 'Odd" & (display dialog "INJECTED") & "', "--out", "fixture.png"] },
    { id: "window_lookup_denied", argv: ["--app", "Test Window", "--out", "fixture.png"] },
    { id: "window_lookup_invalid", argv: ["--app", "Test Window", "--out", "fixture.png"] },
    { id: "named_capture_success", argv: ["--app", "Test Window", "--out", "fixture.png"] },
    { id: "screen_success", argv: ["--screen", "--out", "fixture.png"] },
    { id: "region_success", argv: ["--region", "--out", "fixture.png"] },
  ];
const baseline = fileURLToPath(new URL("../../../.qa/skill-improvements-20260927/baseline.json", import.meta.url));
const harness = String.raw`
import json, os, pathlib, runpy, shutil, subprocess, sys
case = os.environ["APPSHOT_CASE"]
calls = []
sameDir = []
real_exists = pathlib.Path.exists
pathlib.Path.exists = lambda self: self.as_posix() == "/usr/sbin/screencapture" or real_exists(self)
real_which = shutil.which
platform = os.environ.get("APPSHOT_PLATFORM", "darwin")
available = json.loads(os.environ.get("APPSHOT_TOOLS", "[]")) + (["powershell.exe"] if platform == "win32" else [])
shutil.which = lambda command, *rest, **options: "/usr/bin/osascript" if command == "osascript" else (command if command in available else None)
for name in ("DISPLAY", "WAYLAND_DISPLAY", "SWAYSOCK"):
    os.environ.pop(name, None)
os.environ.update(json.loads(os.environ.get("APPSHOT_SESSION", "{}")))
sys.platform = platform
data = []
desktop = [{"id": 11, "app": "notepad", "title": "Draft"}, {"id": 12, "app": "Code", "title": "notepad"}, {"id": 13, "app": "Code", "title": 'x"; Remove-Item C:/ #'}]
tree = {"nodes": [{"app_id": "foot", "name": "shell", "visible": True, "rect": {"x": 1, "y": 2, "width": 30, "height": 40}, "nodes": []}]}
def fake_run(argv, **kwargs):
    env = kwargs.get("env") or {}
    data.append({name: env[name] for name in ("APPSHOT_WINDOW", "APPSHOT_REGION") if env.get(name)})
    if argv[0] == "powershell.exe":
        calls.append(argv)
        if "ConvertTo-Json" in argv[-1]:
            return subprocess.CompletedProcess(argv, 0, json.dumps(desktop), "")
        pathlib.Path(env["APPSHOT_OUTPUT"]).write_bytes(b"fixture")
        return subprocess.CompletedProcess(argv, 0, "", "")
    if argv[0] == "wmctrl":
        calls.append(argv)
        return subprocess.CompletedProcess(argv, 0, "0x01  0 xterm.XTerm host my shell\n0x02 -1 panel.Panel host bar\n", "")
    if argv[0] == "swaymsg":
        calls.append(argv)
        return subprocess.CompletedProcess(argv, 0, json.dumps(tree), "")
    calls.append(["<OUT>" if x == os.environ["APPSHOT_OUT"] else ("<TMP>" if "appshot-capture-" in x else x) for x in argv])
    for x in argv:
        if "appshot-capture-" in x:
            sameDir.append(os.path.realpath(os.path.dirname(os.path.dirname(x))) == os.path.realpath(os.path.dirname(os.environ["APPSHOT_OUT"])))
    if argv[0] == "osascript":
        if "--list" in os.environ["APPSHOT_ARGS"]:
            if case == "enumeration_denied":
                return subprocess.CompletedProcess(argv, 1, "", "Not authorized to send Apple events. (-1743)")
            us = "\x1f"
            value = {
                "enumeration_populated": f"W{us}Test Window{us}1 window(s)",
                "enumeration_partial": f"W{us}Test Window{us}1 window(s)\x1eE{us}Locked App{us}Not authorized\n(-1743)",
                "enumeration_odd_name": f"W{us}!! Demo :: x{us}1 window(s)",
            }.get(case, "")
            return subprocess.CompletedProcess(argv, 0, value, "")
        if len([x for x in calls if x[0] == "osascript"]) == 1:
            if case == "activation_denied":
                return subprocess.CompletedProcess(argv, 1, "", "Not authorized to send Apple events to System Events. (-1743)")
            return subprocess.CompletedProcess(argv, 0, "", "")
        if case == "window_lookup_denied":
            return subprocess.CompletedProcess(argv, 1, "", "AXWindowNumber denied")
        value = "not-a-window" if case == "window_lookup_invalid" else "1234\n"
        return subprocess.CompletedProcess(argv, 0, value, "")
    if case in ("no_output", "stale_output"):
        return subprocess.CompletedProcess(argv, 0, "", "")
    pathlib.Path(argv[-1]).write_bytes(b"fixture")
    return subprocess.CompletedProcess(argv, 0, "", "")
subprocess.run = fake_run
sys.argv = ["appshot.py", *json.loads(os.environ["APPSHOT_ARGS"])]
try:
    if os.environ.get("APPSHOT_ARM") == "A":
        entries = json.loads(pathlib.Path(os.environ["APPSHOT_BASELINE"]).read_text())["entries"]
        body = next(x["body"] for x in entries if x["origin"] == "canonical" and x["skill"] == "appshot" and x["relative"] == "scripts/appshot.py")
        exec(compile(body, "frozen-appshot.py", "exec"), {"__name__": "__main__"})
    else:
        runpy.run_path(os.environ["APPSHOT_SCRIPT"], run_name="__main__")
except SystemExit as error:
    status = error.code
else:
    status = 0
print("__RECEIPT__" + json.dumps({"exit": status, "calls": calls, "sameDir": sameDir, "data": [item for item in data if item]}), file=sys.stderr)
`;

function runCase(entry, arm = "B") {
  const root = mkdtempSync(join(tmpdir(), "appshot-test-"));
  try {
    const out = join(root, "fixture.png");
    const args = entry.argv.map((arg) => arg === "fixture.png" ? out : arg === "DIR" ? root : arg);
    if (entry.id === "stale_output") writeFileSync(out, "old capture");
    if (entry.id === "stale_output" && entry.argv.includes("-")) writeFileSync(join(root, "-"), "old capture");
    const run = spawnSync(python, ["-B", "-c", harness], {
      cwd: root,
      encoding: "utf8",
      timeout: 5000,
      env: {
        ...process.env,
        APPSHOT_CASE: entry.id,
        APPSHOT_ARGS: JSON.stringify(args),
        APPSHOT_OUT: out,
        APPSHOT_ARM: arm,
        APPSHOT_BASELINE: baseline,
        APPSHOT_SCRIPT: script,
        APPSHOT_PLATFORM: entry.platform ?? "darwin",
        APPSHOT_TOOLS: JSON.stringify(entry.tools ?? []),
        APPSHOT_SESSION: JSON.stringify(entry.session ?? {}),
      },
    });
    assert.equal(run.error, undefined, String(run.error));
    const marker = run.stderr.lastIndexOf("__RECEIPT__");
    assert.notEqual(marker, -1, run.stderr);
    const receipt = JSON.parse(run.stderr.slice(marker + "__RECEIPT__".length));
    const published = existsSync(out) ? readFileSync(out, "utf8") : null;
    const dashLeftBehind = existsSync(join(root, "-")) && readFileSync(join(root, "-"), "utf8") !== "old capture";
    return {
      published,
      dashLeftBehind,
      exit: receipt.exit,
      stdout: run.stdout.replaceAll(out, "<OUT>"),
      stderr: run.stderr.slice(0, marker).trim(),
      calls: receipt.calls,
      sameDir: receipt.sameDir,
      data: receipt.data,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (process.argv.includes("--receipt")) {
  for (const entry of cases) {
    const arm = process.env.APPSHOT_ARM === "A" ? "A" : "B";
    console.log(JSON.stringify({ id: entry.id, arm, ...runCase(entry, arm) }));
  }
} else {
  test("denied enumeration reports an error instead of an empty list", () => {
    const result = runCase(cases[0]);
    assert.equal(result.exit, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Not authorized to send Apple events/);
  });

  test("genuine empty and populated enumeration retain their distinct results", () => {
    const empty = runCase(cases[1]);
    const populated = runCase(cases[2]);
    assert.equal(empty.exit, 1);
    assert.deepEqual(JSON.parse(empty.stdout), { windows: [] });
    assert.equal(empty.stderr, "");
    assert.equal(populated.exit, 0);
    assert.deepEqual(JSON.parse(populated.stdout), {
      windows: [{ app: "Test Window", info: "1 window(s)" }],
    });
  });

  test("unusual app names are argv data for both AppleScript calls", () => {
    const result = runCase(cases[3]);
    assert.equal(result.exit, 0, result.stderr);
    const name = cases[3].argv[1];
    const scripts = result.calls.filter(([cmd]) => cmd === "osascript");
    assert.equal(scripts.length, 2);
    for (const argv of scripts) {
      assert.equal(argv.at(-1), name);
      assert.equal(argv.slice(0, -1).join(" ").includes(name), false);
    }
    assert.match(scripts[0][2], /System Events.*frontmost of process/);
    assert.deepEqual(result.calls.at(-1), ["/usr/sbin/screencapture", "-l", "1234", "<TMP>"]);
  });

  test("failed and invalid named-window lookup never opens the picker", () => {
    for (const entry of cases.slice(4, 6)) {
      const result = runCase(entry);
      assert.equal(result.exit, 1, entry.id);
      assert.equal(result.calls.some(([cmd]) => cmd === "/usr/sbin/screencapture"), false, entry.id);
      assert.match(result.stderr, entry.id === "window_lookup_denied" ? /AXWindowNumber denied/ : /window ID/i);
    }
  });

  test("valid named capture and explicit screen or region keep native options", () => {
    const flags = [["-l", "1234"], ["-x"], ["-i"]];
    for (const [index, entry] of cases.slice(6).entries()) {
      const result = runCase(entry);
      assert.equal(result.exit, 0, `${entry.id}: ${result.stderr}`);
      // The native tool writes a private temp file; only a verified capture is published to --out.
      assert.deepEqual(result.calls.at(-1), ["/usr/sbin/screencapture", ...flags[index], "<TMP>"]);
      assert.match(result.stdout, /captured: <OUT> \(7 bytes\)/);
      assert.equal(result.published, "fixture");
    }
  });

  test("a capture that writes no new file is a failure, not a success", () => {
    for (const id of ["no_output", "stale_output"]) {
      // Given: screencapture exits 0 but writes nothing (with and without an older file at --out).
      const result = runCase({ id, argv: ["--screen", "--out", "fixture.png"] });
      // Then: no success receipt, and the old file is never reported as the new capture.
      assert.equal(result.exit, 1, id);
      assert.equal(result.stdout, "", id);
      assert.match(result.stderr, /no new capture/, id);
      // And an older file at --out is left exactly as it was.
      assert.equal(result.published, id === "stale_output" ? "old capture" : null, id);
    }
  });

  test("stdout mode streams a fresh private capture and leaves no ./- behind", () => {
    const result = runCase({ id: "region_success", argv: ["--region", "--out", "-"] });
    assert.equal(result.exit, 0, result.stderr);
    assert.equal(Buffer.from(result.stdout, "base64").toString(), "fixture");
    assert.deepEqual(result.calls.at(-1), ["/usr/sbin/screencapture", "-i", "<TMP>"]);
    assert.equal(result.dashLeftBehind, false);
  });

  test("a directory --out is refused before any capture", () => {
    const result = runCase({ id: "dir_out", argv: ["--screen", "--out", "DIR"] });
    assert.equal(result.exit, 2);
    assert.match(result.stderr, /directory/);
    assert.equal(result.calls.some(([cmd]) => cmd === "/usr/sbin/screencapture"), false);
  });

  test("the private capture sits beside --out, so publication is an atomic same-filesystem rename", () => {
    const result = runCase({ id: "screen_success", argv: ["--screen", "--out", "fixture.png"] });
    assert.equal(result.exit, 0, result.stderr);
    assert.deepEqual(result.sameDir, [true]);
  });

  test("--list combined with a capture mode or --out is a usage error", () => {
    for (const argv of [["--list", "--screen"], ["--list", "--out", "fixture.png"], ["--list", "--app", "X"]]) {
      const result = runCase({ id: "enumeration_populated", argv });
      assert.equal(result.exit, 2, argv.join(" "));
      assert.equal(result.calls.length, 0, argv.join(" "));
    }
  });

  test("explicit empty values still count as conflicting or missing arguments", () => {
    for (const argv of [["--list", "--app", ""], ["--list", "--out", ""], ["--app", "", "--out", "fixture.png"]]) {
      const result = runCase({ id: "enumeration_populated", argv });
      assert.equal(result.exit, 2, JSON.stringify(argv));
      assert.equal(result.calls.length, 0, JSON.stringify(argv));
    }
  });

  test("a missing capture mode is a usage error before any filesystem setup", () => {
    const result = runCase({ id: "screen_success", argv: ["--out", "missing-parent/shot.png"] });
    assert.equal(result.exit, 2);
    assert.match(result.stderr, /pass --screen, --app NAME, --region, or --list/);
  });

  test("conflicting capture modes are a usage error, not a silent choice", () => {
    const result = runCase({ id: "conflict", argv: ["--app", "NoSuchProcess", "--screen", "--out", "fixture.png"] });
    assert.equal(result.exit, 2);
    assert.equal(result.calls.length, 0);
  });

  test("an app name that looks like a protocol marker is still a window, not an error", () => {
    const result = runCase({ id: "enumeration_odd_name", argv: ["--list", "--json"] });
    assert.equal(result.exit, 0);
    assert.deepEqual(JSON.parse(result.stdout), { windows: [{ app: "!! Demo :: x", info: "1 window(s)" }] });
  });

  test("a symlinked --out stages beside the link itself, not beside its target", (t) => {
    const base = mkdtempSync(join(tmpdir(), "appshot-link-"));
    const other = mkdtempSync(join(tmpdir(), "appshot-target-"));
    try {
      writeFileSync(join(other, "target.png"), "old");
      const link = join(base, "link.png");
      try {
        symlinkSync(join(other, "target.png"), link);
      } catch (error) {
        if (error.code !== "EPERM") throw error;
        t.skip("this account may not create symlinks");
        return;
      }
      const probe = spawnSync(python, ["-B", "-c", String.raw`
import json, os, pathlib, runpy, shutil, subprocess, sys, tempfile
sys.platform = "darwin"
seen = []
real_td = tempfile.TemporaryDirectory
def spy(*args, **kwargs):
    seen.append(kwargs.get("dir"))
    return real_td(*args, **kwargs)
tempfile.TemporaryDirectory = spy
real_exists = pathlib.Path.exists
pathlib.Path.exists = lambda self: self.as_posix() == "/usr/sbin/screencapture" or real_exists(self)
real_which = shutil.which
shutil.which = lambda command, *rest, **options: "/usr/bin/osascript" if command == "osascript" else real_which(command, *rest, **options)
def fake_run(argv, **kwargs):
    pathlib.Path(argv[-1]).write_bytes(b"fresh")
    return subprocess.CompletedProcess(argv, 0, "", "")
subprocess.run = fake_run
sys.argv = ["appshot.py", "--screen", "--out", sys.argv[2]]
try:
    runpy.run_path(sys.argv[0] if False else os.environ["APPSHOT_SCRIPT"], run_name="__main__")
except SystemExit as error:
    code = error.code
print(json.dumps({"code": code, "dirs": seen}))
`, "unused", link], { encoding: "utf8", env: { ...process.env, APPSHOT_SCRIPT: script } });
      const result = JSON.parse(probe.stdout.trim().split("\n").at(-1));
      assert.equal(result.code, 0, probe.stderr);
      assert.equal(realpathSync(result.dirs[0]), realpathSync(base));
    } finally {
      rmSync(other, { recursive: true, force: true });
      rmSync(base, { recursive: true, force: true });
    }
  });

  test("the real enumeration script turns a per-process failure into an E record (native, no app)", { skip: process.platform !== "darwin" }, () => {
    // Capture the exact AppleScript the helper sends, then run its per-process try block with a forced failure.
    const probe = spawnSync(python, ["-B", "-c", String.raw`
import json, os, runpy, subprocess, sys
real = subprocess.run
captured = []
def capture(argv, **kwargs):
    captured.append(argv[2])
    return subprocess.CompletedProcess(argv, 0, "", "")
subprocess.run = capture
sys.argv = ["appshot.py", "--list", "--json"]
import pathlib
sys.platform = "darwin"
real_exists = pathlib.Path.exists
pathlib.Path.exists = lambda self: True if str(self) == "/usr/sbin/screencapture" else real_exists(self)
try:
    runpy.run_path(os.environ["APPSHOT_SCRIPT"], run_name="__main__")
except SystemExit:
    pass
script = captured[0]
block = script[script.index("  try"):script.index("  end try") + len("  end try")]
block = block.replace("set winCount to count of windows of p", 'error "boom"')
body = "\n".join(["set sep to (ASCII character 31)", "set winList to {}", 'set appName to "Probe App"', block, "return winList as string"])
result = real(["osascript", "-e", body], capture_output=True, text=True)
print(json.dumps({"code": result.returncode, "out": result.stdout.strip(), "err": result.stderr.strip()}))
`], { encoding: "utf8", env: { ...process.env, APPSHOT_SCRIPT: script } });
    const result = JSON.parse(probe.stdout.trim().split("\n").at(-1));
    assert.equal(result.code, 0, result.err);
    assert.equal(result.out, "E\u001fProbe App\u001fboom");
  });

  test("a per-process enumeration error is reported as skipped, not hidden", () => {
    const result = runCase({ id: "enumeration_partial", argv: ["--list", "--json"] });
    assert.equal(result.exit, 0);
    assert.deepEqual(JSON.parse(result.stdout), {
      windows: [{ app: "Test Window", info: "1 window(s)" }],
      // Records are framed by the ASCII record separator, so a multi-line error stays one record.
      skipped: [{ app: "Locked App", error: "Not authorized\n(-1743)" }],
    });
  });

  test("stdout mode (--out -) never emits a stale file as the capture", () => {
    // Given: an old file literally named "-" and a capture that writes nothing.
    const result = runCase({ id: "stale_output", argv: ["--region", "--out", "-"] });
    // Then: failure, and none of the old bytes reach stdout.
    assert.equal(result.exit, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /no new capture/);
  });

  test("an activation failure reports the activation error, not a missing app", () => {
    const result = runCase({ id: "activation_denied", argv: ["--app", "Test Window", "--out", "fixture.png"] });
    assert.equal(result.exit, 1);
    assert.match(result.stderr, /activation failed for Test Window: Not authorized/);
    assert.doesNotMatch(result.stderr, /app not found/);
    assert.equal(result.calls.some(([cmd]) => cmd === "/usr/sbin/screencapture"), false);
  });
}

const win = (id, argv) => ({ id, argv, platform: "win32" });
const x11 = (id, argv, tools) => ({ id, argv, platform: "linux", tools, session: { DISPLAY: ":0" } });
const shot = ["--out", "fixture.png"];

test("Windows windows are listed per application", () => {
  const result = runCase(win("win_list", ["--list", "--json"]));
  assert.equal(result.exit, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { windows: [{ app: "notepad", info: "1 window(s)" }, { app: "Code", info: "2 window(s)" }] });
});

test("a Windows window is picked by app name before title, and the name never enters script text", () => {
  const byApp = runCase(win("win_app", ["--app", "Notepad", ...shot]));
  assert.equal(byApp.exit, 0, byApp.stderr);
  assert.deepEqual(byApp.data, [{ APPSHOT_WINDOW: "11" }]);
  assert.equal(byApp.published, "fixture");
  const hostile = 'x"; Remove-Item C:/ #';
  const byTitle = runCase(win("win_title", ["--app", hostile, ...shot]));
  assert.equal(byTitle.exit, 0, byTitle.stderr);
  assert.deepEqual(byTitle.data, [{ APPSHOT_WINDOW: "13" }]);
  assert.equal(byTitle.calls.some((argv) => argv.some((part) => part.includes("Remove-Item"))), false);
});

test("an unknown window fails without capturing", () => {
  const missing = runCase(win("win_missing", ["--app", "Nothing", ...shot]));
  assert.equal(missing.exit, 1);
  assert.equal(missing.published, null);
  assert.equal(missing.calls.length, 1);
});

test("a Windows region travels to PowerShell as data, negative origins included", () => {
  const result = runCase(win("win_region", ["--region=-1920,5,640,480", ...shot]));
  assert.equal(result.exit, 0, result.stderr);
  assert.deepEqual(result.data, [{ APPSHOT_REGION: "-1920,5,640,480" }]);
  assert.equal(result.published, "fixture");
  assert.equal(result.calls.some((argv) => argv.some((part) => part.includes("-1920"))), false);
});

test("Linux regions use grim on Wayland and an ImageMagick crop on X11", () => {
  const wayland = runCase({ id: "grim_region", argv: ["--region", "1,2,30,40", ...shot], platform: "linux", tools: ["grim"], session: { WAYLAND_DISPLAY: "w" } });
  assert.equal(wayland.exit, 0, wayland.stderr);
  assert.deepEqual(wayland.calls, [["grim", "-g", "1,2 30x40", "<TMP>"]]);
  const x = runCase(x11("x11_region", ["--region", "1,2,30,40", ...shot], ["scrot", "import"]));
  assert.equal(x.exit, 0, x.stderr);
  assert.deepEqual(x.calls, [["import", "-window", "root", "-crop", "30x40+1+2", "<TMP>"]]);
  const bare = runCase(x11("x11_region_bare", ["--region", "1,2,30,40", ...shot], ["scrot"]));
  assert.equal(bare.exit, 2);
  assert.match(bare.stderr, /install ImageMagick/);
  assert.equal(bare.calls.length, 0);
});

test("a missing or unusable rectangle is a usage error off macOS", () => {
  for (const region of [["--region"], ["--region", "1,2,0,40"], ["--region", "1,2,30"], ["--region", "a,b,c,d"]]) {
    const result = runCase(win("win_bad_region", [...region, ...shot]));
    assert.equal(result.exit, 2, region.join(" "));
    assert.equal(result.calls.length, 0, region.join(" "));
  }
});

test("the Windows screen capture publishes what PowerShell wrote", () => {
  const result = runCase(win("win_screen", ["--screen", ...shot]));
  assert.equal(result.exit, 0, result.stderr);
  assert.equal(result.published, "fixture");
});

test("Linux without a tool names what to install", () => {
  for (const argv of [["--screen", ...shot], ["--list"], ["--app", "xterm", ...shot]]) {
    const result = runCase(x11("linux_bare", argv, []));
    assert.equal(result.exit, 2, result.stderr);
    assert.match(result.stderr, /install/);
    assert.match(result.stderr, /grim/);
    assert.equal(result.calls.length, 0);
  }
});

test("Linux X11 captures the screen and a named window through ImageMagick", () => {
  const screen = runCase(x11("x11_screen", ["--screen", ...shot], ["import"]));
  assert.equal(screen.exit, 0, screen.stderr);
  assert.deepEqual(screen.calls, [["import", "-window", "root", "<TMP>"]]);
  const named = runCase(x11("x11_window", ["--app", "XTerm", ...shot], ["wmctrl", "import"]));
  assert.equal(named.exit, 0, named.stderr);
  assert.deepEqual(named.calls.at(-1), ["import", "-window", "0x01", "<TMP>"]);
  assert.equal(named.published, "fixture");
});

test("sway captures a named window by its geometry", () => {
  const result = runCase({ id: "sway", argv: ["--app", "foot", ...shot], platform: "linux", tools: ["swaymsg", "grim"], session: { SWAYSOCK: "s", WAYLAND_DISPLAY: "w" } });
  assert.equal(result.exit, 0, result.stderr);
  assert.deepEqual(result.calls.at(-1), ["grim", "-g", "1,2 30x40", "<TMP>"]);
});

if (process.platform === "win32") {
  const run = (...args) => spawnSync(python, [script, ...args], { encoding: "utf8", timeout: 60_000 });
  const capture = (t, args) => {
    const root = mkdtempSync(join(tmpdir(), "appshot-live-"));
    try {
      const out = join(root, "shot.png");
      const result = run(...args, "--out", out);
      if (/desktop is locked or its remote session is disconnected/.test(result.stderr)) {
        t.skip("no readable desktop on this machine right now");
        return;
      }
      assert.equal(result.status, 0, result.stderr);
      const png = readFileSync(out);
      assert.equal(png.subarray(1, 4).toString(), "PNG");
      assert.ok(png.readUInt32BE(16) >= 300 && png.readUInt32BE(20) >= 200);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  const signedIn = Number(spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Diagnostics.Process]::GetCurrentProcess().SessionId"], { encoding: "utf8" }).stdout) !== 0;

  test("Windows lists and captures its own window for real", { skip: !signedIn && "an SSH or service session has no desktop" }, async (t) => {
    const title = `claude-mods-appshot-test-${process.pid}`;
    const form = `Add-Type -AssemblyName System.Windows.Forms;$f=New-Object Windows.Forms.Form;$f.Text='${title}';$f.Width=400;$f.Height=300;$f.Add_Shown({[Console]::Out.WriteLine('ready')});[Windows.Forms.Application]::Run($f)`;
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", form], { stdio: ["ignore", "pipe", "inherit"] });
    try {
      await once(child.stdout, "data");
      const listed = run("--list", "--json");
      assert.equal(listed.status, 0, listed.stderr);
      assert.ok(JSON.parse(listed.stdout).windows.some((window) => window.app === "powershell"));
      capture(t, ["--app", title]);
    } finally {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  });

  test("Windows captures the primary screen for real", (t) => capture(t, ["--screen"]));

  test("Windows captures a rectangle for real", (t) => capture(t, ["--region", "10,20,320,240"]));
}
