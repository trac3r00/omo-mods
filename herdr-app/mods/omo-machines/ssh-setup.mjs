import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseTargetParts, validatePort } from "./machines.js";
import { saveAlias } from "./ssh-alias.mjs";

const sshDir = join(homedir(), ".ssh");
const publicFile = join(sshDir, "id_ed25519.pub");
const options = [
  "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=10",
  "-o", "ControlPath=none", "-o", "ClearAllForwardings=yes",
  "-o", "ForwardAgent=no", "-o", "UpdateHostKeys=no",
];

/** @param {string} target */
export function connectionArgs(target) {
  const { user, host, port } = parseTargetParts(target);
  if (!/^(?:[\w.+\\-]+@)?(?:[\w.-]+|\[[\da-f:]+\])(?::\d+)?$/i.test(target) ||
      host.startsWith("-") || user.startsWith("-") || !validatePort(port).ok) {
    throw new Error("Invalid SSH destination.");
  }
  const explicit = /(?:\]|[\w.-]):\d+$/.test(target);
  return [...(explicit ? ["-p", port] : []), user ? `${user}@${host}` : host];
}

/** @param {string[]} args */
function resolveDestination(args) {
  const result = spawnSync("ssh", ["-G", "-T", ...args], {
    encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.status !== 0) throw new Error("Could not resolve the local SSH configuration.");
  const fields = Object.fromEntries([...result.stdout.matchAll(/^(hostname|user|port) (.+)$/gm)]
    .map(([, name, value]) => [name, value]));
  if (!fields.hostname || !fields.user || !fields.port) throw new Error("Incomplete SSH destination.");
  return { host: fields.hostname, user: fields.user, port: fields.port,
    indirect: /^(proxyjump|proxycommand|hostkeyalias) (?!none$)/im.test(result.stdout) };
}

/** @param {string[]} args */
export function verificationArgs(args) {
  return [
    "-T", ...options, "-o", "BatchMode=yes", "-o", "PreferredAuthentications=publickey",
    "-o", "PermitLocalCommand=no", "-o", "ConnectionAttempts=1",
    "-o", "PasswordAuthentication=no", "-o", "KbdInteractiveAuthentication=no",
    ...args, "echo herdr-key-ok",
  ];
}

/** @param {{status: number | null, stdout: string, stderr: string}} result */
export function loginVerified(result) {
  if (result.status === 0 && result.stdout.trim().split(/\r?\n/).at(-1) === "herdr-key-ok") return true;
  if (result.status === 255 && /Permission denied \([^)]*\bpublickey\b[^)]*\)/.test(result.stderr)) return false;
  throw new Error("SSH check failed. Check the network, trusted host key and public-key login policy before installing a key.");
}

/** @param {string[]} args @param {number} timeout */
function verifyLogin(args, timeout = 20000) {
  const result = spawnSync("ssh", verificationArgs(args),
    { stdio: ["ignore", "pipe", "pipe"], timeout, encoding: "utf8",
      env: { ...process.env, LC_ALL: "C", SSH_ASKPASS_REQUIRE: "never" } });
  if (result.error) throw result.error;
  return loginVerified(result);
}

/** @param {boolean} shared */
function windowsInstall(shared) {
  return String.raw`
$ErrorActionPreference = 'Stop'
$key = [Console]::ReadLine()
if ($key -cnotmatch '^ssh-ed25519 [A-Za-z0-9+/]+=*$') { throw 'Invalid public key' }
$admin = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($admin -ne $${shared ? "true" : "false"}) { throw 'Account type differs. Check the selected Windows account and sshd configuration.' }
if ($admin) {
  $path = Join-Path $env:ProgramData 'ssh\administrators_authorized_keys'
  if (!(Test-Path -LiteralPath $path)) {
    $acl = New-Object System.Security.AccessControl.FileSecurity
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($sid in 'S-1-5-32-544','S-1-5-18') {
      $principal = [Security.Principal.SecurityIdentifier]::new($sid)
      $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($principal, 'FullControl', 'Allow'))
    }
    [IO.FileStream]::new($path, [IO.FileMode]::CreateNew, [Security.AccessControl.FileSystemRights]::Write, [IO.FileShare]::None, 4096, [IO.FileOptions]::None, $acl).Dispose()
  }
} else {
  $dir = Join-Path $HOME '.ssh'
  [IO.Directory]::CreateDirectory($dir) | Out-Null
  $path = Join-Path $dir 'authorized_keys'
}
if (Test-Path -LiteralPath $path) {
  if ((Get-Item -Force -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing a linked key file' }
  $blob = $key.Split(' ')[1]
  foreach ($line in [IO.File]::ReadLines($path)) {
    if (($line -split '\s+') -ccontains $blob) { exit 0 }
  }
}
[IO.File]::AppendAllText($path, [Environment]::NewLine + $key + [Environment]::NewLine, [Text.Encoding]::ASCII)
`;
}

// The remote login shell may be any shell, so the work runs in sh. slop-ok: constraint of the remote host
const appendKey = 'umask 077; mkdir -p "$HOME/.ssh" && IFS= read -r key && f="$HOME/.ssh/authorized_keys" && ' +
  '{ grep -qxF "$key" "$f" 2>/dev/null || printf "\\n%s\\n" "$key" >> "$f"; }';

/**
 * How this computer puts its key on a Mac or Linux host. Windows ships no ssh-copy-id, so there the key goes in
 * on standard input. slop-ok: vendor behavior
 * @param {string[]} args @returns {[string, string[]]}
 */
export function unixKeyCommand(args, local = process.platform) {
  return local === "win32"
    ? ["ssh", ["-T", ...options, ...args, `exec sh -c '${appendKey}'`]]
    : ["ssh-copy-id", ["-i", publicFile, ...options, ...args]];
}

/** @param {string[]} args @param {string} platform */
function installKey(args, platform) {
  const key = readFileSync(publicFile, "utf8").trim();
  const match = /^(ssh-ed25519 [A-Za-z0-9+/]+=*)(?: [^\r\n]*)?$/.exec(key);
  if (!match || spawnSync("ssh-keygen", ["-lf", publicFile], { stdio: "ignore", timeout: 5000 }).status !== 0) {
    throw new Error("Expected one valid Ed25519 public key in ~/.ssh/id_ed25519.pub.");
  }
  const piped = /** @type {const} */ ({ input: `${match[1]}\n`, stdio: ["pipe", "inherit", "inherit"], timeout: 180000 });
  let result;
  if (platform === "unix") {
    const [command, rest] = unixKeyCommand(args);
    result = spawnSync(command, rest, command === "ssh" ? piped : { stdio: "inherit", timeout: 180000 });
  } else {
    result = spawnSync("ssh", [
      "-T", ...options, ...args,
      "powershell.exe -NoProfile -NonInteractive -EncodedCommand " +
        Buffer.from(windowsInstall(platform === "admin"), "utf16le").toString("base64"),
    ], piped);
  }
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("Key installation failed. Check host trust and account permissions.");
}

/**
 * @param {string[]} args
 * @param {{verify(args: string[]): boolean, install(args: string[], platform: string): void, ask(text: string): string | null, alias?: () => void}} actions
 */
export function setupKeys(args, actions) {
  if (actions.verify(args)) return true;
  const choice = actions.ask("Install your SSH public key on:\n  1  Windows\n  2  Windows administrator\n  3  Mac or Linux\n" +
    (actions.alias ? "  A  Save an alias only\n" : "") + "Choose a number, or Enter to cancel:")?.trim().toLowerCase();
  if (choice === "a" && actions.alias) {
    actions.alias();
    return false;
  }
  const platform = new Map([["1", "windows"], ["2", "admin"], ["3", "unix"]]).get(choice ?? "") ?? choice;
  if (!platform || !["unix", "windows", "admin"].includes(platform)) return false;
  if (platform === "admin" &&
      actions.ask("This key may sign in as ANY administrator on this Windows host. Type SHARE to allow this:") !== "SHARE") return false;
  actions.install(args, platform);
  if (!actions.verify(args)) throw new Error("Login still requires interaction. Check ssh-agent and the server's key policy.");
  return true;
}

/** @param {string} target */
function main(target) {
  if (!process.stdin.isTTY) throw new Error("Open setup in a local interactive terminal.");
  const args = connectionArgs(target);
  const destination = resolveDestination(args);
  console.log(`SSH destination: ${destination.user}@${destination.host} (port ${destination.port})`);
  const alias = destination.indirect ? undefined : () => {
    const name = prompt("New SSH alias:")?.trim();
    if (!name) return;
    if (name.toLowerCase() === parseTargetParts(target).host.toLowerCase()) throw new Error("Choose a different alias from the original host.");
    saveAlias(join(sshDir, "config"), name, destination);
    console.log(`Saved ${name}. Your original Herdr destination is unchanged.`);
  };
  if (setupKeys(args, { ask: prompt, verify: verifyLogin, install: installKey, alias })) {
    console.log("SSH key login verified.");
  }
}

if (import.meta.main) {
  try {
    if (process.argv[2] === "--check") {
      console.log(verifyLogin(connectionArgs(process.argv[3]), 6000) ? "verified" : "required");
    } else {
      main(process.argv[2]);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "SSH setup failed.");
    process.exitCode = 1;
    if (process.argv[2] !== "--check" && process.stdin.isTTY) prompt("Press Enter to close.");
  }
}
