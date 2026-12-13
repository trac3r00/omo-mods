// Pre-release check for slugkit, following Rules.md. Run: bun run preflight
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
let failed = false;
const result = (ok: boolean, rule: string, info: string): void => {
	console.log(`${ok ? "✔" : "✘"} ${rule}: ${info}`);
	if (!ok) failed = true;
};

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string };
const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
const top = /^## (\d+\.\d+\.\d+)/m.exec(changelog)?.[1];
result(top === pkg.version, "1 version", `package.json ${pkg.version}, CHANGELOG ${top}`);

const files = [...new Bun.Glob("src/**/*.js").scanSync(root)];
const containing = (pattern: RegExp): string[] => files.filter((file) => pattern.test(readFileSync(join(root, file), "utf8")));
const markers = containing(/TODO|FIXME/);
result(markers.length === 0, "2 TODO/FIXME", markers.join(", ") || "none");

const tests = Bun.spawnSync(["bun", "test"], { cwd: root, stdout: "pipe", stderr: "pipe" });
result(tests.exitCode === 0, "3 tests", `bun test exit ${tests.exitCode}`);

result(existsSync(join(root, "LICENSE")), "4 LICENSE", "LICENSE file present");

const logs = containing(/console\.log\(/);
result(logs.length === 0, "5 console.log", logs.join(", ") || "none");

const build = Bun.spawnSync(["bun", "run", "build"], { cwd: root, stdout: "pipe", stderr: "pipe" });
result(build.exitCode === 0, "6 dist", `bun run build exit ${build.exitCode}`);

console.log("- 7 every export tested: waived for 2.3.0 (docs/waivers.md W-3)");
console.log("- 8 SECURITY.md: proposed, not enforced");
console.log(failed ? "preflight FAILED" : "preflight OK");
process.exit(failed ? 1 : 0);
