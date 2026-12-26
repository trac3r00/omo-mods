import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const skillDir = fileURLToPath(new URL("..", import.meta.url));
const python = process.platform === "win32" ? "python" : "python3";
const b64 = (value) => Buffer.from(value, "utf8").toString("base64");

const probe = String.raw`
import base64, contextlib, io, json, os, pathlib, subprocess, sys
sys.dont_write_bytecode = True
sys.path.insert(0, os.environ["SKILL_DIR"])
import scripts._windows as windows
import scripts.moffice as cli
case = json.loads(os.environ["CASE"])
sys.platform = case.get("platform", "win32")
windows.STAGE_ROOT = pathlib.Path(os.environ["STAGE_ROOT"])
windows._is_open = lambda file: file.name in case.get("open", [])
windows.apps = lambda: {name: {"installed": name != case.get("absent"), "version": "16"} for name in ("Word", "Excel", "PowerPoint")}
calls = []
def fake_run(argv, **kwargs):
    request = json.loads(base64.b64decode(kwargs["input"]))
    calls.append({"argv": argv, "script": base64.b64decode(argv[-1]).decode("utf-16-le"), "request": request, "timeout": kwargs["timeout"]})
    if request["action"] == "stop":
        return subprocess.CompletedProcess(argv, 0, "OK\r\n", "")
    if "hang" in case:
        raise subprocess.TimeoutExpired(argv, kwargs["timeout"], output=case["hang"])
    if request["action"] in ("create", "new", "write", "append", "replace", "add-slide"):
        pathlib.Path(request["file"]).write_bytes(b"office result")
    if request["action"] == "export-pdf":
        pathlib.Path(request["out"]).write_bytes(b"%PDF fake")
    return subprocess.CompletedProcess(argv, 0, "\r\n".join(["PID 41", *case.get("reply", ["OK"])]) + "\r\n", "")
windows.subprocess.run = fake_run
if case.get("lockTarget"):
    def locked(source, target):
        raise PermissionError(13, "The process cannot access the file", str(target))
    os.replace = locked
out, err = io.StringIO(), io.StringIO()
with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
    code = cli.main(case["argv"])
print("__RECEIPT__" + json.dumps({"code": code, "stdout": out.getvalue(), "stderr": err.getvalue(), "calls": calls}))
`;

function runCli(options) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "moffice-win-")));
  const docs = join(root, "내 문서");
  const stage = join(root, "stage");
  mkdirSync(docs);
  try {
    for (const name of options.existing ?? []) writeFileSync(join(docs, name), "original");
    const argv = options.argv.map((arg) => arg.replaceAll("<DOCS>", docs));
    const run = spawnSync(python, ["-B", "-c", probe], {
      encoding: "utf8",
      timeout: 20_000,
      env: { ...process.env, PYTHONUTF8: "1", SKILL_DIR: skillDir, STAGE_ROOT: stage, CASE: JSON.stringify({ ...options, argv: [...argv, "--json"] }) },
    });
    const marker = run.stdout.lastIndexOf("__RECEIPT__");
    assert.notEqual(marker, -1, run.stderr);
    const receipt = JSON.parse(run.stdout.slice(marker + "__RECEIPT__".length));
    const files = Object.fromEntries(readdirSync(docs).map((name) => [name, readFileSync(join(docs, name), "utf8")]));
    return { ...receipt, output: receipt.stdout.trim() ? JSON.parse(receipt.stdout) : null, files, docs, stage, stageLeft: existsSync(stage) ? readdirSync(stage) : [] };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("user text and paths reach PowerShell only as data on stdin", () => {
  const hostile = `"; Stop-Process -Id 1 #' $(calc) 한글\n둘째 줄`;
  const result = runCli({ argv: ["word", "create", "<DOCS>/새 문서.docx", "--text", hostile, "--title", hostile] });
  assert.equal(result.code, 0, JSON.stringify(result));
  const [call] = result.calls;
  assert.match(call.argv[0], /powershell\.exe$/);
  assert.deepEqual(call.argv.slice(1, -1), ["-NoProfile", "-NonInteractive", "-OutputFormat", "Text", "-EncodedCommand"]);
  assert.equal(call.request.text, hostile);
  assert.equal(call.request.title, hostile);
  assert.ok(call.request.file.startsWith(result.stage), call.request.file);
  assert.ok(!call.script.includes("calc") && !call.script.includes("새 문서"));
  assert.ok(call.argv.join(" ").length < 32_767, `${call.argv.join(" ").length} characters exceed the Windows command line`);
  assert.equal(call.timeout, 30);
  assert.deepEqual(result.files, { "새 문서.docx": "office result" });
  assert.equal(result.output.file, join(result.docs, "새 문서.docx"));
  assert.deepEqual(result.stageLeft, []);
});

const commands = [
  {
    argv: ["excel", "sheets", "<DOCS>/b.xlsx"], reply: ["OK", b64("Sheet1"), b64("시트")],
    request: { app: "Excel", action: "sheets" }, output: { sheets: ["Sheet1", "시트"], count: 2 },
  },
  {
    argv: ["excel", "read", "<DOCS>/b.xlsx", "--sheet", "시트", "--range", "a1:d1"], reply: ["OK", b64("시트"), `N1\tBtrue\tZ\tS${b64("x\ty")}`],
    request: { app: "Excel", action: "read", sheet: "시트", range: "A1:D1" }, output: { values: [[1, true, null, "x\ty"]], sheet: "시트" },
  },
  {
    argv: ["excel", "write", "<DOCS>/b.xlsx", "--sheet", "시트", "--range", "AB3", "--values", '[["a",1],[true,null]]'],
    request: { app: "Excel", action: "write", create: false, sheet: "시트", row: 3, column: 28, values: [["a", 1], [true, null]] },
    output: { status: "written", file: "<DOCS>/b.xlsx", sheet: "시트", range: "AB3" },
  },
  {
    argv: ["excel", "write", "<DOCS>/new.xlsx", "--sheet", "S", "--range", "A1", "--values", "[[1]]"],
    request: { app: "Excel", action: "write", create: true, sheet: "S", row: 1, column: 1, values: [[1]] },
    output: { status: "written", file: "<DOCS>/new.xlsx", sheet: "S", range: "A1" },
  },
  { argv: ["excel", "new", "<DOCS>/new.xlsx"], request: { app: "Excel", action: "new" }, output: { status: "created", file: "<DOCS>/new.xlsx" } },
  { argv: ["excel", "export-pdf", "<DOCS>/b.xlsx", "<DOCS>/o.pdf"], request: { app: "Excel", action: "export-pdf" }, output: { status: "exported", file: "<DOCS>/o.pdf" } },
  {
    argv: ["word", "read", "<DOCS>/d.docx"], reply: ["OK", `${b64("가\rb\r")}\t2`],
    request: { app: "Word", action: "read" }, output: { text: "가\nb", paragraph_count: 2 },
  },
  { argv: ["word", "append", "<DOCS>/d.docx", "--text", "더"], request: { app: "Word", action: "append", text: "더" }, output: { status: "appended", file: "<DOCS>/d.docx" } },
  {
    argv: ["word", "replace", "<DOCS>/d.docx", "--find", "a^p", "--with", "나", "--all"],
    request: { app: "Word", action: "replace", find: "a^p", replacement: "나", all: true }, output: { status: "replaced", file: "<DOCS>/d.docx" },
  },
  { argv: ["word", "export-pdf", "<DOCS>/d.docx", "<DOCS>/o.pdf"], request: { app: "Word", action: "export-pdf" }, output: { status: "exported", file: "<DOCS>/o.pdf" } },
  {
    argv: ["powerpoint", "read", "<DOCS>/p.pptx"], reply: ["OK", `${b64("A")}\t${b64("나")}`, "-"],
    request: { app: "PowerPoint", action: "read" }, output: { slides: [{ texts: ["A", "나"] }, { texts: [] }], count: 2 },
  },
  {
    argv: ["powerpoint", "create", "<DOCS>/new.pptx", "--slides", '[{"title":"T","body":"본문"}]'],
    request: { app: "PowerPoint", action: "create", slides: [{ title: "T", body: "본문" }] }, output: { status: "created", file: "<DOCS>/new.pptx", count: 1 },
  },
  {
    argv: ["powerpoint", "add-slide", "<DOCS>/p.pptx", "--title", "T", "--body", "본문"],
    request: { app: "PowerPoint", action: "add-slide", slides: [{ title: "T", body: "본문" }] }, output: { status: "added", file: "<DOCS>/p.pptx" },
  },
  { argv: ["powerpoint", "export-pdf", "<DOCS>/p.pptx", "<DOCS>/o.pdf"], request: { app: "PowerPoint", action: "export-pdf" }, output: { status: "exported", file: "<DOCS>/o.pdf" } },
];

for (const { argv, reply, request, output } of commands) {
  test(`${argv.slice(0, 2).join(" ")} on ${argv[2]} sends its request and parses the reply`, () => {
    const result = runCli({ argv, reply, existing: ["b.xlsx", "d.docx", "p.pptx"] });
    assert.equal(result.code, 0, JSON.stringify(result));
    const { file, out, ...sent } = result.calls[0].request;
    assert.deepEqual(sent, request);
    assert.ok(file.startsWith(result.stage), file);
    assert.equal(out?.startsWith(result.stage) ?? false, argv[1] === "export-pdf");
    const expected = output.file ? { ...output, file: join(result.docs, output.file.slice("<DOCS>/".length)) } : output;
    assert.deepEqual(result.output, expected);
    assert.deepEqual(result.stageLeft, []);
  });
}

const append = ["word", "append", "<DOCS>/d.docx", "--text", "More"];

test("an Office failure keeps the original, reports its message, and cleans the stage", () => {
  const result = runCli({ argv: append, existing: ["d.docx"], reply: ["ERROR", b64("문서가 잠겨 있습니다 (0x800A1066)")] });
  assert.equal(result.code, 1);
  assert.deepEqual(result.output, { error: "문서가 잠겨 있습니다 (0x800A1066)" });
  assert.deepEqual(result.files, { "d.docx": "original" });
  assert.deepEqual(result.stageLeft, []);
});

test("a hang stops only the process the helper started", () => {
  const result = runCli({ argv: append, existing: ["d.docx"], hang: "PID 41\r\n" });
  assert.equal(result.code, 1);
  assert.match(result.output.error, /Microsoft Word did not respond within 30 s.*Word was closed\.$/);
  const [{ request }] = result.calls;
  assert.deepEqual(result.calls.slice(1).map((call) => call.request), [{ app: "Word", action: "stop", pid: 41, file: request.file }]);
  assert.deepEqual(result.files, { "d.docx": "original" });
  assert.deepEqual(result.stageLeft, []);
});

test("a hang before the helper owns a process stops nothing", () => {
  const result = runCli({ argv: append, existing: ["d.docx"], hang: "" });
  assert.equal(result.code, 1);
  assert.match(result.output.error, /did not respond within 30 s/);
  assert.equal(result.calls.length, 1);
});

test("a document another program holds open is refused before Office starts", () => {
  const result = runCli({ argv: append, existing: ["d.docx"], open: ["d.docx"] });
  assert.equal(result.code, 1);
  assert.deepEqual(result.output, { error: "document already open: d.docx" });
  assert.equal(result.calls.length, 0);
  assert.deepEqual(result.files, { "d.docx": "original" });
  assert.deepEqual(result.stageLeft, []);
});

test("a target locked at publish time is reported as JSON and left as it was", () => {
  const result = runCli({ argv: append, existing: ["d.docx"], lockTarget: true });
  assert.equal(result.code, 1);
  assert.match(result.output.error, /d\.docx/);
  assert.deepEqual(result.files, { "d.docx": "original" });
  assert.deepEqual(result.stageLeft, []);
});

test("a missing Office app and an unsupported system both exit 2 without starting anything", () => {
  const absent = runCli({ argv: append, existing: ["d.docx"], absent: "Word" });
  const linux = runCli({ argv: append, existing: ["d.docx"], platform: "linux" });
  for (const result of [absent, linux]) {
    assert.equal(result.code, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /^error: /);
    assert.equal(result.calls.length, 0);
  }
});

const entryProbe = String.raw`
import os, runpy, sys
sys.dont_write_bytecode = True
sys.path.insert(0, os.environ["SKILL_DIR"])
import scripts._windows as windows
sys.platform = "win32"
windows.apps = lambda: {"Word": {"installed": True, "version": "16"}}
sys.argv = ["moffice.py", "word", "read", os.environ["MISSING"], "--json"]
runpy.run_path(os.path.join(os.environ["SKILL_DIR"], "scripts", "moffice.py"), run_name="__main__")
`;

test("piped output is UTF-8 even when Windows defaults to a legacy code page", () => {
  const run = spawnSync(python, ["-B", "-c", entryProbe], {
    encoding: "utf8",
    timeout: 20_000,
    env: { ...process.env, PYTHONUTF8: "0", PYTHONIOENCODING: "cp949", SKILL_DIR: skillDir, MISSING: join(tmpdir(), "한글 😀.docx") },
  });
  assert.equal(run.status, 1, run.stderr);
  assert.match(JSON.parse(run.stdout).error, /^file not found: .*한글 😀\.docx$/);
});

const standIns = String.raw`
function Get-Process { param($Name, $Id, $ErrorAction) if ($Id -eq 41) { [pscustomobject]@{ Id = 41; ProcessName = 'WINWORD' } | Add-Member -PassThru ScriptMethod WaitForExit { $true } | Add-Member -PassThru ScriptMethod Kill {} } }
function Get-CimInstance { [pscustomobject]@{ ProcessId = 41; CommandLine = 'WINWORD.EXE -Embedding' } }
function New-Object {
    param($TypeName, $ArgumentList, $ComObject)
    if (-not $ComObject) { return Microsoft.PowerShell.Utility\New-Object $TypeName $ArgumentList }
    $document = [pscustomobject]@{ Content = [pscustomobject]@{ Text = '' }; Paragraphs = @(1) } |
        Add-Member -PassThru ScriptMethod SaveAs2 {} | Add-Member -PassThru ScriptMethod Close {}
    $documents = [pscustomobject]@{ Count = 0; Made = $document } |
        Add-Member -PassThru ScriptMethod Open { [Console]::Out.WriteLine("WINDOW $($args[11])"); $this.Made } |
        Add-Member -PassThru ScriptMethod Add { [Console]::Out.WriteLine("WINDOW $($args[3])"); $this.Made }
    [pscustomobject]@{ Documents = $documents; AutomationSecurity = 0; DisplayAlerts = 0; Visible = 0 } | Add-Member -PassThru ScriptMethod Quit {}
}
function Get-Item {
    foreach ($path in 'C:\T\stage-1\a.docx', 'C:\T\stage-12\a.docx', 'C:\Users\me\a.docx') {
        [pscustomobject]@{ PSPath = $path } | Add-Member -PassThru ScriptMethod GetValueNames { 'k' } |
            Add-Member -PassThru ScriptMethod GetValue { [byte[]](4, 0, 0, 0) + [Text.Encoding]::Unicode.GetBytes($this.PSPath) }
    }
}
function Remove-Item { param($LiteralPath, [switch]$Recurse) [Console]::Out.WriteLine("REMOVED $LiteralPath") }
`;

function runScript(request) {
  const script = standIns + readFileSync(join(skillDir, "scripts", "office.ps1"), "utf8");
  const file = join(mkdtempSync(join(tmpdir(), "moffice-ps-")), "office.ps1");
  try {
    writeFileSync(file, script);
    const run = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], {
      encoding: "utf8", timeout: 30_000, input: b64(JSON.stringify(request)),
    });
    return run.stdout.split(/\r?\n/).filter((line) => /^(WINDOW|REMOVED|OK|ERROR)/.test(line));
  } finally {
    rmSync(join(file, ".."), { recursive: true, force: true });
  }
}

const powershellOnly = process.platform === "win32" ? false : "needs Windows PowerShell";

test("Word documents get no window, so Word records no reading position", { skip: powershellOnly }, () => {
  const file = "C:\\T\\stage-1\\a.docx";
  assert.deepEqual(runScript({ app: "Word", action: "read", file }), ["WINDOW False", "OK"]);
  assert.deepEqual(runScript({ app: "Word", action: "create", file, text: "x", title: null }), ["WINDOW False", "OK"]);
});

test("after a kill only this run's recovery entries are removed", { skip: powershellOnly }, () => {
  const file = "C:\\T\\stage-1\\a.docx";
  for (const pid of [41, 42]) {
    assert.deepEqual(runScript({ app: "Word", action: "stop", pid, file }), ["REMOVED C:\\T\\stage-1\\a.docx", "OK"]);
  }
});
