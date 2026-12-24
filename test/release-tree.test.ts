import { expect, onTestFinished, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");

function fixture(mode: "stale" | "source-only" | "mismatch") {
	const home = mkdtempSync(join(tmpdir(), "release-tree-"));
	onTestFinished(() => rmSync(home, { recursive: true, force: true }));
	const repo = join(home, "source");
	const output = join(home, "release tree");
	const env = { HOME: home, PATH: process.env.PATH, GIT_MASTER: "1", GIT_CONFIG_NOSYSTEM: "1", npm_config_offline: "true", GOMAXPROCS: "2" };
	const git = (...args: string[]) => execFileSync("git", ["--git-dir=.git", "--work-tree=.", ...args], { cwd: repo, env });
	mkdirSync(repo);
	git("init", "-q");
	const put = (path: string, contents: string) => {
		mkdirSync(dirname(join(repo, path)), { recursive: true });
		writeFileSync(join(repo, path), contents);
	};
	// Compile a tiny package with the real build config, not the entire application a second time in CI.
	put("package.json", JSON.stringify({
		name: "omo-mods", version: "1.2.3", type: "module", scripts: { build: "tsc -p tsconfig.build.json" },
		bin: { "omo-mods": "./dist/bin/omo-mods.js" }, pi: { extensions: ["./src/index.ts"] },
	}));
	put("tsconfig.json", JSON.stringify({ compilerOptions: { module: "NodeNext", types: [] } }));
	put("bin/omo-mods.ts", 'import { version } from "../src/index.ts"; console.log("omo-mods", version);');
	put("src/index.ts", `export const version: string = "${mode === "mismatch" ? "0.0.0" : "1.2.3"}";`);
	put("skills/example/SKILL.md", "fixture skill");
	put("herdr-app/layouts/example.json", "{}");
	for (const name of ["tsconfig.build.json", "bun.lock", "install.sh", "install.ps1"]) copyFileSync(join(root, name), join(repo, name));
	for (const name of ["LICENSE", "THIRD-PARTY-NOTICES.md", "README.md", "CHANGELOG.md"]) put(name, name);
	mkdirSync(join(repo, "scripts"));
	copyFileSync(join(root, "scripts/release-tree.mjs"), join(repo, "scripts/release-tree.mjs"));
	if (mode === "stale") {
		put("dist/bin/omo-mods.js", "throw new Error('stale');");
		put("dist/obsolete", "obsolete");
	}
	git("add", "--", ...readdirSync(repo).filter((name) => name !== ".git"));
	git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "snapshot");
	symlinkSync(join(root, "node_modules"), join(repo, "node_modules"), "junction");
	mkdirSync(join(repo, ".host"));
	const build = () => spawnSync("node", ["scripts/release-tree.mjs", output], { cwd: repo, env, encoding: "utf8", timeout: 25_000 });
	return { home, repo, output, env, git, put, build };
}

test.each(["source-only", "stale"] as const)("the %s snapshot produces a working CLI without local changes or old output", (mode) => {
	const { repo, output, env, git, put, build } = fixture(mode);
	put("src/local.json", "private");
	put("skills/example/.env", "private");
	put("bin/omo-mods.ts", "throw new Error('staged');");
	git("add", "bin/omo-mods.ts");
	put("package.json", "{}");

	const result = build();
	expect(result.status, result.stdout + result.stderr).toBe(0);
	const cli = join(output, "dist/bin/omo-mods.js");
	expect(execFileSync("node", [cli, "--version"], { env, encoding: "utf8" })).toBe("omo-mods 1.2.3\n");
	for (const path of ["src/index.ts", "skills/example/SKILL.md", "herdr-app/layouts/example.json", "install.sh", "install.ps1", "bun.lock"]) {
		expect(readFileSync(join(output, path))).toEqual(readFileSync(join(repo, path)));
	}
	for (const path of [".git", ".host", "node_modules", "scripts", "dist/obsolete", "src/local.json", "dist/src/local.json", "skills/example/.env"]) {
		expect(existsSync(join(output, path)), path).toBe(false);
	}
	if (mode === "stale") expect(readFileSync(join(repo, "dist/bin/omo-mods.js"), "utf8")).toBe("throw new Error('stale');");
	else expect(existsSync(join(repo, "dist"))).toBe(false);
}, 30_000);

test("a mismatched CLI leaves no partial release or scratch tree", () => {
	const { home, output, build } = fixture("mismatch");
	const result = build();
	expect(result.status).toBe(1);
	expect(result.stderr).toContain("CLI version does not match");
	expect(existsSync(output)).toBe(false);
	expect(readdirSync(home).filter((name) => name.startsWith(".omo-mods-build-"))).toEqual([]);
}, 30_000);

test("the builder refuses an output link to the developer checkout", () => {
	const { repo, output, build } = fixture("source-only");
	symlinkSync(repo, output, "junction");
	expect(build().stderr).toContain("destination already exists");
	expect(existsSync(join(output, ".git"))).toBe(true);
}, 30_000);
