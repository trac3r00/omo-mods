import { spawnSync } from "node:child_process";
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync,
  readFileSync, unlinkSync, writeFileSync,
} from "node:fs";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

const windows = process.platform === "win32";
const SSH = windows ? join(process.env.SystemRoot || "C:\\Windows", "System32", "OpenSSH", "ssh.exe") : "/usr/bin/ssh";

class AliasError extends Error {}

/** @param {unknown} value */
function safeName(value) {
  return typeof value === "string" && /^[a-z0-9_][a-z0-9_.-]{0,252}$/i.test(value);
}

/** @param {Buffer} bytes @param {string} alias */
function checkConfig(bytes, alias) {
  const text = bytes.toString("latin1");
  if (/[\0-\x08\x0b\x0c\x0e-\x1f]|\r(?!\n)/.test(text)) {
    throw new AliasError("Unsafe SSH config bytes");
  }
  for (const line of text.split(/\r?\n/)) {
    if (/^[ \t]*(?:#|$)/.test(line)) continue;
    const match = /^[ \t]*([a-z0-9]+)(?:[ \t=]+)(.*)$/i.exec(line);
    if (!match?.[1] || !match[2]) throw new AliasError("Ambiguous SSH config directive");
    const key = match[1].toLowerCase();
    if (/^(include|match|canonicalizehostname|proxycommand|localcommand|remotecommand|knownhostscommand)$/.test(key)) {
      throw new AliasError(`Unsupported SSH directive: ${key}`);
    }
    if (key !== "host") continue;
    for (const pattern of match[2].split(/[ \t]+/)) {
      if (pattern.startsWith("#")) break;
      if (/["'\\]/.test(pattern)) throw new AliasError("Ambiguous SSH Host pattern");
      if (pattern.toLowerCase() === alias.toLowerCase()) {
        throw new AliasError("SSH alias already exists");
      }
    }
  }
}

/** @typedef {{host: string, user: string, port: string}} Destination */

/** @param {string} path @param {string} alias @param {Destination} target */
function verify(path, alias, target) {
  const result = spawnSync(SSH, [
    "-G", "-F", path, "-o", "CanonicalizeHostname=no", "--", alias,
  ], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] });
  if (result.status !== 0) throw new AliasError("Cannot validate proposed SSH config");
  const { stdout } = result;
  if (/^proxyjump (?!none$)/im.test(stdout)
      || /^hostname (.+)$/m.exec(stdout)?.[1]?.toLowerCase() !== target.host.toLowerCase()
      || /^user (.+)$/m.exec(stdout)?.[1] !== target.user
      || /^port (.+)$/m.exec(stdout)?.[1] !== target.port) {
    throw new AliasError("Existing SSH settings conflict with this alias");
  }
}

/**
 * Windows has no owner id or mode bits here; the profile folder's access list keeps other users out.
 * @param {string} path @param {boolean} directory
 */
function ordinary(path, directory) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && ((!windows && (stat.uid !== process.getuid?.() || (stat.mode & 0o022)))
      || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1))) {
    throw new AliasError("Unsafe SSH path or permissions");
  }
  return stat;
}

/**
 * Synchronous, local only. Caller must obtain confirmation before invoking.
 * Returns the saved alias; throws on refusal or I/O failure.
 * @param {string} configPath @param {string} alias @param {Destination} destination
 */
export function saveAlias(configPath, alias, destination) {
  const { host, user, port } = destination;
  if (!safeName(alias) || !safeName(user)
      || !(safeName(host) || (typeof host === "string" && !host.includes("%") && isIP(host) === 6))
      || typeof port !== "string" || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) {
    throw new AliasError("Unsafe SSH alias or destination");
  }
  const home = process.env.HOME || homedir();
  const dir = join(home, ".ssh");
  if (!isAbsolute(home) || configPath !== join(dir, "config") || !ordinary(home, true)) {
    throw new AliasError("Expected local ~/.ssh/config");
  }
  if (!ordinary(dir, true)) mkdirSync(dir, { mode: 0o700 });

  const proposal = join(dir, ".omo-alias.lock");
  /** @type {number | null} */
  let lock = openSync(proposal, "wx", 0o600);
  try {
    const before = ordinary(configPath, false);
    const fd = before ? openSync(configPath, constants.O_RDWR | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0)) : null;
    try {
      const original = fd === null ? Buffer.alloc(0) : readFileSync(fd);
      checkConfig(original, alias);
      const separator = original.length && original.at(-1) !== 10 ? "\n" : "";
      const addition = `${separator}Host ${alias}\n  HostName ${host}\n  User ${user}\n  Port ${port}\n`;
      writeFileSync(lock, original);
      writeFileSync(lock, addition);
      // Windows ssh.exe cannot read a file that is still open for writing. slop-ok: vendor behavior
      closeSync(lock);
      lock = null;
      verify(proposal, alias, { host, user, port });
      if (fd === null) {
        writeFileSync(configPath, addition, { flag: "wx", mode: 0o600 });
      } else {
        const current = ordinary(configPath, false);
        const opened = fstatSync(fd);
        if (!current || current.ino !== opened.ino || current.dev !== opened.dev
            || current.ctimeMs !== before?.ctimeMs || current.size !== original.length) {
          throw new AliasError("SSH config changed while validating");
        }
        writeFileSync(fd, addition);
      }
      return alias;
    } finally {
      if (fd !== null) closeSync(fd);
    }
  } finally {
    if (lock !== null) closeSync(lock);
    unlinkSync(proposal);
  }
}
