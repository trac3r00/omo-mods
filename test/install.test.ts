import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const installer = join(import.meta.dir, "..", "install.sh");

function sandbox(suffix = "") {
	const path = mkdtempSync(join(tmpdir(), `omo-install-${suffix}`));
	const tools = join(path, "fake tools");
	const origin = join(path, "origin");
	const checkout = join(path, "installed checkout");
	const bin = join(path, "bin");
	mkdirSync(tools);
	mkdirSync(join(path, "home"));
	const env = {
		HOME: join(path, "home"),
		PATH: `${tools}:/usr/bin:/bin`,
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_MASTER: "1",
		GIT_AUTHOR_NAME: "Installer Test",
		GIT_AUTHOR_EMAIL: "installer@example.invalid",
		GIT_COMMITTER_NAME: "Installer Test",
		GIT_COMMITTER_EMAIL: "installer@example.invalid",
		GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z",
		GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z",
		GIT_ALLOW_PROTOCOL: "file",
		GIT_TERMINAL_PROMPT: "0",
		OMO_MODS_DIR: checkout,
		OMO_MODS_REPO: origin,
		OMO_MODS_REF: "main",
		OMO_MODS_BIN_DIR: bin,
		INSTALL_TEST_ROOT: path,
	};
	const executable = (name: string, source: string) => {
		writeFileSync(join(tools, name), `#!/bin/sh\nset -eu\n${source}\n`);
		chmodSync(join(tools, name), 0o755);
	};
	executable("omo", 'printf "%s\\n" "$@" >> "$INSTALL_TEST_ROOT/omo-args"');
	executable("node", 'if [ "${1:-}" = "-p" ]; then echo 24; exit; fi\nexec /bin/sh "$@"');
	executable("bun", 'if [ "${1:-}" = install ]; then printf "%s\\n" "$@" >> "$INSTALL_TEST_ROOT/package-args"; else exec /bin/sh "$@"; fi');
	executable("npm", 'printf "%s\\n" "$@" >> "$INSTALL_TEST_ROOT/package-args"');
	const git = async (cwd: string, ...args: string[]) =>
		(await run("/usr/bin/git", ["-C", cwd, ...args], { env, timeout: 10_000 })).stdout.trim();
	return {
		path, tools, origin, checkout, bin, env, git,
		async init() {
			mkdirSync(origin);
			await git(origin, "init", "--initial-branch=main");
			mkdirSync(join(origin, "dist/bin"), { recursive: true });
			writeFileSync(join(origin, "dist/bin/omo-mods.js"), `printf '%s\\n' "$@" > "$INSTALL_TEST_ROOT/cli-args"\n"$INSTALL_TEST_ROOT/fake tools/omo" install "$OMO_MODS_DIR"\n`);
			writeFileSync(join(origin, "content"), "initial\n");
			writeFileSync(join(origin, "notes"), "notes\n");
			await git(origin, "add", "dist/bin/omo-mods.js", "content", "notes");
			await git(origin, "commit", "-m", "initial");
			await git(origin, "tag", "v1");
		},
		async clone(ref = "main") {
			await git(path, "clone", "--quiet", "--branch", ref, origin, checkout);
		},
		async advance() {
			writeFileSync(join(origin, "content"), "updated\n");
			await git(origin, "commit", "-am", "update");
			return git(origin, "rev-parse", "HEAD");
		},
		install(...args: string[]) {
			return run("/bin/bash", [installer, ...args], { env, cwd: path, timeout: 10_000 });
		},
		[Symbol.dispose]() {
			rmSync(path, { recursive: true, force: true });
		},
	};
}

test("fresh installation clones locally and runs setup through the wrapper", async () => {
	using box = sandbox();
	await box.init();
	await box.install();
	expect(await box.git(box.checkout, "rev-parse", "HEAD")).toBe(await box.git(box.origin, "rev-parse", "HEAD"));
	expect(readFileSync(join(box.path, "cli-args"), "utf8").trim().split("\n")).toEqual(["setup", "--replace"]);
	expect(readFileSync(join(box.path, "omo-args"), "utf8").trim().split("\n")).toEqual(["install", box.checkout]);
	expect(readFileSync(join(box.path, "package-args"), "utf8").trim().split("\n")).toEqual(["install", "--production", "--frozen-lockfile", "--registry", "https://registry.npmjs.org/"]);
});

test("linked worktree updates despite its .git file", async () => {
	using box = sandbox();
	await box.init();
	await box.git(box.origin, "worktree", "add", "-b", "installed", box.checkout, "main");
	await box.git(box.checkout, "remote", "add", "origin", box.origin);
	const expected = await box.advance();
	await box.git(box.origin, "branch", "installed-release");
	await box.install("--ref", "installed-release");
	expect(await box.git(box.checkout, "rev-parse", "HEAD")).toBe(expected);
});

test("release tag updates stay detached and never require pull", async () => {
	using box = sandbox();
	await box.init();
	await box.clone("v1");
	await box.install("--ref", "v1");
	const expected = await box.advance();
	await box.git(box.origin, "tag", "v2");
	await box.install("--ref", "v2");
	expect(await box.git(box.checkout, "rev-parse", "HEAD")).toBe(expected);
	await expect(box.git(box.checkout, "symbolic-ref", "-q", "HEAD")).rejects.toMatchObject({ code: 1 });
});

test("branches fast-forward without an upstream", async () => {
	using box = sandbox();
	await box.init();
	await box.clone();
	await box.git(box.checkout, "branch", "--unset-upstream");
	const expected = await box.advance();
	await box.install();
	expect(await box.git(box.checkout, "rev-parse", "HEAD")).toBe(expected);
});

test("branch updates use the requested origin ref instead of a configured upstream", async () => {
	using box = sandbox();
	await box.init();
	await box.git(box.origin, "branch", "other");
	await box.clone();
	await box.git(box.checkout, "branch", "--set-upstream-to=origin/other");
	const expected = await box.advance();
	await box.install();
	expect(await box.git(box.checkout, "rev-parse", "HEAD")).toBe(expected);
});

test("explicit branch fetch works with a narrow clone refspec", async () => {
	using box = sandbox();
	await box.init();
	await box.clone("v1");
	await box.git(box.checkout, "config", "remote.origin.fetch", "+refs/heads/other:refs/remotes/origin/other");
	await box.advance();
	await box.git(box.origin, "branch", "release");
	await box.install("--ref", "release");
	expect(await box.git(box.checkout, "symbolic-ref", "--short", "HEAD")).toBe("release");
	expect(await box.git(box.checkout, "rev-parse", "HEAD")).toBe(await box.git(box.origin, "rev-parse", "release"));
});

test("nonconflicting tracked and untracked user changes survive a fast-forward", async () => {
	using box = sandbox();
	await box.init();
	await box.clone();
	writeFileSync(join(box.checkout, "notes"), "user notes\n");
	writeFileSync(join(box.checkout, "untracked"), "user file\n");
	await box.advance();
	await box.install();
	expect(readFileSync(join(box.checkout, "notes"), "utf8")).toBe("user notes\n");
	expect(readFileSync(join(box.checkout, "untracked"), "utf8")).toBe("user file\n");
	expect(readFileSync(join(box.checkout, "content"), "utf8")).toBe("updated\n");
});

test("conflicting local edits are refused without changing HEAD or user content", async () => {
	using box = sandbox();
	await box.init();
	await box.clone();
	const before = await box.git(box.checkout, "rev-parse", "HEAD");
	writeFileSync(join(box.checkout, "content"), "user content\n");
	await box.advance();
	await expect(box.install()).rejects.toMatchObject({ code: 1 });
	expect(await box.git(box.checkout, "rev-parse", "HEAD")).toBe(before);
	expect(readFileSync(join(box.checkout, "content"), "utf8")).toBe("user content\n");
	expect(existsSync(join(box.path, "package-args"))).toBe(false);
});

test("divergent branch commits are refused without resetting user history", async () => {
	using box = sandbox();
	await box.init();
	await box.clone();
	writeFileSync(join(box.checkout, "notes"), "user commit\n");
	await box.git(box.checkout, "commit", "-am", "local");
	const before = await box.git(box.checkout, "rev-parse", "HEAD");
	await box.advance();
	await expect(box.install()).rejects.toMatchObject({ code: 1 });
	expect(await box.git(box.checkout, "rev-parse", "HEAD")).toBe(before);
	expect(readFileSync(join(box.checkout, "notes"), "utf8")).toBe("user commit\n");
	expect(existsSync(join(box.path, "package-args"))).toBe(false);
});

test("untracked files that would be overwritten block the update", async () => {
	using box = sandbox();
	await box.init();
	await box.clone();
	writeFileSync(join(box.checkout, "new-file"), "user file\n");
	writeFileSync(join(box.origin, "new-file"), "release file\n");
	await box.git(box.origin, "add", "new-file");
	await box.git(box.origin, "commit", "-m", "new file");
	const before = await box.git(box.checkout, "rev-parse", "HEAD");
	await expect(box.install()).rejects.toMatchObject({ code: 1 });
	expect(await box.git(box.checkout, "rev-parse", "HEAD")).toBe(before);
	expect(readFileSync(join(box.checkout, "new-file"), "utf8")).toBe("user file\n");
});

test("deleted origin branches cannot silently update from stale tracking refs", async () => {
	using box = sandbox();
	await box.init();
	await box.git(box.origin, "branch", "release");
	await box.clone("release");
	await box.git(box.origin, "branch", "-d", "release");
	const before = await box.git(box.checkout, "rev-parse", "HEAD");
	await expect(box.install("--ref", "release")).rejects.toMatchObject({ code: 128 });
	expect(await box.git(box.checkout, "rev-parse", "HEAD")).toBe(before);
	expect(existsSync(join(box.path, "package-args"))).toBe(false);
});

test("wrapper retains a runtime path containing spaces when PATH later changes", async () => {
	using box = sandbox();
	await box.init();
	await box.install();
	await run(join(box.bin, "omo-mods"), ["status", "literal argument"], {
		env: { ...box.env, PATH: "/usr/bin:/bin" }, timeout: 10_000,
	});
	expect(readFileSync(join(box.path, "cli-args"), "utf8").trim().split("\n")).toEqual(["status", "literal argument"]);
});

test("Bun fallback retains its quoted runtime path", async () => {
	using box = sandbox();
	await box.init();
	writeFileSync(join(box.tools, "node"), "#!/bin/sh\necho 22\n");
	await box.install();
	await run(join(box.bin, "omo-mods"), ["status"], {
		env: { ...box.env, PATH: "/usr/bin:/bin" }, timeout: 10_000,
	});
	expect(readFileSync(join(box.path, "cli-args"), "utf8").trim()).toBe("status");
});

test("wrapper treats shell metacharacters in installation paths literally", async () => {
	using box = sandbox("$literal\"' ");
	await box.init();
	await box.install();
	await run(join(box.bin, "omo-mods"), ["status", "$literal"], {
		env: { ...box.env, PATH: "/usr/bin:/bin" }, timeout: 10_000,
	});
	expect(readFileSync(join(box.path, "cli-args"), "utf8").trim().split("\n")).toEqual(["status", "$literal"]);
});

for (const flag of ["--ref", "--dir", "--repo"]) {
	for (const values of [[], [""], ["--uninstall"], ["-h"]]) {
		test(`${flag} rejects missing values ${JSON.stringify(values)} with usage exit 2`, async () => {
			using box = sandbox();
			await expect(box.install(flag, ...values)).rejects.toMatchObject({ code: 2 });
			expect(existsSync(box.checkout)).toBe(false);
			expect(existsSync(join(box.path, "omo-args"))).toBe(false);
		});
	}
}
