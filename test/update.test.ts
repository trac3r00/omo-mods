import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isGitCheckout, updateExtension, type UpdateDeps } from "../src/modules/update.ts";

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
