import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { hcBin, herdrAppBin } from "../src/shared/herdr-core.ts";
import { panelSource } from "./herdr-panel-source.ts";

test("Herdr finds Windows executables on Path or under the per-user installation", () => {
	const root = mkdtempSync(join(tmpdir(), "herdr-win-"));
	try {
		const bin = join(root, "내 도구");
		mkdirSync(bin);
		for (const name of ["hc.exe", "herdr-app.exe"]) writeFileSync(join(bin, name), "");
		const env = { Path: `${root};"${bin}"`, LOCALAPPDATA: root };
		expect(hcBin(env, "win32")).toBe(join(bin, "hc.exe"));
		expect(herdrAppBin(env, "win32")).toBe(join(bin, "herdr-app.exe"));
		expect(hcBin({ LOCALAPPDATA: root }, "win32")).toBe(join(root, "Programs", "herdr-core", "herdr-core.exe"));
		expect(herdrAppBin({ LOCALAPPDATA: root }, "win32")).toBe(join(root, "Programs", "herdr-app", "herdr-app.exe"));
		expect(hcBin({ ...env, HC_BIN_PATH: "custom" }, "win32")).toBe("custom");
	} finally { rmSync(root, { recursive: true, force: true }); }
});

const panels = ["omo-session/main.js", "omo-plugins/main.js", "omo-agents/main.js", "omo-bots/session.js"];
test("a Windows remote gets a single native request and an uncertain transport never retries", async () => {
	const calls: { cmd: string; args: string[]; on: string }[] = [];
	let failure = "cannot start sh: program not found";
	const { request } = runInNewContext(`${panelSource(panels[0]!)}\n({request})`, {
		View: class {},
		exec: async (cmd: string, args: string[], { on }: { on: string }) => {
			calls.push({ cmd, args, on });
			if (cmd === "sh") throw Error(failure);
			return { code: 0 };
		},
	});
	const body = { action: "paste", text: "한 글 & 'quoted' 🚀" };
	const id = await request("/Users/me/.omo/agent/omo-mods", "desktop", "t7", body);
	expect(calls.map(c => c.cmd)).toEqual(["sh", "bun.exe"]);
	expect(calls[1]?.on).toBe("desktop");
	expect(calls[1]?.args.slice(-3)).toEqual([".omo/agent/omo-mods/dashboard/requests/t7", id, JSON.stringify({ id, ...body })]);
	failure = "connection lost";
	await expect(request("/data", "desktop", "t7", body)).rejects.toThrow("connection lost");
	expect(calls.map(c => c.cmd)).toEqual(["sh", "bun.exe", "sh"]);
});
test.each(panels)("%s writes local Windows requests without sh and strips the viewer's drive for remote requests", async (file) => {
	const source = panelSource(file);
	const writes: unknown[][] = [];
	const host = runInNewContext(`${source}\n({request,relData})`, {
		View: class {}, window: () => ({ platform: "windows" }),
		writeTextFile: async (...args: unknown[]) => { writes.push(args); },
		exec: async () => ({ code: 1, stderr: "sh not found" }),
	});
	const root = "C:\\Users\\한 글\\.omo\\agent\\omo-mods";
	const body = { action: "paste", text: "a & 'b'\n🙂" };
	const id = await host.request(root, null, "t3", body);
	expect(writes).toEqual([[`${root}/dashboard/requests/t3/${id}.json`, JSON.stringify({ id, ...body }), null]]);
	expect(host.relData(root)).toBe(".omo/agent/omo-mods");
});
