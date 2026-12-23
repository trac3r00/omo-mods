import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { slashPath } from "../src/shared/paths.ts";

// CONTRIBUTING.md conventions that code can check. Each failure names its fix, so the rule needs no prose copy.
const ROOT = resolve(import.meta.dir, "..");

const files = (dir: string, pattern: RegExp): string[] =>
	readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" }).filter((f) => pattern.test(slashPath(f))).map((f) => slashPath(join(dir, f))).sort();

const lines = (paths: string[], pattern: RegExp): string[] =>
	paths.flatMap((path) => readFileSync(join(ROOT, path), "utf8").split("\n").flatMap((line, i) => (pattern.test(line) ? [`${path}:${i + 1}`] : [])));

test("background intervals go through src/shared/timers.ts", () => {
	const raw = lines(files("src", /\.ts$/).filter((f) => f !== "src/shared/timers.ts"), /\bsetInterval\(/);
	expect(raw.map((at) => `${at}: use safeInterval from src/shared/timers.ts; a throwing callback in a raw interval takes down the OmO session it shares`)).toEqual([]);
});

test("engine packages resolve through tsconfig paths, never as dependencies", () => {
	const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as Record<string, Record<string, string> | undefined>;
	const paths = (JSON.parse(readFileSync(join(ROOT, "tsconfig.json"), "utf8")) as { compilerOptions: { paths: Record<string, string[]> } }).compilerOptions.paths;
	const engine = new Set(Object.entries(paths).filter(([, [target]]) => target?.startsWith("./.host/")).map(([name]) => name));
	const declared = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
	const bad = declared.filter((name) => engine.has(name) || /^@(?:code-yeongyu|earendil-works)\//.test(name));
	expect(bad.map((name) => `package.json: remove ${name} from dependencies; engine types resolve through a tsconfig.json paths entry into .host/ (npm run link-host)`)).toEqual([]);
});

test("tests wait for events, never for time", () => {
	const suites = [...files("test", /\.[cm]?[jt]s$/), ...files("skills", /(?:^|\/)test\/.*\.[cm]?[jt]s$/)];
	const sleeps = lines(suites, /\bBun\.sleep(?:Sync)?\(|(?<![\w.])sleep\(|new Promise\b.*\bsetTimeout\(\s*\w+\s*,/);
	expect(sleeps.map((at) => `${at}: replace the sleep with a wait on the exact event (subscribe before triggering; a bounded timeout is only the failure deadline)`)).toEqual([]);
});

test("repo scripts and source never unset core.bare", () => {
	const code = [...files("src", /\.ts$/), ...files("scripts", /\.[cm]?[jt]s$/)];
	const bad = lines(code, /git\b[^\n]*\bconfig\b[^\n]*\bcore\.bare\b/);
	expect(bad.map((at) => `${at}: never mutate core.bare; run git with --git-dir=.git --work-tree=. in this repo`)).toEqual([]);
});
