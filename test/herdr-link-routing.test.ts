import { expect, test } from "bun:test";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { fileLinkURL } from "../src/modules/herdr/file-links.ts";

const build = await Bun.build({
	entrypoints: [join(import.meta.dir, "../herdr-app/mods/omo-files/link.js")],
	external: ["herdr"], target: "node", format: "cjs",
});
const bundle = await build.outputs[0]!.text();
const source = { machine: "mini", terminal: "mini/t1", pane: "p1", space: "mini/s1", cwd: "/work" };
test.each([true, false])("URL destinations outrank file classification with Files=%s", async panel => {
	const f = fixture(panel);
	const raw = "https://example.org/src/main.ts?x=1#L7";
	await f.handleLink({ link: { kind: "file", raw, path: "/work/main.ts" }, source });
	expect(f.calls).toEqual([["/usr/bin/open", raw]]);
	expect(f.panelOpens).toEqual([]);
	const other = fixture(panel);
	for (const raw of ["mailto:dev@example.org", "obsidian://open?vault=notes", "vscode://file/a.ts"]) {
		expect(await other.handleLink({ link: { kind: "file", raw, path: null }, source })).toBe("pass");
	}
	expect(other.calls).toEqual([]);
	expect(other.panelOpens).toEqual([]);
});
function fixture(panel = false, ssh = false) {
	const calls: string[][] = [];
	const panelOpens: unknown[] = [];
	const host = {
		layoutOptions: () => ({ panel_files: panel }), window: () => ({ platform: "macos" }),
		home: () => "/home/me", appHome: () => "/app", run() {}, notify() {},
		panes: () => [{ terminal: "mini/t1", pane: "p1", program: { key: ssh ? "ssh" : "shell" } }],
		readTextFile: async (path: string) => path.endsWith("spaces.json")
			? JSON.stringify([{ paneId: "t1", workspaceId: "s1", handoffId: "a", runner: "worker", remoteDir: "/job", openedAt: Date.now() }])
			: path.endsWith("config-omo-runner.json") ? JSON.stringify({ runners: [{ name: "worker", host: "worker" }] }) : null,
		setShared: (_: string, data: unknown) => panelOpens.push(data),
		exec: async (cmd: string, args: string[], opts: { on: unknown }) => {
			expect(opts.on).toBeNull();
			calls.push([cmd, ...args]);
			return { code: 0, stdout: "{}", stderr: "" };
		},
	};
	const { handleLink } = runInNewContext(`${bundle}\nmodule.exports`, { module: { exports: {} }, require: () => host });
	const url = (raw: string) => handleLink({ link: { kind: "url", url: raw, raw }, source });
	const request = () => JSON.parse(calls[0]!.at(-1)!);
	return { handleLink, url, calls, request, panelOpens, host };
}

test("remote Files off routes both raw references and actual OSC destinations to their source", async () => {
	for (const link of [{ kind: "file", raw: "A 한.ts:7:2", path: null, line: 7, column: 2 },
		{ kind: "url", raw: fileLinkURL("/work/A 한.ts:7:2") }]) {
		const f = fixture();
		expect(await f.handleLink({ link, source })).toBe("handled");
		expect(f.request()).toMatchObject({ machine: "mini", path: "/work/A 한.ts", line: 7, column: 2 });
		expect(f.panelOpens).toEqual([]);
	}
});

test("remote loopback bypasses the local browser until forwarding succeeds", async () => {
	for (const url of ["http://localhost:3111/x?q=a#b", "https://[::1]:8443", "http://127.0.0.1:4000", "http://127.1:8000"]) {
		const f = fixture(true);
		await f.url(url);
		expect(f.request()).toMatchObject({ machine: "mini", url });
	}
});

test("an SSH pane uses the launch record's cwd and runner rather than the outer panel", async () => {
	const f = fixture(true, true);
	await f.handleLink({ link: { kind: "file", raw: "a.ts", path: "/work/a.ts" }, source });
	expect(f.request()).toMatchObject({ machine: "mini", runner: "worker", path: "/job/a.ts" });
	expect(f.panelOpens).toEqual([]);
});

test("unidentified SSH pane and conflicting machine cannot trigger a local open", async () => {
	const f = fixture(false, true);
	f.host.readTextFile = async () => null;
	await expect(f.url("http://localhost:9000")).rejects.toThrow();
	await expect(f.handleLink({ link: { kind: "file", raw: "/a.txt" }, source: { ...source, machine: "other" } })).rejects.toThrow();
	expect(f.calls).toEqual([]);
});

test("disconnected helper error does not fall through to the same local filename", async () => {
	const f = fixture();
	f.host.exec = async () => ({ code: 1, stderr: "mini disconnected", stdout: "" });
	await expect(f.url("omo-open:///tmp/file.txt")).rejects.toThrow(/mini disconnected/);
	expect(f.panelOpens).toEqual([]);
});

test("local loopback stays local and remote panel requests preserve the clicked coordinates", async () => {
	const f = fixture(true);
	const url = "http://localhost:5173/docs?lang=ko";
	await f.handleLink({ link: { kind: "url", raw: url, url }, source: { machine: null, terminal: "t2" } });
	expect(f.calls).toEqual([["/usr/bin/open", url]]);
	await f.url(fileLinkURL("/tmp/report #1.ts:12:4"));
	expect(f.panelOpens[0]).toMatchObject({ path: "/tmp/report #1.ts", line: 12, column: 4, machine: "mini" });
});

test("links in a runner terminal started without a window still route to that runner", async () => {
	const f = fixture(false, true);
	const read = f.host.readTextFile;
	f.host.readTextFile = async path => path.endsWith("spaces.json")
		? JSON.stringify([{ paneId: "t1", workspaceId: "", handoffId: "a", runner: "worker", remoteDir: "/job", openedAt: Date.now() }]) : read(path);
	expect(await f.url("http://localhost:3111/")).toBe("handled");
	expect(f.request()).toMatchObject({ machine: "mini", runner: "worker" });
});

test("stale runner records and missing remote cwd cannot use the outer host", async () => {
	const ssh = fixture(false, true);
	ssh.host.readTextFile = async () => JSON.stringify([{ workspaceId: "stale", paneId: "t1", runner: "worker", handoffId: "ok", openedAt: Date.now() }]);
	await expect(ssh.url("omo-open:///same.txt")).rejects.toThrow();
	expect(ssh.calls).toEqual([]);
	const f = fixture();
	await expect(f.handleLink({ link: { kind: "file", raw: "relative.txt" }, source: { ...source, cwd: null } })).rejects.toThrow();
	expect(f.calls).toEqual([]);
});

test("a recycled pane cannot identify a different terminal as the clicked origin", async () => {
	const f = fixture(true);
	f.host.panes = () => [{ terminal: "mini/t2", pane: "p1", program: { key: "ssh" } }];
	await expect(f.url("http://localhost:3000")).rejects.toThrow();
	await expect(f.url("omo-open:///work/file.txt")).rejects.toThrow();
	expect(f.calls).toEqual([]);
	expect(f.panelOpens).toEqual([]);
});
