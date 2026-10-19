import { describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitUpdateCheckout, isGitCheckout, updateExtension, type UpdateDeps } from "../src/modules/update.ts";

function sandbox(): { readonly path: string; [Symbol.dispose](): void } {
	const path = mkdtempSync(join(tmpdir(), "omo-update-"));
	return { path, [Symbol.dispose]: () => rmSync(path, { recursive: true, force: true }) };
}
function deps(root: string, versions: string[]): UpdateDeps & { calls: string[]; notices: string[] } {
	const calls: string[] = [];
	const notices: string[] = [];
	return {
		calls, notices, root,
		version: () => versions.shift() ?? "?",
		gitUpdate: async (dir) => { calls.push(`git ${dir}`); return { code: 0, output: "" }; },
		reload: async () => { calls.push("reload"); },
		notify: (text, level) => notices.push(`${level}: ${text}`),
	};
}
function checkout(base: string): string {
	const root = join(base, ".omo/mods/omo-mods");
	mkdirSync(join(root, ".git"), { recursive: true });
	return root;
}

describe("/mods update", () => {
	test("downloads the GitHub installer and passes the checkout as one argument", async () => {
		const root = "/a path/with 'quotes' and $(exit 99)";
		const result = await gitUpdateCheckout(root, async (command, args, options) => {
			expect(command).toBe("bash");
			const [flag, script, ...rest] = args;
			if (!flag || !script) throw new Error("missing shell invocation");
			return promisify(execFile)(command, [flag,
				`gh() { return 1; }
				curl() {
					[ "$5" = "120" ] && [ "$6" = "https://raw.githubusercontent.com/trac3r00/omo-mods/main/install.sh" ] || return 2
					printf '%s\\n' 'printf "%s\\n" "$@"'
				}
				${script}`, ...rest], options);
		});
		expect(result).toEqual({ code: 0, output: `--dir\n${root}\n` });
	});

	test("does not execute a partial installer when curl fails", async () => {
		const result = await gitUpdateCheckout("/unused", async (command, args, options) => {
			const [flag, script, ...rest] = args;
			if (!flag || !script) throw new Error("missing shell invocation");
			return promisify(execFile)(command, [flag,
				`gh() { return 1; }\ncurl() { printf '%s\\n' 'echo EXECUTED'; return 22; }\n${script}`, ...rest], options);
		});
		expect(result.code).toBe(22);
		expect(result.output).not.toContain("EXECUTED");
	});

	test("authenticates curl using the signed-in GitHub credential", async () => {
		const result = await gitUpdateCheckout("/mods", async (command, args, options) => {
			const [flag, script, ...rest] = args;
			if (!flag || !script) throw new Error("missing shell invocation");
			return promisify(execFile)(command, [flag,
				`gh() { printf '%s' fixture-token; }
				curl() {
					[ "$6" = "-H" ] && [ "$7" = "Authorization: Bearer fixture-token" ] || return 2
					printf '%s\\n' 'printf "%s\\n" "$@"'
				}
				${script}`, ...rest], options);
		});
		expect(result).toEqual({ code: 0, output: "--dir\n/mods\n" });
	});

	test("only a git checkout is updated in place", () => {
		using box = sandbox();
		const plain = join(box.path, "plain");
		mkdirSync(plain, { recursive: true });
		expect(isGitCheckout(checkout(box.path))).toBe(true);
		expect(isGitCheckout(plain)).toBe(false);
	});

	test("updates the checkout, reports the version change, then reloads", async () => {
		using box = sandbox();
		const root = checkout(box.path);
		const d = deps(root, ["0.8.1", "0.9.0"]);
		await updateExtension(d);
		expect(d.calls).toEqual([`git ${root}`, "reload"]);
		expect(d.notices).toEqual(["info: omo-mods 0.8.1 -> 0.9.0; reloading"]);
	});

	test("does not reload when the update fails", async () => {
		using box = sandbox();
		const d = deps(checkout(box.path), ["0.8.1"]);
		d.gitUpdate = async () => ({ code: 1, output: "fatal: Not possible to fast-forward" });
		await updateExtension(d);
		expect(d.calls).toEqual([]);
		expect(d.notices[0]).toMatch(/^error: Updating .* failed \(exit 1\); nothing was reloaded/);
	});

	test("reloads anything that is not a checkout and points at install.sh", async () => {
		using box = sandbox();
		const root = join(box.path, "copy");
		mkdirSync(root, { recursive: true });
		const d = deps(root, ["0.8.1"]);
		await updateExtension(d);
		expect(d.calls).toEqual(["reload"]);
		expect(d.notices[0]).toContain("run install.sh again");
	});
});
