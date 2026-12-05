// The Web tab's browser engine, after t3code's streamed browser tabs: a dedicated headless Chromium (Playwright's
// "Chrome for Testing", never the person's own browser) driven over the DevTools protocol. The visible tab streams
// JPEG frames into <mod>/.frames for the panel to draw, and the panel's mouse, wheel and keys go back as input.
// Tabs stay alive while hidden; the profile in ~/Library/Application Support/omo-web keeps cache and sign-ins.
// One engine per machine: it listens on 127.0.0.1 and writes {port, token, pid} to <mod>/.run/engine.json.
// A tab nobody has looked at or used for DISCARD_MS gives its renderer back (it reloads from cache when shown again),
// and the engine quits after IDLE_MS with nothing shown and no agent calls.
// It reads as an ordinary Chrome to bot checks (no automation flag, Chrome client hints, real GPU, no Runtime.enable),
// shows page dialogs, file pickers, downloads and popups in the panel, and answers agents' calls (see AGENT_OPS).
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import type { ServerWebSocket } from "bun";

const MOD = join(import.meta.dir, "..");
const RUN = join(MOD, ".run");
const ENGINE_HOME = process.env.OMO_WEB_HOME || join(homedir(), "Library", "Application Support", "omo-web");
// Everything the Web tab keeps (profile, extensions, frames, picks, screenshots, tabs) lives in an AES-256 encrypted
// disk image that is unlocked only while the engine runs; its key is in the macOS Keychain.
const VAULT = join(ENGINE_HOME, "vault");
const VAULT_OWNER = ".owner";
const KEYCHAIN_SERVICE = process.env.OMO_WEB_KEYCHAIN || "OmO Web vault";
const PROFILE = join(VAULT, "profile");
// Herdr draws images from its own folder, so .frames in the mod is a link into the vault.
const FRAME_LINK = join(MOD, ".frames");
const FRAMES = join(VAULT, "frames");
const PICKS = join(VAULT, "picks");
const TABS = join(VAULT, "tabs.json");
const IDLE_MS = 30 * 60_000;
// About 30 frames a second: 66 ms capped scrolling at 12.5 fps (41 ms from input to frame); 33 ms gives 23 fps and 23 ms.
const FRAME_MS = Number(process.env.OMO_WEB_FRAME_MS) || 33;
const FRAME_QUALITY = Number(process.env.OMO_WEB_FRAME_QUALITY) || 80;
const DISCARD_MS = Number(process.env.OMO_WEB_DISCARD_MS) || 15 * 60_000;
const STUCK_MS = Number(process.env.OMO_WEB_STUCK_MS) || 12_000;
const UNSTICK_EVERY_MS = 10 * 60_000;

async function run(cmd: string[], input?: string): Promise<{ code: number; out: string; err: string }> {
	const p = Bun.spawn(cmd, { stdin: input === undefined ? "ignore" : "pipe", stdout: "pipe", stderr: "pipe" });
	if (input !== undefined && p.stdin) { p.stdin.write(input); await p.stdin.end(); }
	const [code, out, err] = await Promise.all([p.exited, new Response(p.stdout).text(), new Response(p.stderr).text()]);
	return { code, out, err };
}

/** The vault key from the Keychain, made (32 random bytes) the first time. Passed on stdin, never on a command line. */
export async function vaultKey(service = KEYCHAIN_SERVICE, create = true): Promise<string> {
	const found = await run(["security", "find-generic-password", "-s", service, "-a", "omo-web", "-w"]);
	if (found.code === 0 && found.out.trim()) return found.out.trim();
	if (!create) throw new Error(`The Web tab's vault key is missing from the Keychain ("${service}"), so its vault can't be opened`);
	const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
	const added = await run(["security", "-i"], `add-generic-password -s "${service}" -a "omo-web" -l "${service}" -j "Unlocks the Herdr Web tab's encrypted data" -w "${key}" -U\n`);
	if (added.code !== 0) throw new Error(`Could not store the vault key in the Keychain: ${added.err.trim()}`);
	return key;
}

/**
 * Unlocks the vault (making it, and moving data from before the vault in, the first time). An engine that was killed
 * leaves it unlocked; that is reused.
 */
export async function openVault(home = ENGINE_HOME, service = KEYCHAIN_SERVICE): Promise<string> {
	const image = join(home, "vault.sparsebundle"), mount = join(home, "vault");
	// An engine that is quitting owns the vault until it has exited; wait for that process to end, not just for its
	// volume to go, so its last steps can't touch the vault this engine opens.
	const previous = isMounted(mount) ? ownerPid(mount) : 0;
	for (let i = 0; i < 100 && previous && pidAlive(previous); i++) await Bun.sleep(200);
	if (previous && pidAlive(previous)) throw new Error("Another Web engine still has the vault open");
	if (isMounted(mount)) {
		writeFileSync(join(mount, VAULT_OWNER), String(process.pid));
		return mount;
	}
	mkdirSync(mount, { recursive: true, mode: 0o700 });
	// Anything under the bare mount point was written while the vault wasn't there: it is unencrypted, so it goes.
	for (const stray of readdirSync(mount)) rmSync(join(mount, stray), { recursive: true, force: true });
	const fresh = !existsSync(image);
	const key = await vaultKey(service, fresh);
	if (fresh) {
		const made = await run(["hdiutil", "create", "-quiet", "-size", "64g", "-type", "SPARSEBUNDLE", "-fs", "APFS", "-volname", "OmO Web", "-encryption", "AES-256", "-stdinpass", image], key);
		if (made.code !== 0) throw new Error(`Could not create the encrypted vault: ${made.err.trim()}`);
	}
	const attached = await run(["hdiutil", "attach", image, "-quiet", "-nobrowse", "-noautoopen", "-owners", "on", "-mountpoint", mount, "-stdinpass"], key);
	if (attached.code !== 0 || !isMounted(mount)) throw new Error(`Could not unlock the encrypted vault: ${attached.err.trim()}`);
	chmodSync(mount, 0o700);
	writeFileSync(join(mount, ".metadata_never_index"), "");
	for (const name of ["profile", "extensions", "extensions.json"]) {
		const old = join(home, name), into = join(mount, name);
		if (!existsSync(old) || existsSync(into)) continue;
		const copied = await run(["ditto", old, into]);
		if (copied.code !== 0) throw new Error(`Could not move ${name} into the vault: ${copied.err.trim()}`);
		rmSync(old, { recursive: true, force: true });
	}
	writeFileSync(join(mount, VAULT_OWNER), String(process.pid));
	return mount;
}

/** A volume is mounted there (not just the empty folder it mounts on). */
export function isMounted(mount: string): boolean {
	try { return statSync(mount).dev !== statSync(join(mount, "..")).dev; } catch { return false; }
}

function ownerPid(mount: string): number {
	try { return Number(readFileSync(join(mount, VAULT_OWNER), "utf8")) || 0; } catch { return 0; }
}

function pidAlive(pid: number): boolean {
	if (pid === process.pid) return false;
	try { process.kill(pid, 0); return true; } catch { return false; }
}

/**
 * Ends a Chrome an earlier engine left running on this profile (its SingletonLock reads "<host>-<pid>"): while it lives,
 * a new Chrome on the profile quits before it opens DevTools. Only a process started with this profile is ended.
 */
export async function freeProfile(profile = PROFILE, host = hostname()): Promise<number> {
	let lock: string;
	try { lock = readlinkSync(join(profile, "SingletonLock")); } catch { return 0; }
	const at = lock.lastIndexOf("-"), pid = Number(lock.slice(at + 1));
	if (lock.slice(0, at) !== host || !Number.isInteger(pid) || pid <= 0 || !pidAlive(pid)) return 0;
	if (!(await run(["ps", "-o", "command=", "-p", String(pid)])).out.includes(`--user-data-dir=${profile}`)) return 0;
	process.kill(pid, "SIGTERM");
	for (let i = 0; i < 50 && pidAlive(pid); i++) await Bun.sleep(100);
	if (pidAlive(pid)) process.kill(pid, "SIGKILL");
	return pid;
}

/** Locks the vault, if this engine is the one that has it open. */
export async function closeVault(home = ENGINE_HOME): Promise<void> {
	const mount = join(home, "vault");
	if (!isMounted(mount) || ownerPid(mount) !== process.pid) return;
	// Detach this engine's own disk, never "whatever is mounted there": a next engine may mount the vault the moment
	// this volume is gone, even when hdiutil still reports an error for the eject that follows.
	const device = /^(\/dev\/disk\d+)/m.exec((await run(["df", mount])).out.split("\n")[1] ?? "")?.[1];
	if (!device) return;
	if ((await run(["hdiutil", "detach", "-quiet", device])).code === 0) return;
	if (isMounted(mount) && ownerPid(mount) === process.pid) await run(["hdiutil", "detach", "-quiet", "-force", device]);
}

/**
 * "headless" (the default), or the experimental "auto" (headless until a bot challenge, then windowed) or "windowed",
 * from <engine home>/mode. Windowed Chrome passes Cloudflare but macOS can't be relied on to keep its windows off screen,
 * so it is opt-in only.
 */
export function engineMode(file = join(ENGINE_HOME, "mode")): "auto" | "windowed" | "headless" {
	const text = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
	return text === "windowed" || text === "auto" ? text : "headless";
}

/** Chrome's own pages (settings, new tab, DevTools): opened by Chrome or an extension on its own, never a site's popup. */
export const isChromePage = (url: string): boolean => /^(chrome|chrome-untrusted|devtools):/.test(url);

/** The saved tabs a panel reopens: Chrome's own pages are left out, and the active tab is one that is kept. */
export function restorable(saved: Json | null): Json | null {
	if (!Array.isArray(saved?.tabs)) return saved;
	const tabs = saved.tabs.filter((t: Json) => !isChromePage(String(t?.url ?? "")));
	return { tabs, active: tabs.some((t: Json) => t.id === saved.active) ? saved.active : tabs[0]?.id ?? null };
}

/** A bot-check interstitial (Cloudflare's "Just a moment...", Turnstile) that headless Chrome can't pass. */
export const isChallenge = (title: string, url: string): boolean =>
	/^(just a moment|attention required|잠시만 기다려 주십시오)/i.test(title) || /challenges\.cloudflare\.com|__cf_chl_/.test(url);

/**
 * A copy-on-write clone of Chrome for Testing as `<name>.app` (re-signed locally), shown as "Herdr Web" and with `keys`
 * set in its Info.plist. Rebuilt when the source Chrome or the keys change.
 */
async function cloneApp(exe: string, name: string, keys: Record<string, string | boolean>, home: string): Promise<string> {
	const source = exe.split("/Contents/MacOS/")[0] ?? exe;
	const app = join(home, `${name}.app`), plist = join(app, "Contents", "Info.plist");
	const marker = join(home, `${name}.source`), stamp = JSON.stringify({ source, keys });
	const binary = join(app, "Contents", "MacOS", exe.split("/").at(-1) ?? "");
	if (existsSync(binary) && existsSync(marker) && readFileSync(marker, "utf8") === stamp) return binary;
	rmSync(app, { recursive: true, force: true });
	const all = { CFBundleDisplayName: "Herdr Web", CFBundleName: "Herdr Web", ...keys };
	const steps = [
		["cp", "-Rc", source, app],
		...Object.entries(all).map(([key, value]) => ["plutil", "-replace", key, typeof value === "boolean" ? "-bool" : "-string", String(value), plist]),
		["codesign", "--force", "--deep", "-s", "-", app],
	];
	for (const step of steps) {
		const run = Bun.spawn(step, { stdout: "ignore", stderr: "pipe" });
		if ((await run.exited) !== 0) throw new Error(`${step[0]} failed preparing the Web engine's Chrome: ${(await new Response(run.stderr).text()).trim()}`);
	}
	await Bun.write(marker, stamp);
	return binary;
}

/**
 * Windowed Chrome passes bot checks but is a regular app. The "Herdr Web" clone keeps it from showing as Chrome for
 * Testing; it starts with no window and hide.swift keeps it hidden, so its windows never reach the screen.
 */
export const windowedApp = (exe: string, home = ENGINE_HOME): Promise<string> => cloneApp(exe, "Herdr Web", {}, home);

/**
 * Headless Chrome is still an app bundle: macOS registers it as a regular (Dock and menu bar) app for its first half
 * second, until it makes itself background-only. This clone says so in its Info.plist, so it never shows anywhere.
 * (LSUIElement would also do it, but Chrome then takes itself for one of its own helpers and fails to start.)
 */
export const headlessApp = (exe: string, home = ENGINE_HOME): Promise<string> => cloneApp(exe, "Herdr Web Engine", { LSBackgroundOnly: true }, home);

const USER_EXTENSIONS = join(VAULT, "extensions");
const EXTENSION_STATE = join(VAULT, "extensions.json");

export interface Extension { id: string; name: string; version: string; path: string; enabled: boolean; popup?: string; options?: string }

/** Chrome's id for an unpacked extension: from its manifest key if it has one, else its real path (sha256, 0-f as a-p). */
export function extensionId(path: string, key?: string): string {
	const hex = new Bun.CryptoHasher("sha256").update(key ? Buffer.from(key, "base64") : path).digest("hex").slice(0, 32);
	return [...hex].map((c) => String.fromCharCode(97 + Number.parseInt(c, 16))).join("");
}

function disabledExtensions(file = EXTENSION_STATE): string[] {
	try { const d = JSON.parse(readFileSync(file, "utf8")).disabled; return Array.isArray(d) ? d.map(String) : []; } catch { return []; }
}

/** A manifest's text, with __MSG_x__ names looked up in its default locale. */
function localized(dir: string, manifest: Json, text: unknown): string {
	const value = String(text ?? "");
	const key = /^__MSG_(\w+)__$/.exec(value)?.[1];
	if (!key || !manifest.default_locale) return value;
	try {
		const messages: Json = JSON.parse(readFileSync(join(dir, "_locales", manifest.default_locale, "messages.json"), "utf8"));
		const found = Object.entries(messages).find(([k]) => k.toLowerCase() === key.toLowerCase())?.[1] as Json | undefined;
		return String(found?.message ?? value);
	} catch { return value; }
}

/** The installed extensions, in load order. */
export function listExtensions(user = USER_EXTENSIONS, state = EXTENSION_STATE): Extension[] {
	const off = disabledExtensions(state);
	const out: Extension[] = [];
	for (const name of existsSync(user) ? readdirSync(user).sort() : []) {
			const path = realpathSync(join(user, name));
			const file = join(path, "manifest.json");
			if (!existsSync(file)) continue;
			const manifest: Json = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
			const id = extensionId(path, manifest.key);
			const popup = manifest.action?.default_popup ?? manifest.browser_action?.default_popup;
			const options = manifest.options_page ?? manifest.options_ui?.page;
			out.push({ id, name: localized(path, manifest, manifest.name) || name, version: String(manifest.version ?? ""), path, enabled: !off.includes(id),
				...(popup ? { popup: `chrome-extension://${id}/${String(popup).replace(/^\//, "")}` } : {}),
				...(options ? { options: `chrome-extension://${id}/${String(options).replace(/^\//, "")}` } : {}) });
	}
	return out;
}

/** The zip inside a Chrome Web Store package (CRX2 or CRX3). */
export function crxZip(crx: Uint8Array): Uint8Array {
	const view = new DataView(crx.buffer, crx.byteOffset, crx.byteLength);
	if (new TextDecoder().decode(crx.subarray(0, 4)) !== "Cr24") throw new Error("Not a Chrome extension package");
	const version = view.getUint32(4, true);
	const start = version === 3 ? 12 + view.getUint32(8, true) : version === 2 ? 16 + view.getUint32(8, true) + view.getUint32(12, true) : -1;
	if (start < 0 || start >= crx.length) throw new Error(`Unsupported extension package version ${version}`);
	return crx.subarray(start);
}

/**
 * Installs an extension from a Chrome Web Store link or id, or a folder with a manifest.json (your own extension, loaded
 * from where it is so edits apply on the next restart). Manifest V2 extensions no longer run in current Chrome.
 */
export async function installExtension(source: string, chromeVersion: string, user = USER_EXTENSIONS): Promise<Extension> {
	mkdirSync(user, { recursive: true });
	const folder = source.replace(/^~(?=\/)/, homedir());
	let dir: string;
	if (existsSync(join(folder, "manifest.json"))) {
		dir = join(user, folder.split("/").filter(Boolean).at(-1) ?? "extension");
		rmSync(dir, { recursive: true, force: true });
		symlinkSync(realpathSync(folder), dir);
	} else {
		const storeId = /\b([a-p]{32})\b/.exec(source)?.[1];
		if (!storeId) throw new Error("Give a Chrome Web Store link or extension id, or a folder that has a manifest.json");
		const url = `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${chromeVersion}&acceptformat=crx2,crx3&x=id%3D${storeId}%26installsource%3Dondemand%26uc`;
		const response = await fetch(url);
		if (!response.ok) throw new Error(`The Chrome Web Store answered ${response.status} for ${storeId}`);
		const zip = crxZip(new Uint8Array(await response.arrayBuffer()));
		dir = join(user, storeId);
		const archive = `${dir}.zip`;
		rmSync(dir, { recursive: true, force: true });
		await Bun.write(archive, zip);
		const unzip = Bun.spawn(["unzip", "-q", "-o", archive, "-d", dir], { stdout: "ignore", stderr: "pipe" });
		const code = await unzip.exited;
		rmSync(archive, { force: true });
		if (code > 1) throw new Error(`Could not unpack the extension: ${(await new Response(unzip.stderr).text()).trim()}`);
		// Chrome refuses unpacked extensions that keep the store's signature folder.
		rmSync(join(dir, "_metadata"), { recursive: true, force: true });
	}
	const manifest: Json = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8").replace(/^\uFEFF/, ""));
	if (Number(manifest.manifest_version) < 3) {
		rmSync(dir, { recursive: true, force: true });
		throw new Error(`${String(manifest.name)} is a Manifest V2 extension, which current Chrome no longer runs; look for its MV3 version (for uBlock Origin, uBlock Origin Lite)`);
	}
	const installed = listExtensions(user).find((e) => e.path === realpathSync(dir));
	if (!installed) throw new Error("The extension did not install");
	return installed;
}

/** Removes an installed extension (a folder you added is only unlinked, never deleted). */
export function uninstallExtension(id: string, user = USER_EXTENSIONS): void {
	for (const name of existsSync(user) ? readdirSync(user) : []) {
		const entry = join(user, name);
		const path = realpathSync(entry);
		const file = join(path, "manifest.json");
		if (!existsSync(file) || extensionId(path, JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")).key) !== id) continue;
		if (lstatSync(entry).isSymbolicLink()) unlinkSync(entry); else rmSync(entry, { recursive: true, force: true });
		return;
	}
	throw new Error(`No installed extension ${id}`);
}

export function setExtensionEnabled(id: string, enabled: boolean, file = EXTENSION_STATE): void {
	const disabled = new Set(disabledExtensions(file));
	if (enabled) disabled.delete(id); else disabled.add(id);
	mkdirSync(join(file, ".."), { recursive: true });
	writeFileSync(file, JSON.stringify({ disabled: [...disabled] }));
}

/** The compiled hide.swift helper (needs swiftc, from Xcode's command line tools); rebuilt when hide.swift changes. */
export async function hideHelper(home = ENGINE_HOME): Promise<string> {
	const helper = join(home, "hide-app");
	const source = join(import.meta.dir, "hide.swift");
	if (existsSync(helper) && statSync(helper).mtimeMs >= statSync(source).mtimeMs) return helper;
	const build = Bun.spawn(["swiftc", "-O", join(import.meta.dir, "hide.swift"), "-o", helper], { stdout: "ignore", stderr: "pipe" });
	if ((await build.exited) !== 0) throw new Error(`Could not build the engine's hide helper: ${(await new Response(build.stderr).text()).trim()}`);
	return helper;
}


type Json = Record<string, any>;
interface Tab { id: string; url: string; target?: string; session?: string; title: string; back: boolean; forward: boolean; loading: boolean; opener?: string; dialog?: Json; refs?: string[]; usedAt?: number; challengedAt?: number }
const DOWNLOADS = join(homedir(), "Downloads");
const SHOTS = join(VAULT, "shots");
export const newTabId = (): string => `tab-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/** Accept-Language for the person's locale, e.g. "ko-KR,ko,en-US,en". */
export function acceptLanguages(locale = Intl.DateTimeFormat().resolvedOptions().locale): string {
	const tags = [locale, locale.split("-")[0], "en-US", "en"].filter((t): t is string => Boolean(t));
	return [...new Set(tags)].join(",");
}

/** The newest Playwright Chromium: full Chrome for Testing (new headless) first, else the headless shell. */
export function findChrome(cache = join(homedir(), "Library", "Caches", "ms-playwright")): string | null {
	if (process.env.OMO_WEB_CHROME) return process.env.OMO_WEB_CHROME;
	if (!existsSync(cache)) return null;
	const newest = (prefix: string) => readdirSync(cache).filter((d) => d.startsWith(prefix)).sort((a, b) => Number(b.split("-").pop()) - Number(a.split("-").pop()));
	for (const dir of newest("chromium-")) {
		const exe = join(cache, dir, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing");
		if (existsSync(exe)) return exe;
	}
	for (const dir of newest("chromium_headless_shell-")) {
		const exe = join(cache, dir, "chrome-headless-shell-mac-arm64", "chrome-headless-shell");
		if (existsSync(exe)) return exe;
	}
	return null;
}

/** GPUI's key names to the DevTools key fields. */
const KEYS: Record<string, [string, string, number]> = {
	enter: ["Enter", "Enter", 13], backspace: ["Backspace", "Backspace", 8], tab: ["Tab", "Tab", 9], escape: ["Escape", "Escape", 27],
	delete: ["Delete", "Delete", 46], left: ["ArrowLeft", "ArrowLeft", 37], right: ["ArrowRight", "ArrowRight", 39], up: ["ArrowUp", "ArrowUp", 38],
	down: ["ArrowDown", "ArrowDown", 40], home: ["Home", "Home", 36], end: ["End", "End", 35], pageup: ["PageUp", "PageUp", 33], pagedown: ["PageDown", "PageDown", 34],
	space: [" ", "Space", 32],
};
export function modifierBits(m: Json = {}): number { return (m.alt ? 1 : 0) | (m.control ? 2 : 0) | (m.platform ? 4 : 0) | (m.shift ? 8 : 0); }
/** The DevTools events for one key press: named keys by code, typed characters with their text, ⌘ chords as editing commands. */
export function keyEvents(key: string, char: string | undefined, mods: Json = {}): Json[] {
	const modifiers = modifierBits(mods);
	if (mods.platform) {
		const command = ({ a: "selectAll", z: mods.shift ? "redo" : "undo", x: "cut", c: "copy" } as Record<string, string>)[key];
		const named = KEYS[key];
		if (command) return [{ type: "rawKeyDown", key, code: `Key${key.toUpperCase()}`, modifiers, commands: [command] }, { type: "keyUp", key, modifiers }];
		if (named) return [{ type: "rawKeyDown", key: named[0], code: named[1], windowsVirtualKeyCode: named[2], modifiers }, { type: "keyUp", key: named[0], code: named[1], modifiers }];
		return [];
	}
	const named = KEYS[key];
	if (named && !(key === "space" && char)) {
		const text = key === "enter" ? "\r" : undefined;
		return [{ type: text ? "keyDown" : "rawKeyDown", key: named[0], code: named[1], windowsVirtualKeyCode: named[2], nativeVirtualKeyCode: named[2], modifiers, ...(text ? { text, unmodifiedText: text } : {}) },
			{ type: "keyUp", key: named[0], code: named[1], windowsVirtualKeyCode: named[2], modifiers }];
	}
	if (char) return [{ type: "keyDown", key: char, text: char, unmodifiedText: char, modifiers }, { type: "keyUp", key: char, modifiers }];
	return [];
}

// A short CSS selector for an element (ids first, then up to five tag.class:nth-of-type steps), in page JavaScript.
const CSS_PATH = `(n0) => {
    if (n0.id) return '#' + CSS.escape(n0.id);
    const parts = [];
    for (let n = n0; n && n.nodeType === 1 && parts.length < 5; n = n.parentElement) {
      if (n.id) { parts.unshift('#' + CSS.escape(n.id)); break; }
      let s = n.localName;
      const cls = [...n.classList].filter((c) => !/[:\\[\\]]/.test(c)).slice(0, 2);
      if (cls.length) s += '.' + cls.map((c) => CSS.escape(c)).join('.');
      const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.localName === n.localName) : [];
      if (same.length > 1) s += ':nth-of-type(' + (same.indexOf(n) + 1) + ')';
      parts.unshift(s);
    }
    return parts.join(' > ');
  }`;

// What a picked element reports, computed in the page (runs with `this` bound to the element).
const DESCRIBE = `function () {
  const e = this;
  const css = ${CSS_PATH};
  const r = e.getBoundingClientRect();
  return JSON.stringify({ selector: css(e), tag: e.localName, html: e.outerHTML.slice(0, 6000), text: (e.innerText || '').trim().slice(0, 600),
    rect: [r.left, r.top, r.width, r.height], url: location.href, title: document.title });
}`;

// The page as an agent reads it: interactive elements and headings, each with a ref its click/type calls take.
const SNAPSHOT = `(() => {
  const css = ${CSS_PATH};
  const visible = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const role = (e) => e.getAttribute('role') || ({ a: 'link', button: 'button', select: 'combobox', textarea: 'textbox', summary: 'button' })[e.localName]
    || (e.localName === 'input' ? (['checkbox', 'radio', 'submit', 'button'].includes(e.type) ? (e.type === 'submit' ? 'button' : e.type) : 'textbox') : /^h[1-6]$/.test(e.localName) ? 'heading' : 'item');
  const name = (e) => (e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.getAttribute('title') || e.getAttribute('alt') || e.value && e.type !== 'password' && String(e.value) || e.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
  const items = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[contenteditable=true],h1,h2,h3')]
    .filter(visible).slice(0, 300).map((e) => ({ role: role(e), name: name(e), selector: css(e) }));
  return JSON.stringify({ url: location.href, title: document.title, items, text: document.body ? document.body.innerText.slice(0, 4000) : '' });
})()`;

// Where an element is, after scrolling it into view: the point a click goes to.
const POINT = `(sel) => { const e = document.querySelector(sel); if (!e) return null; e.scrollIntoView({ block: 'center', inline: 'center' });
  const r = e.getBoundingClientRect(); return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2]); }`;

class Engine {
	ws!: WebSocket;
	id = 0;
	waiting = new Map<number, (r: Json) => void>();
	tabs = new Map<string, Tab>();
	bySession = new Map<string, Tab>();
	clients = new Set<ServerWebSocket<unknown>>();
	active: string | null = null;
	view = { visible: false, width: 800, height: 600 };
	streaming: string | null = null;
	frame = 0;
	lastFrame = new Map<string, string>();
	sentAt = 0;
	pendingFrame: ReturnType<typeof setTimeout> | null = null;
	picking: string | null = null;
	userAgent = "";
	userAgentMetadata: Json = {};
	creating = 0;
	usedAt = Date.now();

	// Releases the renderers of tabs idle past DISCARD_MS; a discarded tab keeps its address and comes back on use.
	async discardIdle(now = Date.now()): Promise<string[]> {
		const idle = [...this.tabs.values()].filter((t) => t.target && t.id !== this.active && t.id !== this.streaming && !t.dialog && now - (t.usedAt ?? 0) > DISCARD_MS);
		for (const t of idle) {
			const target = t.target;
			if (t.session) this.bySession.delete(t.session);
			delete t.target; delete t.session; delete t.refs;
			this.lastFrame.delete(t.id);
			await this.send("Target.closeTarget", { targetId: target });
		}
		return idle.map((t) => t.id);
	}
	chrome!: ReturnType<typeof Bun.spawn>;
	exe = "";
	windowed = false;
	switching: Promise<void> | null = null;
	spare: string[] = [];
	stopping = false;
	unstuckAt = new Map<string, number>();

	// A Cloudflare check that never finishes usually means a stale clearance cookie (issued to another browser
	// fingerprint): after STUCK_MS on the check, clear that site's Cloudflare cookies once and load the page again.
	watchChallenge(tab: Tab): void {
		if (tab.challengedAt || !isChallenge(tab.title, tab.url)) return;
		tab.challengedAt = Date.now();
		setTimeout(() => { this.unstick(tab).catch((): undefined => undefined); }, STUCK_MS);
	}

	// Titles flicker while a page loads, so the decision reads the page as it is when the time is up.
	async unstick(tab: Tab): Promise<void> {
		delete tab.challengedAt;
		if (!tab.session || !isChallenge(String(await this.evaluate(tab, "document.title").catch(() => "")), tab.url)) return;
		const host = new URL(tab.url).hostname;
		if (Date.now() - (this.unstuckAt.get(host) ?? 0) < UNSTICK_EVERY_MS) return;
		this.unstuckAt.set(host, Date.now());
		const { cookies = [] } = await this.send("Network.getCookies", { urls: [tab.url] }, tab.session);
		for (const c of cookies as Json[]) if (/^(cf_clearance|__cf_bm|cf_chl)/.test(c.name)) await this.send("Network.deleteCookies", { name: c.name, domain: c.domain, path: c.path }, tab.session);
		delete tab.challengedAt;
		this.broadcast({ t: "notice", text: "Cloudflare kept checking this site; cleared its stale clearance and tried again" });
		await this.send("Page.navigate", { url: tab.url.replace(/([?&])__cf_chl[^&#]*&?/g, "$1").replace(/[?&]$/, "") }, tab.session);
	}
	hider: ReturnType<typeof Bun.spawn> | null = null;
	chromeVersion = "";

	async start(exe: string, windowed = false): Promise<void> {
		// Chrome never writes anywhere but the encrypted vault.
		if (!isMounted(VAULT)) throw new Error("The Web tab's encrypted vault isn't open");
		this.exe = exe;
		this.windowed = windowed;
		mkdirSync(PROFILE, { recursive: true });
		await freeProfile();
		rmSync(join(PROFILE, "DevToolsActivePort"), { force: true });
		const headlessShell = exe.endsWith("chrome-headless-shell");
		// The headless shell is a bare program, not an app, so macOS never shows it.
		const binary = windowed ? await windowedApp(exe) : headlessShell || !exe.includes(".app/") ? exe : await headlessApp(exe);
		const langs = acceptLanguages();
		const mode = windowed
			? ["--no-startup-window", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"]
			// Headless picks a software GPU on its own; these give it the real Metal one (windowed Chrome already has it).
			: [...(headlessShell ? [] : ["--headless=new"]), "--window-size=2560,1600", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"];
		const hide = windowed ? await hideHelper() : null;
		const extensions = listExtensions().filter((e) => e.enabled).map((e) => e.path).join(",");
		this.chrome = Bun.spawn([binary, ...mode, ...(extensions ? [`--load-extension=${extensions}`, `--disable-extensions-except=${extensions}`] : []), "--remote-debugging-port=0", `--user-data-dir=${PROFILE}`, "--no-first-run",
			"--no-default-browser-check", "--use-mock-keychain", "--password-store=basic", "--disable-features=Translate",
			// Bot checks read navigator.webdriver: keep it false.
			"--disable-blink-features=AutomationControlled",
			`--lang=${langs.split(",")[0]}`, `--accept-lang=${langs}`], { stdout: "ignore", stderr: "ignore" });
		// Hidden before it has a window to show; every window it opens later stays hidden with it.
		if (hide) {
			this.hider = Bun.spawn([hide, String(this.chrome.pid)], { stdout: "pipe", stderr: "ignore" });
			const stdout = this.hider.stdout as ReadableStream<Uint8Array>;
			const hidden = await Promise.race([stdout.getReader().read().then(({ value }) => new TextDecoder().decode(value).includes("hidden")), Bun.sleep(10_000).then(() => false)]);
			if (!hidden) { this.chrome.kill(); throw new Error("Could not keep the windowed engine hidden; staying headless"); }
		}
		let line = "";
		const chrome = this.chrome;
		// A Chrome that is still running is only slow (macOS checks a freshly signed clone on its first launch); one that
		// quit stops the wait at once.
		for (let i = 0; i < 300 && !line && chrome.exitCode === null; i++) {
			await Bun.sleep(100);
			const file = Bun.file(join(PROFILE, "DevToolsActivePort"));
			if (await file.exists()) line = await file.text();
		}
		const [port, path] = line.trim().split("\n");
		if (!port || !path) {
			const why = chrome.exitCode === null ? "Chromium did not start its DevTools endpoint in 30 s" : `Chromium quit while starting (exit ${chrome.exitCode})`;
			chrome.kill();
			this.hider?.kill();
			throw new Error(why);
		}
		const version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json() as Promise<Json>);
		this.userAgent = String(version["User-Agent"]).replace("HeadlessChrome", "Chrome");
		const full = String(version.Browser).split("/")[1] ?? "";
		this.chromeVersion = full;
		const major = full.split(".")[0] ?? "";
		const macos = (await Bun.$`sw_vers -productVersion`.quiet().nothrow().text()).trim() || "15.0";
		// Headless reports no brands (or "HeadlessChrome") in the client hints; send what desktop Chrome sends.
		this.userAgentMetadata = {
			brands: [{ brand: "Google Chrome", version: major }, { brand: "Chromium", version: major }, { brand: "Not_A Brand", version: "24" }],
			fullVersionList: [{ brand: "Google Chrome", version: full }, { brand: "Chromium", version: full }, { brand: "Not_A Brand", version: "24.0.0.0" }],
			fullVersion: full, platform: "macOS", platformVersion: `${macos}${macos.split(".").length < 3 ? ".0" : ""}`, architecture: "arm", model: "", mobile: false, bitness: "64", wow64: false,
		};
		this.ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
		await new Promise<void>((resolve, reject) => { this.ws.onopen = () => resolve(); this.ws.onerror = () => reject(new Error("DevTools socket failed")); });
		this.ws.onmessage = (m) => this.receive(JSON.parse(String(m.data)));
		// Chrome went away on its own: lock the vault and end, so the panel starts a fresh engine.
		this.ws.onclose = () => { if (!this.switching && !this.stopping) void closeVault().finally(() => process.exit(1)); };
		// Chrome's own first page isn't a site's popup: it's kept as a spare the first tab reuses (closing it would leave
		// Chrome with no window, and then it opens no tabs at all).
		const { targetInfos = [] } = await this.send("Target.getTargets");
		this.spare = targetInfos.filter((info: Json) => info.type === "page").map((info: Json) => String(info.targetId));
		await this.send("Target.setDiscoverTargets", { discover: true });
		mkdirSync(DOWNLOADS, { recursive: true });
		await this.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: DOWNLOADS, eventsEnabled: true });
	}

	send(method: string, params: Json = {}, session?: string): Promise<Json> {
		// A closing socket drops sends silently; answer at once instead of leaving the caller waiting.
		if (this.ws.readyState !== WebSocket.OPEN) return Promise.resolve({ error: { message: "Chrome is restarting" } });
		const id = ++this.id;
		this.ws.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) }));
		return new Promise((resolve) => this.waiting.set(id, resolve));
	}

	broadcast(message: Json): void { const text = JSON.stringify(message); for (const c of this.clients) c.send(text); }

	report(tab: Tab): void {
		this.broadcast({ t: "page", id: tab.id, url: tab.url, title: tab.title, back: tab.back, forward: tab.forward, loading: tab.loading });
	}

	async receive(m: Json): Promise<void> {
		if (m.id) { this.waiting.get(m.id)?.(m.result ?? { error: m.error }); this.waiting.delete(m.id); return; }
		const tab = m.sessionId ? this.bySession.get(m.sessionId) : undefined;
		const p = m.params ?? {};
		switch (m.method) {
			case "Page.screencastFrame": {
				this.send("Page.screencastFrameAck", { sessionId: p.sessionId }, m.sessionId);
				if (!tab || tab.id !== this.streaming) return;
				const n = ++this.frame;
				await Bun.write(join(FRAMES, `f-${n}.jpg`), Buffer.from(p.data, "base64"));
				rmSync(join(FRAMES, `f-${n - 12}.jpg`), { force: true });
				this.lastFrame.set(tab.id, `mods/omo-web/.frames/f-${n}.jpg`);
				this.deliver(tab.id);
				return;
			}
			case "Page.frameNavigated":
				if (tab && !p.frame?.parentId) { tab.url = p.frame.url; this.history(tab); }
				return;
			case "Page.navigatedWithinDocument":
				if (tab) { tab.url = p.url; this.history(tab); }
				return;
			case "Page.lifecycleEvent":
				if (tab && (p.name === "init" || p.name === "load")) { tab.loading = p.name === "init"; this.report(tab); }
				// Title changes don't always reach Target.targetInfoChanged; a loaded page's own title is the reliable signal.
				if (tab && p.name === "load") {
					const title = await this.evaluate(tab, "document.title").catch((): null => null);
					if (typeof title === "string") { tab.title = title; this.watchChallenge(tab); await this.challenged(tab); }
				}
				return;
			case "Target.targetInfoChanged": {
				const info = p.targetInfo;
				const owner = [...this.tabs.values()].find((t) => t.target === info.targetId);
				if (owner) { owner.title = info.title; owner.url = info.url; this.report(owner); this.watchChallenge(owner); await this.challenged(owner); }
				return;
			}
			case "Target.targetCreated": {
				// A page the engine didn't create is one a site opened (target=_blank, window.open, an OAuth popup, with or
				// without noopener): it becomes a tab of its own and remembers its opener.
				const info = p.targetInfo;
				if (info.type !== "page" || this.creating > 0 || this.spare.includes(info.targetId) || [...this.tabs.values()].some((t) => t.target === info.targetId)) return;
				const opener = [...this.tabs.values()].find((t) => t.target === info.openerId)?.id;
				if (!opener && isChromePage(info.url)) { await this.send("Target.closeTarget", { targetId: info.targetId }).catch((): undefined => undefined); return; }
				const tab: Tab = { id: newTabId(), url: info.url, target: info.targetId, title: "", back: false, forward: false, loading: true, ...(opener ? { opener } : {}) };
				this.tabs.set(tab.id, tab);
				await this.attach(tab);
				this.broadcast({ t: "newtab", id: tab.id, url: tab.url });
				return;
			}
			case "Target.targetDestroyed": {
				// A popup that closed itself (window.close() after a sign-in) hands the panel back to its opener.
				const gone = [...this.tabs.values()].find((t) => t.target === p.targetId);
				if (!gone) return;
				this.forget(gone);
				this.broadcast({ t: "closed", id: gone.id, opener: gone.opener ?? null });
				return;
			}
			case "Page.javascriptDialogOpening":
				if (!tab) return;
				if (p.type === "beforeunload") { await this.send("Page.handleJavaScriptDialog", { accept: true }, tab.session); return; }
				tab.dialog = { type: p.type, message: p.message, default: p.defaultPrompt ?? "" };
				this.broadcast({ t: "dialog", id: tab.id, ...tab.dialog });
				return;
			case "Page.javascriptDialogClosed":
				if (tab) { delete tab.dialog; this.broadcast({ t: "dialog", id: tab.id, closed: true }); }
				return;
			case "Page.fileChooserOpened":
				if (tab) this.broadcast({ t: "files", id: tab.id, node: p.backendNodeId, multiple: p.mode === "selectMultiple" });
				return;
			case "Browser.downloadWillBegin":
				this.broadcast({ t: "download", name: p.suggestedFilename, state: "started" });
				return;
			case "Browser.downloadProgress":
				if (p.state === "completed" || p.state === "canceled") this.broadcast({ t: "download", state: p.state, path: p.filePath ?? null });
				return;
			case "Overlay.inspectNodeRequested":
				if (tab) await this.picked(tab, p.backendNodeId);
				return;
		}
	}

	async history(tab: Tab): Promise<void> {
		if (!tab.session) return;
		const h = await this.send("Page.getNavigationHistory", {}, tab.session);
		tab.back = (h.currentIndex ?? 0) > 0;
		tab.forward = (h.currentIndex ?? 0) < (h.entries?.length ?? 1) - 1;
		this.report(tab);
	}

	async attach(tab: Tab): Promise<void> {
		const { sessionId } = await this.send("Target.attachToTarget", { targetId: tab.target, flatten: true });
		tab.session = sessionId;
		this.bySession.set(sessionId, tab);
		await Promise.all([
			this.send("Page.enable", {}, sessionId),
			this.send("Page.setLifecycleEventsEnabled", { enabled: true }, sessionId),
			this.send("Page.setInterceptFileChooserDialog", { enabled: true }, sessionId),
			// The page acts focused, as a tab you are looking at does, without activating (and unhiding) the app.
			this.send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId),
			// Windowed Chrome already reports itself truthfully (and page scripts must stay untouched for bot checks);
			// headless needs desktop Chrome's user agent and client hints.
			...(this.windowed ? [] : [this.send("Emulation.setUserAgentOverride", { userAgent: this.userAgent, platform: "MacIntel", userAgentMetadata: this.userAgentMetadata }, sessionId)]),
			this.metrics(tab),
		]);
	}

	// A bot check headless Chrome can't pass: in auto mode, restart windowed and reopen every tab where it was.
	async challenged(tab: Tab): Promise<void> {
		if (this.windowed || this.switching || engineMode() !== "auto" || !isChallenge(tab.title, tab.url)) return;
		await this.restart(true, "This site runs a bot check; switching the Web tab to windowed mode to pass it…");
	}

	// Replaces Chrome (another mode, or a changed set of extensions) and reopens every tab where it was.
	async restart(windowed: boolean, notice: string): Promise<void> {
		if (this.switching) await this.switching;
		this.switching = (async () => {
			this.broadcast({ t: "notice", text: notice });
			this.ws.close();
			// Calls in flight went to the Chrome being replaced: fail them now rather than leave them waiting forever.
			for (const resolve of this.waiting.values()) resolve({ error: { message: "The Web engine restarted; try again" } });
			this.waiting.clear();
			this.chrome.kill();
			await this.chrome.exited;
			for (const t of this.tabs.values()) { delete t.target; delete t.session; delete t.refs; }
			this.bySession.clear();
			this.spare = [];
			this.lastFrame.clear();
			this.streaming = null;
			try { await this.start(this.exe, windowed); } catch (error) {
				if (!windowed) throw error;
				this.broadcast({ t: "notice", text: `Couldn't switch to windowed mode (${error instanceof Error ? error.message : String(error)}); staying headless` });
				await this.start(this.exe, false);
			}
			if (this.active) await this.ensure(this.active, this.tabs.get(this.active)?.url ?? "");
			await this.stream();
		})().finally(() => { this.switching = null; });
		await this.switching;
	}

	// The viewport is the panel; the screen is a laptop's, larger than any viewport, as on a real Mac.
	metrics(tab: Tab): Promise<Json> {
		return this.send("Emulation.setDeviceMetricsOverride", { width: Math.round(this.view.width), height: Math.round(this.view.height), deviceScaleFactor: 2, mobile: false,
			screenWidth: 1728, screenHeight: 1117 }, tab.session);
	}

	forget(tab: Tab): void {
		if (tab.session) this.bySession.delete(tab.session);
		this.tabs.delete(tab.id);
		this.lastFrame.delete(tab.id);
		if (this.streaming === tab.id) this.streaming = null;
		if (this.active === tab.id) this.active = tab.opener ?? null;
	}

	async ensure(id: string, url: string): Promise<Tab> {
		let tab = this.tabs.get(id);
		if (!tab) { tab = { id, url, title: "", back: false, forward: false, loading: true }; this.tabs.set(id, tab); }
		tab.usedAt = Date.now();
		if (!tab.target) {
			this.creating++;
			try {
				const created = this.spare.shift() ?? (await this.send("Target.createTarget", { url: "about:blank", ...(this.windowed ? { newWindow: true, background: true } : {}) })).targetId;
				if (!created) throw new Error("Chrome would not open a tab");
				tab.target = created;
			} finally { this.creating--; }
			await this.attach(tab);
			if (url) await this.send("Page.navigate", { url }, tab.session);
		}
		return tab;
	}

	// Streams the shown tab only, sized to the panel; everything else stays loaded but quiet.
	async stream(): Promise<void> {
		const want = this.view.visible ? this.active : null;
		if (this.streaming && this.streaming !== want) {
			const old = this.tabs.get(this.streaming);
			if (old?.session) await this.send("Page.stopScreencast", {}, old.session);
			this.streaming = null;
		}
		if (!want) return;
		this.usedAt = Date.now();
		const tab = this.tabs.get(want);
		if (!tab?.session) return;
		if (this.streaming === want) return;
		this.streaming = want;
		await this.metrics(tab);
		// Windowed, every tab has a window of its own (so it paints) and bringing one to the front would activate, and so
		// unhide, the app.
		if (!this.windowed) await this.send("Page.bringToFront", {}, tab.session);
		await this.send("Page.startScreencast", { format: "jpeg", quality: FRAME_QUALITY, maxWidth: Math.round(this.view.width * 2), maxHeight: Math.round(this.view.height * 2) }, tab.session);
		this.report(tab);
	}

	// At most one frame every FRAME_MS goes to the panel, always the newest: Herdr loads each frame file off its UI
	// thread, and frames that arrive faster than it can load them only leave gaps.
	deliver(id: string): void {
		if (this.pendingFrame) return;
		const send = () => {
			this.pendingFrame = null;
			this.sentAt = Date.now();
			const path = this.lastFrame.get(id);
			if (path && this.streaming === id) this.broadcast({ t: "frame", path, id });
		};
		const wait = FRAME_MS - (Date.now() - this.sentAt);
		if (wait <= 0) send();
		else this.pendingFrame = setTimeout(send, wait);
	}

	// A static page sends no new frames, so a panel that (re)joins gets the latest one it would have missed.
	resend(client: ServerWebSocket<unknown>): void {
		const path = this.active ? this.lastFrame.get(this.active) : undefined;
		if (path) client.send(JSON.stringify({ t: "frame", path, id: this.active }));
	}

	async picked(tab: Tab, backendNodeId: number): Promise<void> {
		await this.send("Overlay.setInspectMode", { mode: "none", highlightConfig: {} }, tab.session);
		this.picking = null;
		const { object } = await this.send("DOM.resolveNode", { backendNodeId }, tab.session);
		const described = await this.send("Runtime.callFunctionOn", { objectId: object?.objectId, functionDeclaration: DESCRIBE, returnByValue: true }, tab.session);
		const pick: Json = JSON.parse(described.result?.value ?? "{}");
		const [x, y, w, h] = pick.rect ?? [0, 0, 0, 0];
		const clip = { x: Math.max(0, x), y: Math.max(0, y), width: Math.min(w, this.view.width - Math.max(0, x)), height: Math.min(h, this.view.height - Math.max(0, y)), scale: 1 };
		if (clip.width > 0 && clip.height > 0) {
			const shot = await this.send("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: false }, tab.session);
			if (shot.data) {
				mkdirSync(PICKS, { recursive: true });
				pick.image = join(PICKS, `pick-${Date.now()}.png`);
				await Bun.write(pick.image, Buffer.from(shot.data, "base64"));
			}
		}
		this.broadcast({ t: "picked", ...pick });
	}

	// The page an agent call acts on: the named tab, else the one the panel shows, else the newest.
	agentTab(args: Json): Tab {
		const id = args.tab ?? this.active ?? [...this.tabs.keys()].at(-1);
		const tab = id ? this.tabs.get(String(id)) : undefined;
		if (!tab) throw new Error(id ? `No open tab ${id}` : "No tab is open: call open with a url first");
		return tab;
	}

	async evaluate(tab: Tab, expression: string): Promise<unknown> {
		const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, tab.session);
		if (r.error) throw new Error(r.error.message ?? "DevTools error");
		if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "script error");
		return r.result?.value;
	}

	async settle(tab: Tab, ms = 10_000): Promise<void> {
		const end = Date.now() + ms;
		while (Date.now() < end && (await this.evaluate(tab, "document.readyState").catch(() => "loading")) !== "complete") await Bun.sleep(150);
	}

	// A ref from the last snapshot, or a CSS selector, to the point a real click goes to.
	async point(tab: Tab, args: Json): Promise<[number, number]> {
		if (typeof args.x === "number" && typeof args.y === "number") return [args.x, args.y];
		const selector = args.ref !== undefined ? tab.refs?.[Number(args.ref)] : args.selector;
		if (!selector) throw new Error(args.ref !== undefined ? `Unknown ref ${args.ref}: take a new snapshot` : "Give ref, selector, or x and y");
		const at = await this.evaluate(tab, `(${POINT})(${JSON.stringify(selector)})`);
		if (!at) throw new Error(`Nothing matches ${selector}`);
		return JSON.parse(String(at));
	}

	async click(tab: Tab, [x, y]: [number, number], clicks = 1): Promise<void> {
		await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" }, tab.session);
		await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: clicks }, tab.session);
		await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: clicks }, tab.session);
	}

	summary(tab: Tab): Json { return { tab: tab.id, url: tab.url, title: tab.title, ...(tab.dialog ? { dialog: tab.dialog } : {}) }; }

	// One agent call. Agents drive the same tabs the panel shows, with real input, so what they do is what you see.
	async agent(op: string, args: Json): Promise<Json> {
		switch (op) {
			case "extensions": return { extensions: listExtensions() };
			case "install": {
				if (typeof args.source !== "string") throw new Error("install needs a source: a Chrome Web Store link or id, or a folder");
				const ext = await installExtension(args.source, this.chromeVersion);
				await this.restart(this.windowed, `Installed ${ext.name}; restarting the Web engine to load it…`);
				return { installed: ext };
			}
			case "uninstall":
				uninstallExtension(String(args.id ?? ""));
				await this.restart(this.windowed, "Removed the extension; restarting the Web engine…");
				return { extensions: listExtensions() };
			case "extension":
				if (!listExtensions().some((e) => e.id === args.id)) throw new Error(`No extension ${String(args.id)}`);
				setExtensionEnabled(String(args.id), args.enabled !== false);
				await this.restart(this.windowed, `Turned the extension ${args.enabled !== false ? "on" : "off"}; restarting the Web engine…`);
				return { extensions: listExtensions() };
			case "tabs": return { active: this.active, tabs: [...this.tabs.values()].map((t) => ({ tab: t.id, url: t.url, title: t.title, loading: t.loading })) };
			case "open": {
				if (typeof args.url !== "string") throw new Error("open needs a url");
				const tab = await this.ensure(newTabId(), args.url);
				if (!this.clients.size || !this.view.visible) this.active = tab.id;
				this.broadcast({ t: "newtab", id: tab.id, url: args.url });
				await this.settle(tab);
				return this.summary(tab);
			}
			case "dialog": {
				const tab = this.agentTab(args);
				if (!tab.dialog) throw new Error("No dialog is open");
				await this.send("Page.handleJavaScriptDialog", { accept: args.accept !== false, ...(args.text !== undefined ? { promptText: String(args.text) } : {}) }, tab.session);
				return this.summary(tab);
			}
		}
		const tab = await this.ensure(this.agentTab(args).id, this.agentTab(args).url);
		tab.usedAt = this.usedAt = Date.now();
		if (tab.dialog && op !== "tabs") throw new Error(`A ${tab.dialog.type} dialog is open ("${tab.dialog.message}"): answer it with the dialog op first`);
		switch (op) {
			case "navigate":
				if (typeof args.url !== "string") throw new Error("navigate needs a url");
				tab.url = args.url;
				await this.send("Page.navigate", { url: args.url }, tab.session);
				await this.settle(tab);
				return this.summary(tab);
			case "back": case "forward": case "reload":
				await this.handle({ t: "nav", id: tab.id, action: op }, null as never);
				await this.settle(tab);
				return this.summary(tab);
			case "close":
				await this.handle({ t: "close", id: tab.id }, null as never);
				this.broadcast({ t: "closed", id: tab.id, opener: tab.opener ?? null });
				return { closed: tab.id };
			case "snapshot": {
				const snap: Json = JSON.parse(String(await this.evaluate(tab, SNAPSHOT)));
				tab.refs = snap.items.map((i: Json) => i.selector);
				const lines = snap.items.map((i: Json, n: number) => `[${n}] ${i.role}${i.name ? ` "${i.name}"` : ""}`);
				return { ...this.summary(tab), elements: lines.join("\n"), text: snap.text };
			}
			case "read": return { ...this.summary(tab), text: String(await this.evaluate(tab, "document.body ? document.body.innerText : ''")).slice(0, Number(args.max) || 20_000) };
			case "click": {
				await this.click(tab, await this.point(tab, args), Number(args.clicks) || 1);
				await this.settle(tab, 3000);
				return this.summary(tab);
			}
			case "type": {
				if (args.ref !== undefined || args.selector) await this.click(tab, await this.point(tab, args));
				if (args.clear) for (const e of [...keyEvents("a", "a", { platform: true }), ...keyEvents("backspace", undefined)]) await this.send("Input.dispatchKeyEvent", e, tab.session);
				await this.send("Input.insertText", { text: String(args.text ?? "") }, tab.session);
				if (args.submit) for (const e of keyEvents("enter", undefined)) await this.send("Input.dispatchKeyEvent", e, tab.session);
				await this.settle(tab, 3000);
				return this.summary(tab);
			}
			case "press": {
				const [key, ...mods] = String(args.key ?? "").split("+").reverse();
				const flags = { platform: mods.includes("cmd"), shift: mods.includes("shift"), alt: mods.includes("alt"), control: mods.includes("ctrl") };
				for (const e of keyEvents(key ?? "", key && key.length === 1 ? key : undefined, flags)) await this.send("Input.dispatchKeyEvent", e, tab.session);
				return this.summary(tab);
			}
			case "scroll":
				await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: this.view.width / 2, y: this.view.height / 2, deltaX: 0, deltaY: Number(args.dy) || 600 }, tab.session);
				return this.summary(tab);
			case "eval": return { ...this.summary(tab), value: await this.evaluate(tab, String(args.expression ?? "")) };
			case "screenshot": {
				const shot = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: Boolean(args.full) }, tab.session);
				mkdirSync(SHOTS, { recursive: true });
				const path = typeof args.path === "string" ? args.path : join(SHOTS, `shot-${Date.now()}.png`);
				await Bun.write(path, Buffer.from(shot.data, "base64"));
				return { ...this.summary(tab), path };
			}
			case "wait": {
				const end = Date.now() + Math.min(Number(args.ms) || 10_000, 60_000);
				while (Date.now() < end) {
					const found = args.selector ? await this.evaluate(tab, `Boolean(document.querySelector(${JSON.stringify(args.selector)}))`)
						: args.text ? await this.evaluate(tab, `document.body ? document.body.innerText.includes(${JSON.stringify(args.text)}) : false`) : true;
					if (found) { await this.settle(tab, 2000); return { ...this.summary(tab), found: true }; }
					await Bun.sleep(250);
				}
				return { ...this.summary(tab), found: false };
			}
		}
		throw new Error(`Unknown op ${op}; use one of ${AGENT_OPS.join(", ")}`);
	}

	async handle(m: Json, client: ServerWebSocket<unknown>): Promise<void> {
		if (this.switching) await this.switching;
		const tab = this.active ? this.tabs.get(this.active) : undefined;
		switch (m.t) {
			case "tabs": {
				for (const t of m.tabs ?? []) if (!this.tabs.has(t.id)) this.tabs.set(t.id, { id: t.id, url: t.url, title: t.title ?? "", back: false, forward: false, loading: false });
				this.active = m.active ?? null;
				if (this.active) await this.ensure(this.active, this.tabs.get(this.active)?.url ?? "");
				for (const t of this.tabs.values()) if (t.session) this.report(t);
				await this.stream();
				return this.resend(client);
			}
			case "view": {
				const resized = m.width !== this.view.width || m.height !== this.view.height;
				this.view = { visible: Boolean(m.visible), width: m.width ?? this.view.width, height: m.height ?? this.view.height };
				if (resized && this.streaming) { const s = this.streaming; this.streaming = null; const t = this.tabs.get(s); if (t?.session) await this.send("Page.stopScreencast", {}, t.session); }
				await this.stream();
				return this.resend(client);
			}
			case "nav": {
				const target = await this.ensure(m.id, m.url ?? this.tabs.get(m.id)?.url ?? "");
				const s = target.session;
				if (m.action === "load" && m.url) { target.url = m.url; await this.send("Page.navigate", { url: m.url }, s); }
				else if (m.action === "reload") await this.send("Page.reload", {}, s);
				else if (m.action === "stop") await this.send("Page.stopLoading", {}, s);
				else if (m.action === "back" || m.action === "forward") {
					const h = await this.send("Page.getNavigationHistory", {}, s);
					const entry = h.entries?.[h.currentIndex + (m.action === "back" ? -1 : 1)];
					if (entry) await this.send("Page.navigateToHistoryEntry", { entryId: entry.id }, s);
				}
				return;
			}
			case "close": {
				const t = this.tabs.get(m.id);
				if (!t) return;
				this.forget(t);
				if (t.target) await this.send("Target.closeTarget", { targetId: t.target });
				return;
			}
			case "save":
				writeFileSync(TABS, JSON.stringify({ tabs: Array.isArray(m.tabs) ? m.tabs : [], active: m.active ?? null }), { mode: 0o600 });
				return;
			case "dialog": {
				const t = this.tabs.get(m.id);
				if (t?.dialog) await this.send("Page.handleJavaScriptDialog", { accept: Boolean(m.accept), ...(m.text !== undefined ? { promptText: String(m.text) } : {}) }, t.session);
				return;
			}
			case "files": {
				const t = this.tabs.get(m.id);
				if (t?.session && Array.isArray(m.files)) await this.send("DOM.setFileInputFiles", { files: m.files, backendNodeId: m.node }, t.session);
				return;
			}
			case "call": {
				let reply: Json;
				try { reply = { ok: true, data: await this.agent(String(m.op), m.args ?? {}) }; } catch (e) { reply = { ok: false, error: String((e as Error)?.message ?? e) }; }
				client.send(JSON.stringify({ t: "result", rid: m.rid, ...reply }));
				return;
			}
			case "mouse": {
				if (!tab?.session) return;
				const type = { down: "mousePressed", up: "mouseReleased", move: "mouseMoved" }[m.kind as "down" | "up" | "move"];
				await this.send("Input.dispatchMouseEvent", { type, x: m.x, y: m.y, button: m.button ?? "none", clickCount: m.clicks ?? 0, modifiers: modifierBits(m.mods) }, tab.session);
				return;
			}
			case "wheel":
				if (tab?.session) await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: m.x, y: m.y, deltaX: m.dx, deltaY: m.dy, modifiers: modifierBits(m.mods) }, tab.session);
				return;
			case "key":
				if (tab?.session) for (const e of keyEvents(m.key, m.char, m.mods)) await this.send("Input.dispatchKeyEvent", e, tab.session);
				return;
			case "text":
				if (tab?.session && m.text) await this.send("Input.insertText", { text: m.text }, tab.session);
				return;
			case "copy": {
				if (!tab?.session) return;
				const r = await this.send("Runtime.evaluate", { expression: "String(getSelection())", returnByValue: true }, tab.session);
				client.send(JSON.stringify({ t: "copied", text: r.result?.value ?? "" }));
				return;
			}
			case "pick": {
				if (!tab?.session) return;
				if (m.on) {
					await this.send("DOM.enable", {}, tab.session);
					await this.send("Overlay.enable", {}, tab.session);
					await this.send("Overlay.setInspectMode", { mode: "searchForNode", highlightConfig: { showInfo: true, contentColor: { r: 76, g: 141, b: 255, a: 0.18 }, borderColor: { r: 76, g: 141, b: 255, a: 1 } } }, tab.session);
					this.picking = tab.id;
				} else {
					await this.send("Overlay.setInspectMode", { mode: "none", highlightConfig: {} }, tab.session);
					this.picking = null;
				}
				this.broadcast({ t: "picking", id: this.picking });
				return;
			}
		}
	}
}

export const AGENT_OPS = ["tabs", "open", "navigate", "back", "forward", "reload", "close", "snapshot", "read", "click", "type", "press", "scroll", "eval", "screenshot", "dialog", "wait", "extensions", "install", "uninstall", "extension"] as const;

if (import.meta.main) {
	mkdirSync(RUN, { recursive: true, mode: 0o700 });
	chmodSync(RUN, 0o700);
	await openVault();
	mkdirSync(FRAMES, { recursive: true });
	for (const f of readdirSync(FRAMES)) rmSync(join(FRAMES, f), { force: true });
	if (!existsSync(FRAME_LINK) || !lstatSync(FRAME_LINK).isSymbolicLink()) { rmSync(FRAME_LINK, { recursive: true, force: true }); symlinkSync(FRAMES, FRAME_LINK); }
	// Before the vault these lived in the mod's own folder, unencrypted.
	for (const old of ["picks", "shots"]) rmSync(join(RUN, old), { recursive: true, force: true });
	for (const f of existsSync(PICKS) ? readdirSync(PICKS) : []) if (Date.now() - statSync(join(PICKS, f)).mtimeMs > 7 * 86_400_000) rmSync(join(PICKS, f), { force: true });
	let exe = findChrome();
	const token = crypto.randomUUID();
	const engine = new Engine();
	let idleSince = Date.now();
	let ready: Promise<void> | null = null;
	let failure: string | null = null;
	// A failed start is tried again when a panel connects or asks (its Try again button); it never stays the engine's state.
	const boot = (): void => {
		exe = findChrome();
		failure = exe ? null : "No Chromium for the Web tab. Install one with: bunx playwright install chromium";
		ready = exe ? engine.start(exe, engineMode() === "windowed").catch((e) => { failure = String(e?.message ?? e); }) : null;
	};
	boot();
	const hello = (): string => JSON.stringify(failure ? { t: "error", message: failure } : { t: "ready", saved: restorable(existsSync(TABS) ? JSON.parse(readFileSync(TABS, "utf8")) : null) });
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(req, srv) {
			if (new URL(req.url).searchParams.get("token") !== token) return new Response("forbidden", { status: 403 });
			return srv.upgrade(req) ? undefined : new Response("upgrade required", { status: 426 });
		},
		websocket: {
			async open(ws) {
				engine.clients.add(ws);
				if (failure) boot();
				await ready;
				ws.send(hello());
			},
			async message(ws, data) {
				await ready;
				let m: Json;
				try { m = JSON.parse(String(data)); } catch { return; }
				if (m.t === "retry") {
					if (failure) { boot(); await ready; }
					for (const client of engine.clients) client.send(hello());
					return;
				}
				if (failure) return;
				try { await engine.handle(m, ws); } catch (e) { ws.send(JSON.stringify({ t: "error", message: String((e as Error)?.message ?? e) })); }
			},
			close(ws) { engine.clients.delete(ws); if (!engine.clients.size) idleSince = Date.now(); },
		},
	});
	writeFileSync(join(RUN, "engine.json"), JSON.stringify({ port: server.port, token, pid: process.pid }), { mode: 0o600 });
	const quit = async () => {
		if (engine.stopping) return;
		engine.stopping = true;
		engine.chrome?.kill();
		await engine.chrome?.exited;
		await closeVault();
		// Last, so a panel starts the next engine only once this one has locked the vault.
		rmSync(join(RUN, "engine.json"), { force: true });
		process.exit(0);
	};
	setInterval(async () => {
		if (failure) return engine.clients.size || Date.now() - idleSince <= IDLE_MS ? undefined : quit();
		await ready;
		if (engine.view.visible && engine.streaming) engine.usedAt = Date.now();
		const lastUse = Math.max(engine.usedAt, engine.clients.size ? 0 : idleSince);
		if (Date.now() - lastUse > IDLE_MS) return quit();
		await engine.discardIdle();
	}, Math.min(60_000, DISCARD_MS));
	process.on("SIGTERM", () => { void quit(); });
	process.on("SIGINT", () => { void quit(); });
}
