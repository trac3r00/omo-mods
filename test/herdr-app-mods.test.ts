import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, win32 } from "node:path";
import { herdrAppHome, installAppMods } from "../src/modules/herdr/app-mods.ts";
import { commandOnPath } from "../src/shared/paths.ts";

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

test("Herdr uses its explicit home, then XDG, then the Windows profile rather than AppData or a shell HOME", () => {
	const env = { USERPROFILE: "C:\\Users\\A B", HOME: "/home/shell", APPDATA: "D:\\Roaming", HERDR_APP_HOME: "", XDG_CONFIG_HOME: "" };
	expect(herdrAppHome(env, "win32")).toBe("C:\\Users\\A B\\.config\\herdr-app");
	env.XDG_CONFIG_HOME = "D:\\My config";
	expect(herdrAppHome(env, "win32")).toBe("D:\\My config\\herdr-app");
	env.HERDR_APP_HOME = "E:\\Custom Herdr";
	expect(herdrAppHome(env, "win32")).toBe("E:\\Custom Herdr");
});

test("installs only panel assets and gives Windows panels slash-addressable data and native executable paths", () => {
	const { source, target } = fixture();
	mkdirSync(join(source, "themes"));
	writeFileSync(join(source, "themes", "night.json"), "{}\n");
	mkdirSync(join(source, "tools"));
	writeFileSync(join(source, "tools", "handler.js"), "private\n");
	const options = { source, target, platform: "win32", env: { USERPROFILE: "C:\\Users\\A B", BUN_INSTALL: "D:\\Bun Home" } } as const;
	const data = "C:\\Users\\A B\\.omo\\agent\\omo-mods";
	installAppMods(data, options);
	expect(readFileSync(join(target, "mods", "omo-quota", "main.js"), "utf8")).toBe("export default 1;\n");
	expect(readFileSync(join(target, "layouts", "omo-main.json"), "utf8")).toBe("{}\n");
	expect(readFileSync(join(target, "themes", "night.json"), "utf8")).toBe("{}\n");
	expect(existsSync(join(target, "tools"))).toBe(false);
	const paths = (mod: string) => JSON.parse(readFileSync(join(target, "mods", mod, "paths.json"), "utf8"));
	const dataDir = "C:/Users/A B/.omo/agent/omo-mods";
	for (const mod of ["omo-quota", "omo-runners", "omo-machines"]) {
		expect(paths(mod)).toEqual({
			dataDir,
			cliPath: win32.join(dirname(source), "dist", "bin", "omo-mods.js"),
			bunPath: "D:\\Bun Home\\bin\\bun.exe",
		});
	}
	expect(paths("omo-sidebar-agents")).toEqual({ dataDir });
	expect(installAppMods(data, options)).toEqual([]);

	mkdirSync(join(dirname(source), "bin"));
	writeFileSync(join(dirname(source), "bin", "omo-mods.ts"), "");
	installAppMods(data, { ...options, env: { USERPROFILE: options.env.USERPROFILE } });
	expect(paths("omo-quota")).toEqual({
		dataDir,
		cliPath: win32.join(dirname(source), "bin", "omo-mods.ts"),
		bunPath: "C:\\Users\\A B\\.bun\\bin\\bun.exe",
	});
});

test("installs the shipped files and data paths, then writes nothing while they match", () => {
	const { source, target } = fixture();
	const ownBun = join(process.env.BUN_INSTALL || join(homedir(), ".bun"), "bin", process.platform === "win32" ? "bun.exe" : "bun");
	expect(installAppMods("/data/omo-mods", { source, target }).sort()).toEqual([
		join("layouts", "omo-main.json"),
		join("mods", "omo-agent-view", "paths.json"),
		join("mods", "omo-agents", "paths.json"),
		join("mods", "omo-bots", "paths.json"),
		join("mods", "omo-machines", "paths.json"),
		join("mods", "omo-plugins", "paths.json"),
		join("mods", "omo-quota", "main.js"),
		join("mods", "omo-quota", "paths.json"),
		join("mods", "omo-render", "paths.json"),
		join("mods", "omo-runners", "paths.json"),
		join("mods", "omo-session", "paths.json"),
		join("mods", "omo-sidebar-agents", "paths.json"),
		join("mods", "omo-tabs", "paths.json"),
	]);
	expect(readFileSync(join(target, "mods", "omo-quota", "main.js"), "utf8")).toBe("export default 1;\n");
	expect(JSON.parse(readFileSync(join(target, "mods", "omo-session", "paths.json"), "utf8"))).toEqual({ dataDir: "/data/omo-mods" });
	expect(JSON.parse(readFileSync(join(target, "mods", "omo-quota", "paths.json"), "utf8"))).toEqual({
		dataDir: "/data/omo-mods",
		cliPath: join(dirname(source), "dist", "bin", "omo-mods.js"),
		bunPath: existsSync(ownBun) ? ownBun : commandOnPath("bun"),
	});
	expect(readdirSync(join(target, "mods", "omo-quota")).filter((name) => name.startsWith("."))).toEqual([]);
	expect(installAppMods("/data/omo-mods", { source, target })).toEqual([]);

	writeFileSync(join(target, "mods", "omo-quota", "main.js"), "edited\n");
	expect(installAppMods("/data/omo-mods", { source, target })).toEqual([join("mods", "omo-quota", "main.js")]);
});

test("a local checkout does not replace Herdr's generated types and editor settings on startup", () => {
	const { source, target } = fixture();
	const panel = join("mods", "omo-quota");
	mkdirSync(join(target, panel), { recursive: true });
	for (const name of ["gpui-kit.d.ts", "jsconfig.json"]) {
		writeFileSync(join(source, panel, name), "checkout");
		writeFileSync(join(target, panel, name), "host");
	}
	installAppMods("/data", { source, target });
	for (const name of ["gpui-kit.d.ts", "jsconfig.json"]) expect(readFileSync(join(target, panel, name), "utf8")).toBe("host");
});

test.each(["remote.js", "watch.js", "claude.js"])("every installed panel can resolve its own %s before its entry point reloads", (name) => {
	const { target } = fixture();
	const written = installAppMods("/data", { target });
	const shared = readFileSync(join(target, "mods", "omo-session", name), "utf8");
	const dashboard = written.indexOf(join("mods", "omo-session", "dashboard.js"));
	expect(dashboard).toBeGreaterThanOrEqual(0);
	expect(dashboard).toBeLessThan(written.indexOf(join("mods", "omo-session", "main.js")));
	const machinesHelper = written.indexOf(join("mods", "omo-machines", "machines.js"));
	expect(machinesHelper).toBeGreaterThanOrEqual(0);
	expect(machinesHelper).toBeLessThan(written.indexOf(join("mods", "omo-machines", "main.js")));
	const machinesStore = written.indexOf(join("mods", "omo-machines", "store.js"));
	expect(machinesStore).toBeGreaterThanOrEqual(0);
	expect(machinesStore).toBeLessThan(written.indexOf(join("mods", "omo-machines", "main.js")));
	const users = written.filter(path => path.endsWith(".js") && readFileSync(join(target, path), "utf8").includes(`from "./${name}"`)).sort();
	const expected = name === "remote.js"
		? ["omo-agent-view/claude.js", "omo-agent-view/main.js", "omo-agents/claude.js", "omo-agents/main.js", "omo-bots/session.js", "omo-changes/main.js", "omo-files/main.js", "omo-git/repo.js", "omo-plugins/claude.js", "omo-plugins/main.js", "omo-quota/main.js", "omo-runners/claude.js", "omo-runners/main.js", "omo-session/claude.js", "omo-session/main.js", "omo-sidebar-agents/main.js"]
		: name === "claude.js" ? ["omo-agent-view/main.js", "omo-agents/main.js", "omo-plugins/main.js", "omo-runners/main.js", "omo-session/main.js"]
		: ["omo-agent-view/main.js", "omo-agents/main.js", "omo-bots/session.js", "omo-plugins/main.js", "omo-quota/main.js", "omo-session/main.js", "omo-sidebar-agents/main.js"];
	expect(users).toEqual(expected.map(path => join("mods", path)));
	for (const file of users) {
		const copy = join(dirname(file), name);
		expect(readFileSync(join(target, copy), "utf8")).toBe(shared);
		expect(written.indexOf(copy)).toBeLessThan(written.indexOf(file));
	}
	expect(installAppMods("/data", { target })).toEqual([]);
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

test("panels start the Bun this computer has when it is not in Bun's default folder", () => {
	const { source, target } = fixture();
	const bin = join(source, "..", "bin");
	const program = join(bin, process.platform === "win32" ? "bun.exe" : "bun");
	mkdirSync(bin, { recursive: true });
	writeFileSync(program, "", { mode: 0o755 });
	const env = { ...process.env, HOME: join(source, "nobody"), USERPROFILE: join(source, "nobody"), BUN_INSTALL: "", PATH: bin, Path: bin };
	installAppMods("/data/omo-mods", { source, target, env });
	expect(JSON.parse(readFileSync(join(target, "mods", "omo-quota", "paths.json"), "utf8")).bunPath).toBe(program);
});
