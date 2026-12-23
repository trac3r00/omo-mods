import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkPlatforms, digestOf, failureLines, lockedCompiler, readResult, secretsAmong, type Platform } from "../scripts/platforms.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function checkout(files: Readonly<Record<string, string>>): string {
	const root = mkdtempSync(join(tmpdir(), "omo-platform-check-"));
	roots.push(root);
	execFileSync("git", ["init", "-q", root]);
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
	}
	return root;
}

const others = (["macos", "windows", "linux"] as const satisfies readonly Platform[])
	.filter((platform) => platform !== ({ darwin: "macos", win32: "windows" } as Record<string, Platform>)[process.platform] && platform !== "linux");

test("a system nobody named a machine for fails the check and says how to name one", async () => {
	const outcomes = await checkPlatforms(checkout({ "src/a.ts": "1" }), { only: others });
	expect(outcomes.map(({ platform, ok }) => ({ platform, ok }))).toEqual(others.map((platform) => ({ platform, ok: false })));
	for (const { platform, detail } of outcomes) expect(detail).toContain(`git config omo-mods.${platform}`);
});

test("a pass is reused for the same code only", async () => {
	const root = checkout({ "src/a.ts": "1", "README.md": "one" });
	const files = ["README.md", "src/a.ts"];
	const pass = { digest: digestOf(root, files), at: "2026-12-23T00:00:00.000Z", detail: "pass · 3" };
	mkdirSync(join(root, ".git", "omo-mods-platforms"));
	writeFileSync(join(root, ".git", "omo-mods-platforms", "passes.json"), JSON.stringify(Object.fromEntries(others.map((platform) => [platform, pass]))));
	const states = async (force = false): Promise<(boolean | undefined)[]> => (await checkPlatforms(root, { only: others, force })).map(({ ok, reused }) => ok && reused);
	expect(await states()).toEqual(others.map(() => true));
	writeFileSync(join(root, "README.md"), "two");
	expect(await states()).toEqual(others.map(() => true));
	expect(await states(true)).toEqual(others.map(() => false));
	writeFileSync(join(root, ".git", "omo-mods-platforms", "passes.json"), JSON.stringify(Object.fromEntries(others.map((platform) => [platform, pass]))));
	writeFileSync(join(root, "src/b.ts"), "new");
	expect(await states()).toEqual(others.map(() => false));
});

test("the engine is part of what a pass covers", () => {
	const root = checkout({ "src/a.ts": "1" });
	expect(digestOf(root, ["src/a.ts"], "engine 1")).not.toBe(digestOf(root, ["src/a.ts"], "engine 2"));
});

test("only a finished run of both suites on the named system passes", () => {
	const line = "omo-mods platform result: windows pass · Bun 3 pass, 0 fail, 1 skip · skills 2 pass, 0 fail, 0 skip\r\n";
	expect(readResult(`noise\r\n${line}`, 0, "windows")).toEqual({ ok: true, detail: "pass · Bun 3 pass, 0 fail, 1 skip · skills 2 pass, 0 fail, 0 skip" });
	expect(readResult(line, 1, "windows").ok).toBe(false);
	expect(readResult(line, 0, "linux")).toEqual({ ok: false, detail: "the machine runs windows, not Linux" });
	for (const detail of ["FAIL · Bun 2 pass, 1 fail, 0 skip · skills 2 pass, 0 fail, 0 skip", "pass", "pass · Bun 0 pass, 0 fail, 0 skip · skills 2 pass, 0 fail, 0 skip", "pass · Bun 3 pass, 0 fail, 0 skip · skills 0 pass, 0 fail, 0 skip"]) expect(readResult(`omo-mods platform result: windows ${detail}\n`, 0, "windows").ok).toBe(false);
	expect(readResult("3 pass\n", 0, "windows")).toEqual({ ok: false, detail: "did not finish (exit 0)" });
});

test("a forced run that fails takes back the earlier pass", async () => {
	const root = checkout({ "src/a.ts": "1" });
	const shared = join(root, ".git", "omo-mods-platforms");
	mkdirSync(shared);
	const pass = { digest: digestOf(root, ["src/a.ts"]), at: "2026-12-23T00:00:00.000Z", detail: "pass · 3" };
	writeFileSync(join(shared, "passes.json"), JSON.stringify(Object.fromEntries(others.map((platform) => [platform, pass]))));
	expect((await checkPlatforms(root, { only: others, force: true })).map(({ ok }) => ok)).toEqual(others.map(() => false));
	expect((await checkPlatforms(root, { only: others })).map(({ ok }) => ok)).toEqual(others.map(() => false));
});

test("nothing is sent while a file looks like a credential", async () => {
	const root = checkout({ "src/a.ts": "1", ".netrc": "machine x", "notes/id_ed25519": "x", "src/config.ts": `const key = "${"AKIA"}${"A".repeat(16)}";` });
	expect(secretsAmong(root, ["src/a.ts", ".netrc", "notes/id_ed25519", "src/config.ts"])).toEqual([".netrc", "notes/id_ed25519", "src/config.ts"]);
	for (const platform of others) execFileSync("git", ["-C", root, "config", `omo-mods.${platform}`, "nobody@invalid.invalid"]);
	for (const { detail } of await checkPlatforms(root, { only: others })) expect(detail).toContain(".netrc");
	execFileSync("git", ["-C", root, "add", "src/config.ts"]);
	execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "a fixture everyone can already read"]);
	expect(secretsAmong(root, ["src/config.ts"])).toEqual([]);
	writeFileSync(join(root, "src/config.ts"), `${readFileSync(join(root, "src/config.ts"), "utf8")}${"AKIA"}${"B".repeat(16)}`);
	expect(secretsAmong(root, ["src/config.ts"])).toEqual(["src/config.ts"]);
	execFileSync("git", ["-C", root, "add", "-f", ".netrc"]);
	execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "an example login"]);
	expect(secretsAmong(root, [".netrc"])).toEqual([]);
	writeFileSync(join(root, ".netrc"), "machine x password real");
	expect(secretsAmong(root, [".netrc"])).toEqual([".netrc"]);
});

test.skipIf(process.platform === "win32")("making a script executable is a change", () => {
	const root = checkout({ "bin/a.sh": "1" });
	const before = digestOf(root, ["bin/a.sh"]);
	chmodSync(join(root, "bin/a.sh"), 0o755);
	expect(digestOf(root, ["bin/a.sh"])).not.toBe(before);
});

test("failures are listed once; without any, the end of the output is shown", () => {
	expect(failureLines("(pass) a\n(fail) b\n(fail) b\r\nnot ok 3 - c\nok 4 - d")).toEqual(["(fail) b", "not ok 3 - c"]);
	expect(failureLines("one\ntwo")).toEqual(["one", "two"]);
});

test("the compiler for each system comes from bun.lock with its checksum", () => {
	const lock = readFileSync(join(import.meta.dir, "../bun.lock"), "utf8");
	for (const target of ["win32-x64", "linux-x64", "darwin-arm64"]) {
		const { url, integrity } = lockedCompiler(lock, target);
		expect(url).toContain(`/typescript-${target}/-/typescript-${target}-`);
		expect(integrity).toMatch(/^sha512-[\w+/]{86}==$/);
	}
	expect(() => lockedCompiler(lock, "plan9-x64")).toThrow("plan9-x64");
});
