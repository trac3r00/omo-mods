import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { UsageStore } from "../src/modules/usage/store.ts";

const engineRoot = realpathSync(join(import.meta.dir, "../.host/senpi"));
const cli = fileURLToPath(new URL("../bin/omo-mods.ts", import.meta.url));

test.each(["anthropic-subscription", "chatgpt-subscription"])("standalone pin/auto/pins preserve credentials and routing for %s", async (provider) => {
	const dir = mkdtempSync(join(tmpdir(), "omo-account-routing-"));
	const accounts = ["a", "b"].map((name, i) => provider === "anthropic-subscription"
		? { name, store: "claude-cli", dirId: String(i + 1).repeat(32) }
		: { name, access: `fixture-access-${name}`, refresh: `fixture-refresh-${name}`, expires: 9999999999999 });
	const credential = { type: "oauth", accounts, pinned: "a", autoPin: "a", accountPriority: ["b", "a"] };
	const other = { type: "api_key", key: "fixture-unrelated-secret" };
	writeFileSync(join(dir, "auth.json"), JSON.stringify({ [provider]: credential, unrelated: other }), { mode: 0o600 });
	const store = new UsageStore(dir);
	store.saveRouting({ pins: { [provider]: { name: "a", setAt: 1 } }, manualOverride: {}, cooled: { [provider]: { a: 123 } } });
	const run = async (...args: string[]) => {
		const child = Bun.spawn([process.execPath, cli, "usage", ...args], {
			env: { ...process.env, OMO_CODING_AGENT_DIR: dir, OMO_MODS_ENGINE_ROOT: engineRoot },
			stdin: "ignore", stdout: "pipe", stderr: "pipe",
		});
		try {
			const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
			return { code, stdout, stderr };
		} finally {
			child.kill();
			await child.exited;
		}
	};
	try {
		const initial = await run("pins", "--json");
		expect(initial.code).toBe(0);
		expect(JSON.parse(initial.stdout)[provider]).toEqual({ pinned: "a", accounts: ["a", "b"] });
		const invalid = await run("pin", provider, "missing");
		expect(invalid.code).toBe(1);
		expect(invalid.stderr).toContain("unknown stored account");
		expect(JSON.parse(readFileSync(join(dir, "auth.json"), "utf8"))[provider]).toEqual(credential);
		const pinned = await run("pin", provider, "b");
		expect(pinned).toMatchObject({ code: 0, stderr: "" });
		const { autoPin: _autoPin, ...manualCredential } = credential;
		expect(JSON.parse(readFileSync(join(dir, "auth.json"), "utf8"))).toEqual({ [provider]: { ...manualCredential, pinned: "b" }, unrelated: other });
		expect(store.routing()).toMatchObject({ pins: {}, manualOverride: { [provider]: { name: "b" } }, cooled: { [provider]: { a: 123 } } });
		const live = await run("pins", "--json");
		expect(JSON.parse(live.stdout)[provider]).toEqual({ pinned: "b", manual: "b", accounts: ["a", "b"] });
		expect(live.stdout).not.toContain("fixture-");
		expect(await run("auto", provider)).toMatchObject({ code: 0, stderr: "" });
		expect(store.routing()).toMatchObject({ pins: {}, manualOverride: {}, cooled: { [provider]: { a: 123 } } });
		expect(JSON.parse((await run("pins", "--json")).stdout)[provider]).toEqual({ accounts: ["a", "b"] });
		expect(JSON.parse(readFileSync(join(dir, "auth.json"), "utf8"))).toEqual({ [provider]: { type: "oauth", accounts, accountPriority: ["b", "a"] }, unrelated: other });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
