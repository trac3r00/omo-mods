import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { installAppMods } from "../src/modules/herdr/app-mods.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture(): { source: string; target: string } {
	const root = mkdtempSync(join(tmpdir(), "herdr-app-mods-"));
	dirs.push(root);
	const source = join(root, "source");
	mkdirSync(join(source, "mods", "omo-quota"), { recursive: true });
	mkdirSync(join(source, "layouts"), { recursive: true });
	writeFileSync(join(source, "mods", "omo-quota", "main.js"), "export default 1;\n");
	writeFileSync(join(source, "layouts", "omo-main.json"), "{}\n");
	const target = join(root, "herdr-app");
	mkdirSync(target);
	return { source, target };
}

test("installs the shipped files and data paths, then writes nothing while they match", () => {
	const { source, target } = fixture();
	expect(installAppMods("/data/omo-mods", { source, target }).sort()).toEqual([
		join("layouts", "omo-main.json"),
		join("mods", "omo-agent-view", "paths.json"),
		join("mods", "omo-agents", "paths.json"),
		join("mods", "omo-bots", "paths.json"),
		join("mods", "omo-plugins", "paths.json"),
		join("mods", "omo-quota", "main.js"),
		join("mods", "omo-quota", "paths.json"),
		join("mods", "omo-render", "paths.json"),
		join("mods", "omo-runners", "paths.json"),
		join("mods", "omo-session", "paths.json"),
		join("mods", "omo-tabs", "paths.json"),
	]);
	expect(readFileSync(join(target, "mods", "omo-quota", "main.js"), "utf8")).toBe("export default 1;\n");
	expect(JSON.parse(readFileSync(join(target, "mods", "omo-session", "paths.json"), "utf8"))).toEqual({ dataDir: "/data/omo-mods" });
	expect(JSON.parse(readFileSync(join(target, "mods", "omo-quota", "paths.json"), "utf8"))).toEqual({
		dataDir: "/data/omo-mods",
		cliPath: join(dirname(source), "dist", "bin", "omo-mods.js"),
		bunPath: join(process.env.BUN_INSTALL ?? join(homedir(), ".bun"), "bin", "bun"),
	});
	expect(readdirSync(join(target, "mods", "omo-quota")).filter((name) => name.startsWith("."))).toEqual([]);
	expect(installAppMods("/data/omo-mods", { source, target })).toEqual([]);

	writeFileSync(join(target, "mods", "omo-quota", "main.js"), "edited\n");
	expect(installAppMods("/data/omo-mods", { source, target })).toEqual([join("mods", "omo-quota", "main.js")]);
});

test("removes files earlier versions installed and this one no longer ships", () => {
	const { source, target } = fixture();
	mkdirSync(join(target, "mods", "omo-browser"), { recursive: true });
	writeFileSync(join(target, "mods", "omo-browser", "main.js"), "old\n");
	mkdirSync(join(target, "mods", "omo-phone"), { recursive: true });
	writeFileSync(join(target, "mods", "omo-phone", "paths.json"), "{}\n");
	mkdirSync(join(target, "mods", "omo-files"), { recursive: true });
	writeFileSync(join(target, "mods", "omo-files", "mentions.js"), "retired\n");
	writeFileSync(join(target, "mods", "omo-files", "main.js"), "current\n");
	mkdirSync(join(target, "mods", "omo-agents"), { recursive: true });
	writeFileSync(join(target, "mods", "omo-agents", "bots.js"), "retired\n");
	mkdirSync(join(target, "mods", "files"), { recursive: true });
	writeFileSync(join(target, "mods", "files", "main.js"), "herdr's own\n");
	expect(installAppMods("/data/omo-mods", { source, target })).toContain(join("mods", "omo-browser"));
	expect(existsSync(join(target, "mods", "omo-browser"))).toBe(false);
	expect(existsSync(join(target, "mods", "omo-phone"))).toBe(false);
	expect(existsSync(join(target, "mods", "omo-files", "mentions.js"))).toBe(false);
	expect(existsSync(join(target, "mods", "omo-agents", "bots.js"))).toBe(false);
	expect(readFileSync(join(target, "mods", "omo-files", "main.js"), "utf8")).toBe("current\n");
	expect(readFileSync(join(target, "mods", "files", "main.js"), "utf8")).toBe("herdr's own\n");
});

test("leaves a machine without Herdr.app alone", () => {
	const { source, target } = fixture();
	rmSync(target, { recursive: true });
	expect(installAppMods("/data/omo-mods", { source, target })).toEqual([]);
	expect(existsSync(target)).toBe(false);
});
