import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { crxZip, extensionId, findChrome, freeProfile, headlessApp, installExtension, isChromePage, keyEvents, restorable, listExtensions, modifierBits, setExtensionEnabled, uninstallExtension } from "../herdr-app/mods/omo-web/engine/server.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

test("maps GPUI keys to DevTools key events", () => {
	expect(modifierBits({ alt: true, control: true, platform: true, shift: true })).toBe(15);
	expect(keyEvents("a", "a")).toEqual([{ type: "keyDown", key: "a", text: "a", unmodifiedText: "a", modifiers: 0 }, { type: "keyUp", key: "a", modifiers: 0 }]);
	expect(keyEvents("enter", undefined)[0]).toMatchObject({ type: "keyDown", key: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
	expect(keyEvents("backspace", undefined)[0]).toMatchObject({ type: "rawKeyDown", key: "Backspace", windowsVirtualKeyCode: 8 });
	expect(keyEvents("space", " ")[0]).toMatchObject({ type: "keyDown", text: " " });
	expect(keyEvents("a", "a", { platform: true })[0]).toMatchObject({ type: "rawKeyDown", commands: ["selectAll"], modifiers: 4 });
	expect(keyEvents("z", "z", { platform: true, shift: true })[0]).toMatchObject({ commands: ["redo"] });
	expect(keyEvents("left", undefined, { platform: true })[0]).toMatchObject({ key: "ArrowLeft", modifiers: 4 });
	expect(keyEvents("q", "q", { platform: true })).toEqual([]);
	expect(keyEvents("f13", undefined)).toEqual([]);
});

test("finds the newest Playwright Chromium, full Chrome before the headless shell", () => {
	const cache = mkdtempSync(join(tmpdir(), "omo-web-chrome-"));
	dirs.push(cache);
	const shell = join(cache, "chromium_headless_shell-1300", "chrome-headless-shell-mac-arm64", "chrome-headless-shell");
	mkdirSync(join(shell, ".."), { recursive: true });
	writeFileSync(shell, "");
	expect(findChrome(cache)).toBe(shell);
	const app = (n: number) => join(cache, `chromium-${n}`, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing");
	for (const n of [999, 1208]) { mkdirSync(join(app(n), ".."), { recursive: true }); writeFileSync(app(n), ""); }
	expect(findChrome(cache)).toBe(app(1208));
	expect(findChrome(join(cache, "missing"))).toBeNull();
});

const scratch = (): string => { const dir = realpathSync(mkdtempSync(join(tmpdir(), "omo-web-ext-"))); dirs.push(dir); return dir; };

// A Chrome an earlier engine left running holds the profile's SingletonLock ("<host>-<pid>"), and a second Chrome on
// that profile quits (exit 21) before it opens DevTools.
test("frees the profile from a Chrome an earlier engine left running, and from nothing else", async () => {
	const profile = scratch();
	const lock = (pid: number, host = hostname()) => { rmSync(join(profile, "SingletonLock"), { force: true }); symlinkSync(`${host}-${pid}`, join(profile, "SingletonLock")); };
	const other = Bun.spawn(["perl", "-e", "sleep 30"]);
	const chrome = Bun.spawn(["perl", "-e", "sleep 30", "--", `--user-data-dir=${profile}`]);
	try {
		expect(await freeProfile(profile)).toBe(0);
		lock(other.pid);
		expect(await freeProfile(profile)).toBe(0);
		lock(chrome.pid, "elsewhere.local");
		expect(await freeProfile(profile)).toBe(0);
		lock(chrome.pid);
		expect(await freeProfile(profile)).toBe(chrome.pid);
		expect(await chrome.exited).not.toBe(0);
		expect(other.exitCode).toBeNull();
	} finally {
		other.kill();
		chrome.kill();
	}
});

test("headless Chrome runs from a background-only clone, rebuilt only when its source changes", async () => {
	const root = scratch(), home = join(root, "home");
	const exe = join(root, "Chrome.app", "Contents", "MacOS", "Chrome");
	mkdirSync(join(exe, ".."), { recursive: true });
	mkdirSync(home);
	writeFileSync(exe, "#!/bin/sh\n", { mode: 0o755 });
	writeFileSync(join(root, "Chrome.app", "Contents", "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleExecutable</key><string>Chrome</string><key>CFBundleIdentifier</key><string>test.chrome</string><key>CFBundleName</key><string>Chrome</string></dict></plist>\n`);
	const binary = await headlessApp(exe, home);
	expect(binary).toBe(join(home, "Herdr Web Engine.app", "Contents", "MacOS", "Chrome"));
	const plist = JSON.parse((await Bun.$`plutil -convert json -o - ${join(home, "Herdr Web Engine.app", "Contents", "Info.plist")}`.text()));
	expect(plist).toMatchObject({ LSBackgroundOnly: true, CFBundleName: "Herdr Web", CFBundleIdentifier: "test.chrome" });
	expect(plist.LSUIElement).toBeUndefined();
	const kept = join(home, "Herdr Web Engine.app", "kept");
	writeFileSync(kept, "");
	expect(await headlessApp(exe, home)).toBe(binary);
	expect(existsSync(kept)).toBe(true);
});

test("pages Chrome opens on its own are not tabs; sites' and extensions' pages are", () => {
	for (const url of ["chrome://settings/search", "chrome://newtab/", "devtools://devtools/bundled/inspector.html", "chrome-untrusted://print/"]) expect(isChromePage(url)).toBe(true);
	for (const url of ["https://example.com/", "chrome-extension://abc/popup.html", "about:blank", ""]) expect(isChromePage(url)).toBe(false);
});

test("saved tabs reopen without Chrome's own pages, and the active tab is a kept one", () => {
	const site = { id: "a", url: "https://praise.example/", title: "Praise" }, settings = { id: "b", url: "chrome://settings/search", title: "Settings" };
	expect(restorable({ tabs: [site, settings], active: "b" })).toEqual({ tabs: [site], active: "a" });
	expect(restorable({ tabs: [settings], active: "b" })).toEqual({ tabs: [], active: null });
	expect(restorable({ tabs: [site, settings], active: "a" })).toEqual({ tabs: [site], active: "a" });
	expect(restorable(null)).toBeNull();
});
const extension = (dir: string, manifest: Record<string, unknown>, extra: Record<string, string> = {}): string => {
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
	for (const [name, text] of Object.entries(extra)) { mkdirSync(join(dir, name, ".."), { recursive: true }); writeFileSync(join(dir, name), text); }
	return dir;
};

test("unpacks the zip from CRX3 and CRX2 packages and rejects other files", () => {
	const zip = [0x50, 0x4b, 0x03, 0x04, 9];
	const crx3 = new Uint8Array([...new TextEncoder().encode("Cr24"), 3, 0, 0, 0, 2, 0, 0, 0, 0xaa, 0xbb, ...zip]);
	expect([...crxZip(crx3)]).toEqual(zip);
	const crx2 = new Uint8Array([...new TextEncoder().encode("Cr24"), 2, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 0xaa, 0xbb, 0xcc, ...zip]);
	expect([...crxZip(crx2)]).toEqual(zip);
	expect(() => crxZip(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0]))).toThrow("Not a Chrome extension package");
});

test("an extension id is Chrome's: 32 letters a-p from its key, else its path", () => {
	expect(extensionId("/x/ext")).toMatch(/^[a-p]{32}$/);
	expect(extensionId("/x/ext")).not.toBe(extensionId("/y/ext"));
	expect(extensionId("/x/ext", "AAAA")).toBe(extensionId("/y/ext", "AAAA"));
});

test("lists installed extensions with localized names, popup pages and on/off state", () => {
	const root = scratch(), user = join(root, "extensions"), state = join(root, "extensions.json");
	extension(join(user, "dark"), { manifest_version: 3, name: "__MSG_appName__", default_locale: "en", version: "2.1", action: { default_popup: "/popup.html" }, options_ui: { page: "options.html" } },
		{ "_locales/en/messages.json": JSON.stringify({ appName: { message: "Dark Mode" } }) });
	const [dark] = listExtensions(user, state);
	expect(dark).toMatchObject({ name: "Dark Mode", version: "2.1", enabled: true, popup: `chrome-extension://${dark?.id}/popup.html`, options: `chrome-extension://${dark?.id}/options.html` });
	setExtensionEnabled(dark?.id ?? "", false, state);
	expect(listExtensions(user, state)[0]?.enabled).toBe(false);
	setExtensionEnabled(dark?.id ?? "", true, state);
	expect(listExtensions(user, state)[0]?.enabled).toBe(true);
});

test("a folder you build installs in place, removing only unlinks it, and Manifest V2 is refused", async () => {
	const root = scratch(), user = join(root, "extensions");
	const mine = extension(join(root, "my-plugin"), { manifest_version: 3, name: "My plugin", version: "0.1" });
	const installed = await installExtension(mine, "156.0.0.0", user);
	expect(installed).toMatchObject({ name: "My plugin", path: mine });
	expect(listExtensions(user).map((e) => e.name)).toEqual(["My plugin"]);
	uninstallExtension(installed.id, user);
	expect(listExtensions(user)).toEqual([]);
	expect(existsSync(join(mine, "manifest.json"))).toBe(true);
	const old = extension(join(root, "old"), { manifest_version: 2, name: "Old blocker", version: "1" });
	await expect(installExtension(old, "156.0.0.0", user)).rejects.toThrow("Manifest V2");
	expect(listExtensions(user)).toEqual([]);
	await expect(installExtension("not an extension", "156.0.0.0", user)).rejects.toThrow("Chrome Web Store link");
});
