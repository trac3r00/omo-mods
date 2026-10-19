import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = join(import.meta.dir, "..");
const cli = join(root, "dist/bin/omo-mods.js");

function sandbox(downloadCode = 0): { readonly path: string; readonly env: NodeJS.ProcessEnv; [Symbol.dispose](): void } {
	const path = mkdtempSync(join(tmpdir(), "omo-update-cli-"));
	const curl = join(path, "curl");
	writeFileSync(curl, `#!/bin/bash
printf '%s\\n' "$@" > "$UPDATE_TEST_ROOT/curl-args"
if [ ${downloadCode} -ne 0 ]; then exit ${downloadCode}; fi
printf '%s\\n' 'printf "%s\\n" "$OMO_MODS_DIR" "$@" > "$UPDATE_TEST_ROOT/install-args"' 'exit "\${UPDATE_TEST_EXIT:-0}"'
`);
	chmodSync(curl, 0o755);
	return {
		path,
		env: { ...process.env, PATH: `${path}:${process.env.PATH}`, OMO_MODS_DIR: "", UPDATE_TEST_ROOT: path },
		[Symbol.dispose]: () => rmSync(path, { recursive: true, force: true }),
	};
}

test("update runs the downloaded installer with the current checkout and literal arguments", async () => {
	using box = sandbox();
	const env = { ...box.env };
	delete env.OMO_MODS_DIR;
	const args = ["--ref", "release", "--dir", join(box.path, "with spaces; $(false)")];
	await run("node", [cli, "update", ...args], { env, timeout: 10_000 });
	expect(readFileSync(join(box.path, "curl-args"), "utf8").trim().split("\n")).toEqual([
		"-fsSL", "https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.sh",
	]);
	expect(readFileSync(join(box.path, "install-args"), "utf8").trim().split("\n")).toEqual([root, ...args]);
});

test("update preserves the installation directory override and installer exit code", async () => {
	using box = sandbox();
	await expect(run("node", [cli, "update"], {
		env: { ...box.env, OMO_MODS_DIR: join(box.path, "custom"), UPDATE_TEST_EXIT: "7" }, timeout: 10_000,
	})).rejects.toMatchObject({ code: 7 });
	expect(readFileSync(join(box.path, "install-args"), "utf8").trim()).toBe(join(box.path, "custom"));
});

test("update fails when curl cannot download the installer", async () => {
	using box = sandbox(22);
	await expect(run("node", [cli, "update"], { env: box.env, timeout: 10_000 })).rejects.toMatchObject({ code: 22 });
});

test("update help and invalid arguments never fetch the installer", async () => {
	using box = sandbox(99);
	await run("node", [cli, "update", "--help"], { env: box.env, timeout: 10_000 });
	await expect(run("node", [cli, "update", "--uninstall"], { env: box.env, timeout: 10_000 })).rejects.toMatchObject({ code: 2 });
	await expect(run("node", [cli, "update", "--ref"], { env: box.env, timeout: 10_000 })).rejects.toMatchObject({ code: 2 });
});
