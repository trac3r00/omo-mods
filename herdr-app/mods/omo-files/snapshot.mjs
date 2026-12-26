/// <reference types="bun" />
// Runs in a Bun worker, not the GPUI mod runtime. Opening a file that lives on another machine. A direct POSIX source file goes to VS Code Remote SSH on the
// trusted destination. Everything else (a nested hop, an hc route, media, Windows, an unsupported authority,
// no editor) becomes a read-only local copy in a private temp folder: a fixed script reads one regular file,
// bounded, and the path travels only encoded (hex for Python, base64 inside PowerShell's -EncodedCommand). The
// reply is validated here. Text is written as inert `.txt`; media keeps its extension only when its bytes match.
import { existsSync, readdirSync } from "node:fs";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { basename, extension } from "./paths.js";

// Base64 grows 4/3: 5 MiB of media is under 6.7 MiB of reply, inside an 8 MiB remote stdout budget.
export const LIMITS = { text: 1 << 20, media: 5 << 20, video: 32 << 20 };
export const MAX_STDOUT = 8 << 20;
/** Safe media extensions and the bytes they must start with, at an offset. @type {Record<string, [number, string]>} */
const MEDIA = { png: [0, "89504e470d0a1a0a"], jpg: [0, "ffd8ff"], jpeg: [0, "ffd8ff"], gif: [0, "47494638"], bmp: [0, "424d"], webp: [8, "57454250"], pdf: [0, "255044462d"] };
// An ssh_config alias or user@host that VS Code takes verbatim as `ssh-remote+<target>`.
const AUTHORITY = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*@)?[A-Za-z0-9][A-Za-z0-9.-]*$/;
const BAD_CHARS = /[\x00-\x1f\x7f]/;
// An installed editor is not an association for every remote file.
const SOURCE = new Set("c cc cpp cxx h hpp cs go java kt kts swift m mm rs py pyw rb php lua js jsx mjs cjs ts tsx mts cts vue svelte css scss less sql sh bash zsh fish ps1 pl r scala ex exs dart zig hs clj fs fsx gradle proto".split(" "));

const PYTHON = String.raw`
import base64, json, os, stat, sys
mode, limit, path = sys.argv[1], int(sys.argv[2]), bytes.fromhex(sys.argv[3]).decode('utf-8')
if path.startswith('~/'): path = os.path.join(os.path.expanduser('~'), path[2:])
if not path.startswith('/'): sys.exit('The file path is not absolute.')
fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_NOCTTY)
try:
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode): sys.exit('Only regular files can be opened.')
    reply = dict(path=path)
    if mode == 'video':
        offset, chunk = map(int, sys.argv[4:6])
        if info.st_size > limit: sys.exit('The file is too large to copy.')
        os.lseek(fd, offset, os.SEEK_SET)
        reply.update(size=info.st_size, version=str((info.st_dev, info.st_ino, info.st_mtime_ns)),
                     data=base64.b64encode(os.read(fd, chunk)).decode('ascii'))
        if os.fstat(fd).st_mtime_ns != info.st_mtime_ns: sys.exit('The file changed during transfer.')
    elif mode == 'read':
        if info.st_size > limit: sys.exit('The file is too large to copy.')
        chunks, size = [], 0
        while size <= limit:
            chunk = os.read(fd, min(65536, limit + 1 - size))
            if not chunk: break
            chunks.append(chunk); size += len(chunk)
        if size > limit: sys.exit('The file is too large to copy.')
        reply['data'] = base64.b64encode(b''.join(chunks)).decode('ascii')
finally: os.close(fd)
sys.stdout.write(json.dumps(reply))
`;

/** @param {string} path @param {number} limit */
const powershell = (path, limit) => `$ErrorActionPreference='Stop'
$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(path, "utf8").toString("base64")}'))
$i=Get-Item -LiteralPath $p -Force
if(($i -isnot [IO.FileInfo]) -or ($i.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Only regular files can be opened.'}
if($i.Length -gt ${limit}){throw 'The file is too large to copy.'}
$f=[IO.File]::Open($p,'Open','Read','ReadWrite');$b=New-Object byte[] (${limit}+1);$n=0
try{while($n -lt $b.Length){$r=$f.Read($b,$n,$b.Length-$n);if($r -le 0){break};$n+=$r}}finally{$f.Close()}
if($n -gt ${limit}){throw 'The file is too large to copy.'}
[Console]::Out.Write((ConvertTo-Json -Compress @{data=[Convert]::ToBase64String($b,0,$n)}))`;

/**
 * Starts a Windows program or opens a file or web address without waiting for it. explorer.exe cannot be used: it
 * exits 1 even when it succeeds. slop-ok: vendor behavior
 * @param {string} target @param {string[]} [args] @returns {[string, string[]]}
 */
export function windowsOpen(target, args = []) {
  const value = (/** @type {string} */ text) => `([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(text, "utf8").toString("base64")}')))`;
  const list = args.map((arg) => `"${arg.replaceAll('"', '\\"')}"`).join(" ");
  const script = `$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; Start-Process -FilePath ${value(target)}${list ? ` -ArgumentList ${value(list)}` : ""}`;
  return ["powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")]];
}

/** Local VS Code CLI and whether the Remote - SSH extension is installed. */
export function detectEditor(which = (/** @type {string} */ name) => Bun.which(name), platform = process.platform) {
  let code = which("code");
  // Bun cannot start a .cmd file (EINVAL); VS Code's program sits one folder above its launcher. slop-ok: vendor behavior
  if (platform === "win32" && code?.toLowerCase().endsWith(".cmd")) {
    const program = join(dirname(dirname(code)), "Code.exe");
    code = existsSync(program) ? program : null;
  }
  const dir = join(homedir(), ".vscode", "extensions");
  let remoteSsh = false;
  try { remoteSsh = existsSync(dir) && readdirSync(dir).some((/** @type {string} */ name) => /^ms-vscode-remote\.remote-ssh-\d/.test(name)); } catch {}
  return { code, remoteSsh };
}

/** @param {unknown} value */
const position = (value) => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
/** @param {string} file @param {number|null} line @param {number|null} column */
const goto = (file, line, column) => line ? `${file}:${line}${column ? `:${column}` : ""}` : file;

/** @param {unknown} stdout @param {number} limit @returns {Record<string, unknown>} */
function parseReply(stdout, limit) {
  if (typeof stdout !== "string" || stdout.length > Math.min(MAX_STDOUT, Math.ceil(limit / 3) * 4 + 4096)) throw new Error("The remote reply is too large.");
  let reply;
  try { reply = JSON.parse(stdout); } catch { throw new Error("The remote reply is not valid."); }
  if (!reply || typeof reply !== "object" || Array.isArray(reply)) throw new Error("The remote reply is not valid.");
  return reply;
}

/** @param {(argv:string[])=>Promise<string>} runRemote @param {string[]} argv */
async function readVideo(runRemote, argv) {
  const chunks = [];
  let offset = 0, version, size;
  do {
    const reply = parseReply(await runRemote([...argv, String(offset), String(LIMITS.media)]), LIMITS.media);
    if (typeof reply.size !== "number" || !Number.isSafeInteger(reply.size) || reply.size < 12 ||
        reply.size > LIMITS.video || typeof reply.version !== "string" || typeof reply.data !== "string") {
      throw new Error("Invalid media reply.");
    }
    if (offset && (reply.version !== version || reply.size !== size)) throw new Error("The file changed during transfer.");
    version = reply.version;
    size = reply.size;
    const bytes = Buffer.from(reply.data, "base64");
    if (bytes.length !== Math.min(LIMITS.media, size - offset) || bytes.toString("base64") !== reply.data) {
      throw new Error("Incomplete video transfer.");
    }
    chunks.push(bytes);
    offset += bytes.length;
  } while (offset < size);
  return Buffer.concat(chunks, size);
}

/** @typedef {{ command: string, args: string[], close: () => Promise<void>, copy: boolean, snapshot?: string }} PreparedFile */

/**
 * Never launches anything: the caller spawns `command args` locally, tells the user when `copy` is true, and
 * calls `close` (idempotent) when done; only a snapshot folder this call created is removed.
 * @param {{ path: string, line?: number|null, column?: number|null, targets: string[]|null,
 *   runRemote: (argv: string[]) => Promise<string>, editor?: { code: string|null, remoteSsh: boolean },
 *   platform?: string, tempRoot?: string }} request
 * @returns {Promise<PreparedFile>}
 */
export async function prepareFile({ path, line, column, targets, runRemote, editor = detectEditor(), platform = process.platform, tempRoot = tmpdir() }) {
  // `//` is refused anywhere: a leading one reads as UNC, and `~//x` would make Python's join drop the home.
  if (typeof path !== "string" || !path || BAD_CHARS.test(path) || /[\\/]{2}/.test(path)) throw new Error("The file path is not valid.");
  const windows = /^[a-z]:[\\/]/i.test(path);
  if (!windows && !path.startsWith("/") && !path.startsWith("~/")) throw new Error("The file path must be absolute or start with ~/.");
  if (targets !== null && (!Array.isArray(targets) || targets.length < 1 || targets.length > 2
    || !targets.every((target) => typeof target === "string" && target && !BAD_CHARS.test(target)))) throw new Error("The SSH targets are not valid.");
  if (typeof runRemote !== "function") throw new Error("runRemote is required.");
  line = position(line); column = line ? position(column) : null;
  const ext = extension(path), video = !windows && ext === "mp4";
  const media = video || Object.hasOwn(MEDIA, ext), limit = video ? LIMITS.video : media ? LIMITS.media : LIMITS.text;
  /** @param {"stat" | "read" | "video"} mode */
  const python = (mode) => ["python3", "-c", PYTHON, mode, String(limit), Buffer.from(path, "utf8").toString("hex")];

  const source = SOURCE.has(ext);
  if (!windows && source && targets?.length === 1 && AUTHORITY.test(targets[0]) && editor?.code && editor.remoteSsh) {
    const { path: remote } = parseReply(await runRemote(python("stat")), 0);
    const expected = path.startsWith("~/") ? `/${path.slice(2)}` : path;
    if (typeof remote !== "string" || BAD_CHARS.test(remote) || !remote.startsWith("/") || (path.startsWith("~/") ? !remote.endsWith(expected) : remote !== path)) {
      throw new Error("The remote reported a different file path.");
    }
    const open = ["--remote", `ssh-remote+${targets[0]}`, "--goto", goto(remote, line, column)];
    const [command, args] = platform === "win32" ? windowsOpen(editor.code, open) : [editor.code, open];
    return { command, args, copy: false, close: async () => {} };
  }

  const argv = windows
    ? ["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(powershell(path.replaceAll("/", "\\"), limit), "utf16le").toString("base64")]
    : python("read");
  let bytes;
  if (video) {
    bytes = await readVideo(runRemote, python("video"));
  } else {
    const { data } = parseReply(await runRemote(argv), limit);
    if (typeof data !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length % 4) throw new Error("The remote reply is not valid.");
    bytes = Buffer.from(data, "base64");
  }
  if (bytes.length > limit) throw new Error("The file is too large to copy.");
  if (media) {
    const [offset, magic] = video ? /** @type {[number,string]} */ ([4, "66747970"]) : MEDIA[ext];
    if (bytes.subarray(offset, offset + magic.length / 2).toString("hex") !== magic) throw new Error("The file does not contain the media its name says.");
  } else if (bytes.includes(0)) throw new Error("This binary file cannot be copied as text.");

  const name = (basename(path).replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, 100) || "file");
  const file = media ? `${name.slice(0, -(ext.length + 1)) || "file"}.${ext}` : `${name}.txt`;
  const dir = await mkdtemp(join(tempRoot, "omo-snapshot-"));
  /** @type {Promise<void>} */
  let closing;
  const close = () => closing ??= rm(dir, { recursive: true, force: true });
  const snapshot = join(dir, file);
  try {
    await writeFile(snapshot, bytes, { flag: "wx", mode: 0o400 });
    await chmod(snapshot, 0o400);
  } catch (error) { await close(); throw error; }
  /** @type {[string, string[]]} */
  const code = editor?.code && source ? [editor.code, line ? ["--goto", goto(snapshot, line, column)] : [snapshot]] : null;
  const [command, args] = platform === "win32"
    ? code ? windowsOpen(code[0], code[1]) : media ? windowsOpen(snapshot) : windowsOpen("notepad.exe", [snapshot])
    : code ?? (platform === "darwin" ? ["/usr/bin/open", media ? [snapshot] : ["-t", snapshot]] : ["xdg-open", [snapshot]]);
  return { command, args, close, copy: true, snapshot };
}
