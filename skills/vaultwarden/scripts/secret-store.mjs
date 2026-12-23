import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** @typedef {{ code: number, stdout: string, stderr: string }} Result */
/** @typedef {(command: string, args: string[], input: string) => Promise<Result>} Run */

/** @type {Run} */
const execute = (command, args, input) => new Promise((resolve) => {
  const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"], timeout: 30_000, windowsHide: true });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  child.on("error", (error) => resolve({ code: 127, stdout: "", stderr: error.message }));
  child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr: stderr.trim() }));
  child.stdin.on("error", () => {});
  child.stdin.end(input);
});

const DPAPI = (verb) => `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.Security
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${verb}($bytes, $null, 'CurrentUser')))`;

/**
 * Secrets of one service on Windows and Linux; macOS callers keep using their Keychain items. Windows encrypts each
 * value for the signed-in user (DPAPI). Linux asks the desktop's secret service through `secret-tool` and, where none
 * answers, keeps a file only this user can read, as OmO keeps its own logins. Values travel on stdin, never in argv.
 * @param {{ service: string, dir: string, platform?: string, run?: Run }} options
 */
export function secretStore({ service, dir, platform = process.platform, run = execute }) {
  const windows = platform === "win32";
  const file = (name) => join(dir, `${createHash("sha256").update(JSON.stringify([service, name])).digest("hex").slice(0, 32)}${windows ? ".dpapi" : ".secret"}`);
  const attributes = (name) => ["service", service, "account", name];
  const protect = async (verb, base64) => {
    const result = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", DPAPI(verb)], base64);
    if (result.code !== 0 || !result.stdout) throw new Error(`Windows could not ${verb === "Protect" ? "encrypt" : "decrypt"} the secret for this user: ${result.stderr.split("\n")[0] || `exit ${result.code}`}`);
    return result.stdout;
  };
  const marker = (name) => `${file(name)}.keyring`;
  const inKeyring = (name) => !windows && existsSync(marker(name));
  const keyring = async (verb, name, input = "") => {
    const result = await run("secret-tool", [verb, ...(verb === "store" ? [`--label=${service} ${name}`] : []), ...attributes(name)], input);
    if (result.code !== 0 || (verb === "lookup" && !result.stdout)) throw new Error(`The desktop keyring did not ${verb} the secret; unlock it and try again: ${result.stderr.split("\n")[0] || `exit ${result.code}`}`);
    return result.stdout;
  };
  const read = (name) => {
    try {
      return readFileSync(file(name), "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return undefined;
      throw error;
    }
  };
  const write = (name, text) => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const path = file(name);
    const temp = `${path}.${randomUUID()}`;
    try {
      writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
      renameSync(temp, path);
    } finally {
      rmSync(temp, { force: true });
    }
  };
  return {
    /** Undefined only when nothing was stored; a locked keyring or a failed decryption is an error. @param {string} name @returns {Promise<string | undefined>} */
    async get(name) {
      const saved = read(name);
      if (saved !== undefined) return Buffer.from(windows ? await protect("Unprotect", saved) : saved, "base64").toString("utf8");
      return inKeyring(name) ? Buffer.from(await keyring("lookup", name), "base64").toString("utf8") : undefined;
    },
    /** Answers without reading the secret. @param {string} name @returns {Promise<boolean>} */
    async has(name) {
      return existsSync(file(name)) || inKeyring(name);
    },
    /** @param {string} name @param {string} value @returns {Promise<string>} where it is kept, for the user */
    async set(name, value) {
      const base64 = Buffer.from(value, "utf8").toString("base64");
      if (windows) {
        write(name, await protect("Protect", base64));
        return "a file encrypted for your Windows account";
      }
      const kept = await keyring("store", name, base64).then(() => true, (error) => {
        if (inKeyring(name)) throw error;
        return false;
      });
      if (kept) {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(marker(name), "", { mode: 0o600 });
        rmSync(file(name), { force: true });
        return "your desktop keyring";
      }
      write(name, base64);
      return "a file only your account can read";
    },
    /** Throws while the keyring still holds the secret. @param {string} name */
    async remove(name) {
      if (inKeyring(name)) {
        await keyring("clear", name);
        rmSync(marker(name));
      }
      rmSync(file(name), { force: true });
    },
  };
}
