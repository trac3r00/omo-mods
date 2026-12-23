import { expect, onTestFinished, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
	chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync,
	readdirSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expectMode, linkFile, windows } from "./platform.ts";

const target = { host: "192.0.2.42", user: "fixture", port: "2222" };
const modulePath = "../herdr-app/mods/omo-machines/ssh-alias.mjs";
const { saveAlias }: {
	saveAlias: (path: string, alias: string, destination: typeof target) => string;
} = await import(modulePath);

function fixture() {
	const oldHome = process.env.HOME;
	const home = mkdtempSync(join(tmpdir(), "alias-"));
	process.env.HOME = home;
	onTestFinished(() => {
		if (oldHome === undefined) delete process.env.HOME;
		else process.env.HOME = oldHome;
		rmSync(home, { recursive: true, force: true });
	});
	const dir = join(home, ".ssh");
	return { home, dir, path: join(dir, "config") };
}

test("creates a private config resolving the exact IPv6 destination", () => {
	const { dir, path } = fixture();
	const alias = saveAlias(path, "lab-1", { ...target, host: "2001:db8::5" });
	expect(alias).toBe("lab-1");
	expectMode(dir, 0o700);
	expectMode(path, 0o600);
	const output = execFileSync(windows ? "ssh" : "/usr/bin/ssh", ["-G", "-F", path, "-oCanonicalizeHostname=no", alias], {
		encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"],
	});
	expect(output).toMatch(/^hostname 2001:db8::5$/m);
	expect(output).toMatch(/^user fixture$/m);
	expect(output).toMatch(/^port 2222$/m);
});

test("appends after an unterminated stanza without rewriting bytes or mode", () => {
	const { dir, path } = fixture();
	mkdirSync(dir);
	const original = Buffer.from("# \xff\r\nHost old\r\n  User original\r\nHost *\r\n  ServerAliveInterval 15", "latin1");
	writeFileSync(path, original);
	chmodSync(path, 0o640);
	saveAlias(path, "lab", target);
	const updated = readFileSync(path);
	expect(updated.subarray(0, original.length)).toEqual(original);
	expect(updated.subarray(original.length).toString()).toMatch(/^\s+Host lab$/m);
	expectMode(path, 0o640);
	expect(readdirSync(dir)).toEqual(["config"]);
});

test("a jump host used only by another machine does not block direct aliases", () => {
	const { dir, path } = fixture();
	mkdirSync(dir);
	writeFileSync(path, "Host other\n  ProxyJump gateway\n");
	expect(saveAlias(path, "lab", target)).toBe("lab");
});

for (const [line, reason] of [
	["Host *\n ProxyJump gateway", /conflict/],
	["hOsT = old LAB # ignored", /already exists/],
	["Host *\n User another", /conflict/],
	["Host l?b\n Port 22", /conflict/],
	["Host *\n HostName elsewhere.invalid", /conflict/],
	["Include=missing/*.conf", /include/i],
	["CanonicalizeHostname always", /canonicalize/i],
	["ProxyCommand false", /proxycommand/i],
	["BadFixtureOption yes", /validate/],
] as const) {
	test(`refuses ${line.replaceAll("\n", " ")} without writing`, () => {
		const { dir, path } = fixture();
		mkdirSync(dir);
		writeFileSync(path, line);
		expect(() => saveAlias(path, "lab", target)).toThrow(reason);
		expect(readFileSync(path, "utf8")).toBe(line);
		expect(readdirSync(dir)).toEqual(["config"]);
	});
}

test("rejects Match before OpenSSH can evaluate its command", () => {
	const { home, dir, path } = fixture();
	mkdirSync(dir);
	const marker = join(home, "executed");
	writeFileSync(path, `  mAtCh=exec "touch '${marker}'"\n`);
	expect(() => saveAlias(path, "lab", target)).toThrow(/match/i);
	expect(existsSync(marker)).toBe(false);
});

test("unsafe fields cannot create files or inject directives", () => {
	const { dir, path } = fixture();
	for (const alias of ["-F", "*", "a b", "x\nHost y", "!lab", "a#b"]) {
		expect(() => saveAlias(path, alias, target)).toThrow(/unsafe/i);
	}
	for (const override of [
		{ host: "%h" }, { host: "-bad" }, { user: "a\nPort 22" },
		{ port: "0" }, { port: "65536" }, { port: "22 extra" },
	]) {
		expect(() => saveAlias(path, "lab", { ...target, ...override })).toThrow(/unsafe/i);
	}
	expect(existsSync(dir)).toBe(false);
});

test("refuses alternate paths, linked directories, linked files and writable configs", () => {
	const { home, dir, path } = fixture();
	const other = join(home, "other");
	mkdirSync(other);
	const file = join(other, "config");
	writeFileSync(file, "# untouched");
	expect(() => saveAlias(file, "lab", target)).toThrow();
	symlinkSync(other, dir, "junction");
	expect(() => saveAlias(path, "lab", target)).toThrow(/unsafe/i);
	rmSync(dir);
	mkdirSync(dir);
	if (linkFile(file, path)) {
		expect(() => saveAlias(path, "lab", target)).toThrow(/unsafe/i);
		rmSync(path);
	}
	linkSync(file, path);
	expect(() => saveAlias(path, "lab", target)).toThrow(/unsafe/i);
	rmSync(path);
	writeFileSync(path, "# original");
	chmodSync(path, 0o666);
	if (!windows) expect(() => saveAlias(path, "lab", target)).toThrow(/unsafe/i);
	expect(readFileSync(file, "utf8")).toBe("# untouched");
	expect(readFileSync(path, "utf8")).toBe("# original");
});
