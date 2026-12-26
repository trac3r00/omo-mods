import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export function stopGroup(pid) {
  if (process.platform === "win32") return spawnSync("taskkill", ["/T", "/F", "/PID", String(pid)], { stdio: "ignore", windowsHide: true }).status === 0;
  try {
    return process.kill(-pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
    return false;
  }
}

/** Test processes lead their own groups, so nothing stops them when this process is killed or its terminal closes. The lifeline sees its input end and does. */
export function openLifeline() {
  const line = spawn(process.execPath, [fileURLToPath(import.meta.url)], { cwd: import.meta.dirname, detached: true, stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
  const problems = [];
  for (const source of [line, line.stdin]) source.on("error", (error) => problems.push(error));
  line.unref();
  line.stdin.unref?.();
  return { problems, started: (pid) => line.stdin.write(`+${pid}\n`), ended: (pid) => line.stdin.write(`-${pid}\n`), close: () => line.stdin.end() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const groups = new Set();
  for await (const line of createInterface({ input: process.stdin })) {
    const pid = Number(line.slice(1));
    if (line[0] === "+") groups.add(pid);
    else groups.delete(pid);
  }
  for (const pid of groups) stopGroup(pid);
}
