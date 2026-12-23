import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { appProbe } from "../src/modules/bots/adapters.ts";
import { parsePowerSupplies, parseWindowsPower } from "../src/modules/control/laptop.ts";
import { FileLinker } from "../src/modules/herdr/file-links.ts";
import { linkHandlerCommand, scriptHandler } from "../src/modules/herdr/link-handler.ts";
import { tokenStore } from "../src/modules/messaging/keychain.ts";
import { isOmoProgram, parseCgroup } from "../src/modules/repair/upgrade.ts";
import { notifyCommand } from "../src/shared/desktop-notify.ts";
import { expectMode, posixTest, windows } from "./platform.ts";

const root = join(import.meta.dir, "..");
const { linkedFile, openInFiles } = await import(join(root, "herdr-app/tools/omo-open.mjs"));
const { secretStore } = await import(join(root, "skills/vaultwarden/scripts/secret-store.mjs"));
type Ran = { code: number; stdout: string; stderr: string };

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function scratch(): string {
	const root = mkdtempSync(join(tmpdir(), "omo-platform-"));
	roots.push(root);
	return root;
}
const noKeyring = async (): Promise<Ran> => ({ code: 127, stdout: "", stderr: "not installed" });

test.skipIf(process.platform === "darwin")("a chat token reads back here, is not readable in its file, and is gone after logout", async () => {
	const dir = scratch();
	const tokens = tokenStore(dir);
	expect(await tokens.get("slack")).toBeUndefined();
	const kept = await tokens.set("slack", "xoxp-fixture-1");
	await tokens.set("slack", "xoxp-fixture-2");
	expect(await tokenStore(dir).get("slack")).toBe("xoxp-fixture-2");
	expect(await tokens.get("discord")).toBeUndefined();
	const folder = join(dir, "messaging", "tokens");
	for (const name of existsSync(folder) ? readdirSync(folder) : []) {
		expect(readFileSync(join(folder, name), "utf8")).not.toContain("xoxp-fixture");
		expectMode(join(folder, name), 0o600);
	}
	expect(kept).toMatch(windows ? /encrypted/ : /keyring|only your account/);
	await tokens.remove("slack");
	expect(await tokens.get("slack")).toBeUndefined();
	expect(existsSync(folder) ? readdirSync(folder) : []).toEqual([]);
}, 60_000);

posixTest("without a keyring a secret lands in a private file; with one it leaves the file", async () => {
	const dir = scratch();
	const file = secretStore({ service: "s", dir, platform: "linux", run: noKeyring });
	expect(await file.set("a", "pässword\n")).toContain("only your account");
	expectMode(join(dir, readdirSync(dir)[0] ?? ""), 0o600);
	expect(await file.get("a")).toBe("pässword\n");
	const seen: string[][] = [];
	let kept = "";
	const keyring = secretStore({ service: "s", dir, platform: "linux", run: async (command: string, args: string[], input: string): Promise<Ran> => {
		seen.push([command, ...args]);
		if (args[0] === "store") kept = input;
		return { code: 0, stdout: args[0] === "lookup" ? kept : "", stderr: "" };
	} });
	expect(await keyring.set("a", "newer")).toContain("keyring");
	expect(readdirSync(dir).filter((name) => name.endsWith(".secret"))).toEqual([]);
	expect(await keyring.get("a")).toBe("newer");
	expect(await keyring.has("a")).toBe(true);
	const locked = secretStore({ service: "s", dir, platform: "linux", run: async (): Promise<Ran> => ({ code: 1, stdout: "", stderr: "locked" }) });
	await expect(locked.get("a")).rejects.toThrow("locked");
	await expect(locked.remove("a")).rejects.toThrow("locked");
	await expect(locked.set("a", "changed while locked")).rejects.toThrow("locked");
	expect(readdirSync(dir).filter((name) => name.endsWith(".secret"))).toEqual([]);
	expect(await locked.get("never stored")).toBeUndefined();
	expect(await keyring.get("a")).toBe("newer");
	await keyring.remove("a");
	expect(await locked.get("a")).toBeUndefined();
	expect(JSON.stringify(seen)).not.toContain("newer");
});

test("a Windows secret that cannot be decrypted is an error, never a missing login", async () => {
	const dir = scratch();
	const run = async (_command: string, args: string[], input: string): Promise<Ran> => args.join(" ").includes("Unprotect") ? { code: 1, stdout: "", stderr: "Key not valid" } : { code: 0, stdout: input, stderr: "" };
	const store = secretStore({ service: "s", dir, platform: "win32", run });
	expect(await store.get("a")).toBeUndefined();
	await store.set("a", "value");
	await expect(store.get("a")).rejects.toThrow("Key not valid");
});

test("battery state: a laptop on battery, one plugged in, a desktop, and a mouse that reports its own battery", () => {
	const battery = { type: "Battery", status: "Discharging", capacity: "42" };
	expect(parsePowerSupplies([battery, { type: "Mains", online: "0" }])).toEqual({ onBattery: true, percent: 42 });
	expect(parsePowerSupplies([battery, { type: "USB", online: "1" }])).toEqual({ onBattery: false, percent: 42 });
	expect(parsePowerSupplies([{ ...battery, scope: "Device" }])).toBeUndefined();
	expect(parsePowerSupplies([])).toBeUndefined();
	expect(parseWindowsPower("Offline 0 0.42\r\n")).toEqual({ onBattery: true, percent: 42 });
	expect(parseWindowsPower("Offline 2 0,05")).toEqual({ onBattery: true, percent: 5 });
	expect(parseWindowsPower("Online 8 1")).toEqual({ onBattery: false, percent: 100 });
	expect(parseWindowsPower("Online 128 1")).toBeUndefined();
	expect(parseWindowsPower("Unknown 255 2.55")).toBeUndefined();
	expect(parseWindowsPower("")).toBeUndefined();
});

test("notification text never becomes code, and a computer without a notifier gets none", () => {
	const hostile = `a" & (do shell script "x") '; exit`;
	const toast = notifyCommand(hostile, "본문", "win32", {});
	expect(toast?.command).toBe("powershell.exe");
	expect(toast?.args.map((arg) => Buffer.from(arg, "base64").toString("utf16le")).join()).not.toContain("shell script");
	expect(Buffer.from(toast?.env?.OMO_NOTIFY_BODY ?? "", "base64").toString()).toBe("본문");
	expect(notifyCommand(hostile, "b", "darwin", {})?.args[1]).toBe(`display notification "b" with title "a\\" & (do shell script \\"x\\") '; exit"`);
	expect(notifyCommand("t", "b", "linux", { PATH: scratch() })).toBeUndefined();
});

posixTest("Linux notifications use the desktop's notifier, and WSL without one asks Windows", () => {
	const dir = scratch();
	writeFileSync(join(dir, "powershell.exe"), "", { mode: 0o755 });
	const wsl = notifyCommand("t", "b", "linux", { PATH: dir, WSL_DISTRO_NAME: "Ubuntu", WSLENV: "A/p" });
	expect(wsl?.command).toBe("powershell.exe");
	expect(wsl?.env?.WSLENV).toBe("A/p:OMO_NOTIFY_TITLE:OMO_NOTIFY_BODY");
	writeFileSync(join(dir, "notify-send"), "", { mode: 0o755 });
	expect(notifyCommand("-t", "b", "linux", { PATH: dir, WSL_DISTRO_NAME: "Ubuntu" })).toEqual({ command: "notify-send", args: ["--app-name=OmO", "--", "-t", "b"] });
});

test("a file link opens only a local absolute path, on the Files panel", () => {
	expect(linkedFile("omo-open:///tmp/a%20b%23.ts:12", "linux")).toBe("/tmp/a b#.ts:12");
	expect(linkedFile("omo-open:///C:/work/%ED%95%9C.ts:3", "win32")).toBe("C:/work/한.ts:3");
	for (const url of ["", "https:///tmp/a", "omo-open://host/tmp/a", "omo-open:///a?b", "omo-open:///a#b", "omo-open:///a%0Ab"]) expect(() => linkedFile(url, "linux")).toThrow();
	for (const url of ["omo-open:////server/share/a", "omo-open:///tmp/a", "omo-open:///%5C%5Cserver%5Cshare"]) expect(() => linkedFile(url, "win32")).toThrow("local drive");
	const calls: string[][] = [];
	openInFiles("/tmp/a.ts:1", (args: string[]) => { calls.push(args); });
	expect(calls.map((args) => args[1])).toEqual(["layout.select", "layout.show", "omo-files.open:/tmp/a.ts:1"]);
});

test("Windows registers the link handler for this user, reports it, and leaves another program's handler alone", async () => {
	const values = new Map<string, string>();
	const reg = async (file: string, args: string[]): Promise<string> => {
		expect(file).toBe("reg.exe");
		const [verb, key = ""] = args;
		if (verb === "add") values.set(`${key}|${args[args.indexOf("/v") + 1] === "URL Protocol" ? "URL Protocol" : ""}`, args[args.indexOf("/d") + 1] ?? "");
		if (verb === "delete") values.clear();
		if (verb === "query" && !values.has(`${key}|`)) throw new Error("not found");
		return values.get(`${key}|`) ?? "";
	};
	const dir = scratch();
	const options = { source: join(dir, "source.mjs"), target: join(dir, "state", "omo-open.mjs"), run: reg, platform: "win32" as const, out: () => {} };
	writeFileSync(options.source, "handler");
	expect(await linkHandlerCommand(["status"], options)).toBe(1);
	expect(await linkHandlerCommand(["install"], options)).toBe(0);
	expect(readFileSync(options.target, "utf8")).toBe("handler");
	expect([...values.keys()].filter((key) => key.endsWith("URL Protocol"))).toHaveLength(1);
	expect([...values.values()].some((value) => value.includes(`"${options.target}" "%1"`))).toBe(true);
	expect(await linkHandlerCommand(["uninstall"], options)).toBe(0);
	expect(values.size).toBe(0);
	expect(existsSync(options.target)).toBe(false);
	await scriptHandler("win32", "C:\\other.mjs", reg, () => "node").register();
	expect(await linkHandlerCommand(["uninstall"], options)).toBe(0);
	expect(values.size).toBeGreaterThan(0);
});

posixTest("Linux registers a desktop entry through xdg-mime and removes it when registration fails", async () => {
	const data = scratch();
	const script = join(data, "a $b", "omo-open.mjs");
	let chosen = "";
	const mime = async (_file: string, args: string[]): Promise<string> => { if (args[0] === "default") chosen = args[1] ?? ""; return args[0] === "query" ? chosen : ""; };
	const handler = scriptHandler("linux", script, mime, () => "/usr/bin/node", data);
	expect(await handler.selected()).toBe(false);
	await handler.register();
	expect(await handler.selected()).toBe(true);
	const entry = join(data, "applications", "omo-mods-open.desktop");
	expect(readFileSync(entry, "utf8")).toContain(`Exec="/usr/bin/node" "${script.replace("$", "\\\\$")}" %u`);
	await handler.unregister();
	expect(existsSync(entry)).toBe(false);
	const missing = scriptHandler("linux", script, async () => { throw new Error("spawn xdg-mime ENOENT"); }, () => "/usr/bin/node", data);
	await expect(missing.register()).rejects.toThrow("xdg-utils");
	expect(existsSync(entry)).toBe(false);
});

test("a bot's app is found by its program name on Windows and Linux and by its bundle on macOS", () => {
	expect(appProbe("win32", "C:\\Apps\\Hermes.exe", "")).toEqual(["tasklist.exe", ["/FI", "IMAGENAME eq Hermes.exe", "/FO", "CSV", "/NH"]]);
	expect(appProbe("linux", "/opt/a.b", "")).toEqual(["pgrep", ["-ix", "--", "a\\.b"]]);
	expect(appProbe("darwin", "Hermes", "Hermes.app/Contents/MacOS")).toEqual(["/usr/bin/pgrep", ["-f", "Hermes.app/Contents/MacOS"]]);
});

test("a unit is stopped only when OmO is its main program, not when an editor started OmO", () => {
	for (const argv of [["/usr/local/bin/omo", "host"], ["node", "/usr/lib/node_modules/omo-ai/bin/omo.js"], ["/home/u/.bun/bin/bun", "/home/u/.bun/bin/omo"]]) expect(isOmoProgram(argv)).toBe(true);
	for (const argv of [["/usr/bin/code", "omo"], ["node", "/work/app-server/omo.js"], ["bash", "-c", "omo"], []]) expect(isOmoProgram(argv)).toBe(false);
});

test("only the user's own systemd service is paused for an upgrade", () => {
	expect(parseCgroup("0::/user.slice/user-1000.slice/user@1000.service/app.slice/omo-host.service\n")).toEqual({ unit: "omo-host.service", own: true });
	expect(parseCgroup("0::/system.slice/omo.service\n")).toEqual({ unit: "omo.service", own: false });
	expect(parseCgroup("0::/user.slice/user-1000.slice/user@1000.service/app.slice/tab.scope\n")).toBeUndefined();
	expect(parseCgroup("0::/\n")).toBeUndefined();
});

test("file links are made from the path style the platform writes", () => {
	const dir = scratch();
	mkdirSync(join(dir, "src"));
	writeFileSync(join(dir, "src", "a.ts"), "");
	const written = windows ? "src\\a.ts" : "src/a.ts";
	const link = /\x1b\]8;[^;]*;([^\x1b\x07]+)/.exec(new FileLinker(dir, { home: dir }).linkify(`see ${written}:3`))?.[1] ?? "";
	expect(resolve(linkedFile(link).replace(/:3$/, ""))).toBe(join(dir, "src", "a.ts"));
});
