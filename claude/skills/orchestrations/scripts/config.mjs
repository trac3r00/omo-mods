import { homedir, hostname, networkInterfaces } from "node:os";
import { join, resolve } from "node:path";

export function runnerConfigPath(override) {
  const path = override || process.env.MODS_RUNNER_CONFIG;
  return path ? resolve(path) : resolve(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "mods/runners.json");
}

const local = new Set(["localhost", "localhost.localdomain", "0.0.0.0", hostname().toLowerCase(), hostname().split(".")[0].toLowerCase(),
  ...Object.values(networkInterfaces()).flat().map((entry) => entry.address)]);
export const isSelf = (host) => typeof host === "string" && (local.has(host.toLowerCase()) || /^127\./.test(host));
export const sshOptions = ["-T", "-a", "-x", ...["BatchMode=yes", "StrictHostKeyChecking=yes", "ConnectTimeout=4", "ConnectionAttempts=1", "ServerAliveInterval=15", "ServerAliveCountMax=4", "ClearAllForwardings=yes"].flatMap((o) => ["-o", o])];
