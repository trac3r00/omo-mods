import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { globalNpmPrefix, updateExtension, type UpdateDeps } from "../src/modules/update.ts";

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
		npmUpdate: async (prefix) => { calls.push(`npm ${prefix}`); return { code: 0, output: "" }; },
		reload: async () => { calls.push("reload"); },
		notify: (text, level) => notices.push(`${level}: ${text}`),
	};
}

describe("/ext update", () => {
	test("recognizes npm's global layout and rejects a checkout", () => {
		using box = sandbox();
		const global = join(box.path, "prefix/lib/node_modules/omo-extension");
		const checkout = join(box.path, "Developer/omo-extension");
		mkdirSync(global, { recursive: true });
		mkdirSync(join(checkout, ".git"), { recursive: true });
		writeFileSync(join(checkout, "package.json"), "{}");
		expect(globalNpmPrefix(global)).toBe(join(box.path, "prefix"));
		expect(globalNpmPrefix(checkout)).toBeUndefined();
	});

	test("rejects bun, pnpm and linked layouts so npm is never pointed at the wrong prefix", () => {
		using box = sandbox();
		const bun = join(box.path, ".bun/install/global/node_modules/omo-extension");
		const pnpm = join(box.path, "pnpm/global/5/.pnpm/omo-extension@0.3.0/node_modules/omo-extension");
		const linked = join(box.path, "prefix/lib/node_modules/omo-extension");
		for (const root of [bun, pnpm]) mkdirSync(root, { recursive: true });
		mkdirSync(join(linked, ".git"), { recursive: true });
		expect([bun, pnpm, linked].map(globalNpmPrefix)).toEqual([undefined, undefined, undefined]);
	});

	test("reloads without npm and says why when the layout is not npm's", async () => {
		using box = sandbox();
		const root = join(box.path, ".bun/install/global/node_modules/omo-extension");
		mkdirSync(root, { recursive: true });
		const d = deps(root, ["0.3.0"]);
		await updateExtension(d);
		expect(d.calls).toEqual(["reload"]);
		expect(d.notices[0]).toContain("not an npm global install");
	});

	test("updates the global install, reports the version change, then reloads", async () => {
		using box = sandbox();
		const root = join(box.path, "prefix/lib/node_modules/omo-extension");
		mkdirSync(root, { recursive: true });
		const d = deps(root, ["0.3.0", "0.3.1"]);
		await updateExtension(d);
		expect(d.calls).toEqual([`npm ${join(box.path, "prefix")}`, "reload"]);
		expect(d.notices).toEqual(["info: omo-extension 0.3.0 -> 0.3.1; reloading"]);
	});

	test("does not reload when npm update fails", async () => {
		using box = sandbox();
		const root = join(box.path, "prefix/lib/node_modules/omo-extension");
		mkdirSync(root, { recursive: true });
		const d = deps(root, ["0.3.0"]);
		d.npmUpdate = async () => ({ code: 1, output: "npm ERR! network" });
		await updateExtension(d);
		expect(d.calls).toEqual([]);
		expect(d.notices[0]).toMatch(/^error: npm update -g omo-extension exited with 1; nothing was reloaded/);
	});

	test("reloads a checkout without touching npm", async () => {
		using box = sandbox();
		const root = join(box.path, "Developer/omo-extension");
		mkdirSync(join(root, ".git"), { recursive: true });
		const d = deps(root, ["0.3.0"]);
		await updateExtension(d);
		expect(d.calls).toEqual(["reload"]);
		expect(d.notices[0]).toContain("not an npm global install");
	});
});
