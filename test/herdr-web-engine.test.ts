import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crxZip, extensionId, findChrome, installExtension, keyEvents, listExtensions, modifierBits, setExtensionEnabled, uninstallExtension } from "../herdr-app/mods/omo-web/engine/server.ts";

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
