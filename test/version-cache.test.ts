import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkOmoUpdate, compareReleaseVersions } from "../src/shared/omo-update.ts";
import { brandFromCommandLine, omoVersion } from "../src/shared/paths.ts";
import { omoVersionLabel, readOmoVersionInfo, refreshOmoVersionInfo, versionCachePath } from "../src/shared/version.ts";

const dirs: string[] = [];
const previousBrand = process.env.SENPI_BRAND;
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	if (previousBrand === undefined) delete process.env.SENPI_BRAND;
	else process.env.SENPI_BRAND = previousBrand;
});

function tempCache(): string {
	const dir = mkdtempSync(join(tmpdir(), "omo-mods-version-"));
	dirs.push(dir);
	return join(dir, "version.json");
}

function branded(version: string): void {
	process.env.SENPI_BRAND = JSON.stringify({ name: "OmO", displayVersion: version });
}

describe("running OmO version", () => {
	test("sessions on different OmO versions keep separate update-check caches", () => {
		expect(versionCachePath("5.1.48")).not.toBe(versionCachePath("5.1.51"));
		expect(versionCachePath("5.1.48")).toEndWith("version-5.1.48.json");
		expect(versionCachePath("../x")).toEndWith("version-.._x.json");
	});

	test("the launch brand is read back from a ps -E command line, braces and quotes inside strings included", () => {
		const brand = JSON.stringify({ name: "OmO", displayVersion: "5.1.48", note: "a } and a \" inside", update: { command: "bun add -g omo-ai" } });
		const line = `/bin/bun /x/cli.js --extension /p TERM=xterm SENPI_BRAND=${brand} SHELL=/bin/zsh`;
		expect(brandFromCommandLine(line)).toBe(brand);
		expect(brandFromCommandLine("/bin/bun /x/cli.js TERM=xterm")).toBeUndefined();
	});

	test("an OmO update installed after the process started does not change the version it reports", () => {
		const holder = globalThis as unknown as Record<symbol, string | undefined>;
		const key = Symbol.for("omo-mods.runningOmoVersion");
		const saved = { brand: process.env.SENPI_BRAND, root: process.env.OMO_AI_ROOT, held: holder[key] };
		const root = mkdtempSync(join(tmpdir(), "omo-mods-omo-ai-"));
		dirs.push(root);
		try {
			delete process.env.SENPI_BRAND;
			process.env.OMO_AI_ROOT = root;
			holder[key] = undefined;
			writeFileSync(join(root, "package.json"), JSON.stringify({ name: "omo-ai", version: "5.1.48" }));
			expect(omoVersion()).toBe("5.1.48");
			writeFileSync(join(root, "package.json"), JSON.stringify({ name: "omo-ai", version: "5.1.51" }));
			expect(omoVersion()).toBe("5.1.48");
		} finally {
			holder[key] = saved.held;
			if (saved.root === undefined) delete process.env.OMO_AI_ROOT;
			else process.env.OMO_AI_ROOT = saved.root;
			if (saved.brand !== undefined) process.env.SENPI_BRAND = saved.brand;
		}
	});
});

describe("OmO update check", () => {
	test("orders stable releases and refuses to order prereleases", () => {
		expect(compareReleaseVersions("5.1.46", "5.1.45")).toBeGreaterThan(0);
		expect(compareReleaseVersions("5.1.45", "5.1.45")).toBe(0);
		expect(compareReleaseVersions("5.1.46-beta.1", "5.1.45")).toBeUndefined();
	});

	test("the host channel wins and is not overridden by the registry", async () => {
		let fetched = false;
		const result = await checkOmoUpdate("5.1.45", {
			hostCheck: async () => ({ version: "5.1.46", packageName: "omo-ai" }),
			fetchImpl: async () => {
				fetched = true;
				return new Response("{}");
			},
		});
		expect(result).toEqual({ available: "5.1.46", source: "host" });
		expect(fetched).toBe(false);
	});

	test("a host answer that names another package does not hide a newer omo-ai release", async () => {
		const result = await checkOmoUpdate("5.1.45", {
			hostCheck: async () => ({ version: "2026.10.24-1", packageName: "@code-yeongyu/senpi" }),
			fetchImpl: async () => new Response(JSON.stringify({ "dist-tags": { latest: "5.1.46" } }), { status: 200, headers: { "content-type": "application/json" } }),
		});
		expect(result).toEqual({ available: "5.1.46", source: "registry" });
	});

	test("a missing host checker falls back to the npm latest tag", async () => {
		const result = await checkOmoUpdate("5.1.45", {
			hostCheck: async () => {
				throw new Error("host unavailable");
			},
			fetchImpl: async () => new Response(JSON.stringify({ "dist-tags": { latest: "5.1.46" } }), { status: 200, headers: { "content-type": "application/json" } }),
		});
		expect(result).toEqual({ available: "5.1.46", source: "registry" });
	});

	test("a prerelease build is never pointed at a stable registry release", async () => {
		let fetched = false;
		const result = await checkOmoUpdate("5.1.46-beta.1", {
			hostCheck: async () => {
				throw new Error("host unavailable");
			},
			fetchImpl: async () => {
				fetched = true;
				return new Response(JSON.stringify({ "dist-tags": { latest: "5.1.46" } }));
			},
		});
		expect(result).toEqual({ source: "none" });
		expect(fetched).toBe(false);
	});
});

describe("shared version cache", () => {
	test("writes, reads, reuses, and expires a version answer", async () => {
		branded("5.1.45");
		const cachePath = tempCache();
		let checks = 0;
		const first = await refreshOmoVersionInfo({
			cachePath,
			now: 1_000,
			check: async () => {
				checks++;
				return { available: "5.1.46", source: "host" };
			},
		});
		expect(first).toMatchObject({ current: "5.1.45", available: "5.1.46", source: "host" });
		expect(readOmoVersionInfo(2_000, cachePath)).toMatchObject({ current: "5.1.45", available: "5.1.46" });
		const cached = await refreshOmoVersionInfo({
			cachePath,
			now: 2_000,
			check: async () => {
				checks++;
				return { available: "9.9.9", source: "host" };
			},
		});
		expect(cached.available).toBe("5.1.46");
		expect(checks).toBe(1);
		const stale = readOmoVersionInfo(1_000 + 25 * 60 * 60_000, cachePath);
		expect(stale.current).toBe("5.1.45");
		expect(stale.available).toBeUndefined();
		const forced = await refreshOmoVersionInfo({
			cachePath,
			now: 3_000,
			force: true,
			check: async () => ({ source: "host" }),
		});
		expect(forced.available).toBeUndefined();
		expect(checks).toBe(1);
	});

	test("a failed source is not cached as a successful no-update answer", async () => {
		branded("5.1.45");
		const cachePath = tempCache();
		const result = await refreshOmoVersionInfo({ cachePath, now: 1_000, check: async () => ({ source: "none" }) });
		expect(result).toEqual({ current: "5.1.45" });
		expect(existsSync(cachePath)).toBe(false);
	});

	test("the display label names the current and available versions", () => {
		expect(omoVersionLabel({ current: "5.1.45", available: "5.1.46" })).toBe("OmO 5.1.45 (available 5.1.46)");
		expect(omoVersionLabel({ current: "5.1.45" })).toBe("OmO 5.1.45");
		expect(omoVersionLabel({})).toBeUndefined();
	});
});
