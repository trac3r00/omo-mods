import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const windows = process.platform === "win32";
const bin = process.env.OMO_MODS_BIN_DIR || join(homedir(), ".local", "bin");
const plugin = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "skills", "mods");
const names = ["omo", "claude"];

function adapter(name) {
	if (name === "claude") {
		const manifest = join(plugin, "package.json");
		if (!lstatSync(plugin, { throwIfNoEntry: false })?.isSymbolicLink() || !existsSync(manifest)) return null;
		const pkg = JSON.parse(readFileSync(manifest, "utf8"));
		if (pkg?.name !== "claude-mods") return null;
		return windows ? [process.execPath, join(plugin, "src", "cli.ts")] : [join(plugin, "bin", "claude-mods")];
	}
	const command = join(bin, windows ? "omo-mods.cmd" : "omo-mods");
	if (!existsSync(command)) return null;
	const script = readFileSync(command, "utf8").replaceAll("\\", "/");
	if (!windows) return script.includes("/dist/bin/omo-mods.js") ? [command] : null;
	const entry = script.match(/"([^"]+\/dist\/bin\/omo-mods\.js)"/i)?.[1];
	return entry ? [process.execPath, entry.replace(/^%USERPROFILE%/i, () => homedir())] : null;
}

function probe([command, ...args]) {
	const result = spawnSync(command, args, { encoding: "utf8", timeout: 15000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
	const code = result.error?.code;
	const state = code === "ENOENT" ? "missing" : code === "ETIMEDOUT" ? "timeout" :
		!result.error && result.status === 0 ? "ok" : "failed";
	return { state, stdout: result.stdout || "", stderr: result.stderr || "" };
}

function signIn(name) {
	const result = probe(name === "omo" ? ["omo", "whoami"] : ["claude", "auth", "status", "--json"]);
	if (name === "omo") {
		const text = `${result.stdout}\n${result.stderr}`;
		if (/not signed in/i.test(text)) return "signed out";
		if (/cannot access linux secret service/i.test(text)) return "Secret Service unavailable";
		if (/keychain is locked/i.test(text)) return "keychain locked";
		return result.state;
	}
	if (result.stdout.trim()) {
		try {
			const auth = JSON.parse(result.stdout);
			if (auth?.loggedIn === false) return "signed out";
			if (auth?.loggedIn === true) return result.state;
		} catch (error) {
			if (!(error instanceof SyntaxError)) throw error;
			return "invalid auth response";
		}
	}
	return result.state === "ok" ? "unknown" : result.state;
}

function diagnose(name) {
	const host = probe([name, "--version"]);
	const auth = host.state === "ok" ? signIn(name) : "not checked";
	const checks = name === "omo" ? ["doctor", "--json"] : ["status"];
	let mods;
	try {
		const cmd = adapter(name);
		mods = cmd ? probe([...cmd, ...checks]).state : "not installed";
	} catch (error) {
		if (!(error instanceof SyntaxError) && !error.code) throw error;
		mods = "invalid registration";
	}
	const version = host.state === "ok" ? host.stdout.match(/\b\d+\.\d+\.\d+\b/)?.[0] : undefined;
	return { name, cli: host.state, version, auth, mods };
}

function main([action, ...args]) {
	if (action === "doctor" && (!args.length || (args.length === 1 && args[0] === "--json"))) {
		const services = names.map(diagnose);
		const enabled = services.filter(s => s.mods !== "not installed");
		const ok = enabled.length > 0 && enabled.every(s => s.cli === "ok" && s.auth === "ok" && s.mods === "ok");
		if (args.length) console.log(JSON.stringify({ ok, services }));
		else for (const s of services) console.log(`${s.name}: CLI ${s.version ?? s.cli} | sign-in: ${s.auth} | mods: ${s.mods}`);
		return ok ? 0 : 1;
	}
	if (action === "status" && !args.length) {
		const active = names.filter(adapter);
		console.log(active.length === 2 ? "both" : active[0] ?? "none");
		return 0;
	}
	if (names.includes(action)) {
		const cmd = adapter(action);
		if (!cmd) {
			console.error(`agent-mods: ${action} mods are not installed.`);
			return 1;
		}
		const [command, ...prefix] = cmd;
		const child = spawnSync(command, [...prefix, ...args], { stdio: "inherit" });
		if (child.error) {
			console.error(`agent-mods: ${action} launcher failed (${child.error.code}).`);
			return 1;
		}
		return child.status ?? 1;
	}
	console.error("Usage: agent-mods status | doctor [--json] | omo <args...> | claude <args...>");
	return 2;
}

try {
	process.exitCode = main(process.argv.slice(2));
} catch (error) {
	if (!(error instanceof SyntaxError) && !error.code) throw error;
	console.error(`agent-mods: Cannot read component registration (${error.code || "invalid JSON"}).`);
	process.exitCode = 1;
}
