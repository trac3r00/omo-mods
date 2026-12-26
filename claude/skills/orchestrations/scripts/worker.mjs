import { spawnSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { workerArgs } from "./runner-policy.mjs";

export function finish(dir, result) {
  let response;
  try { response = JSON.parse(result.stdout); } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    response = { is_error: true, result: result.error?.message || result.stderr || "missing Claude result" };
  }
  const failed = result.status !== 0 || response?.is_error !== false || typeof response.result !== "string";
  const text = failed ? `STATUS: failed\n${response?.result || result.error?.message || result.stderr || "missing Claude result"}` : response.result;
  writeFileSync(join(dir, "result.json"), result.stdout || "", { mode: 0o600 });
  writeFileSync(join(dir, "report.tmp"), text + "\n", { mode: 0o600 });
  renameSync(join(dir, "report.tmp"), join(dir, "report.md"));
  if (failed) process.exitCode = 1;
  console.log(text);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, model] = process.argv.slice(2);
  const input = readFileSync(join(dir, "brief.md"));
  const result = spawnSync("claude", workerArgs(model), { input, encoding: "utf8", maxBuffer: 64 << 20 });
  finish(dir, result);
}
