// Talks to the Web tab's engine from outside the panel (the OmO `web` tool, the CLI): finds it through
// <mod>/.run/engine.json, starting it detached when it isn't running, and makes one agent call.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const webModDir = (appHome = process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app")): string => join(appHome, "mods", "omo-web");

interface EngineInfo { port: number; token: string }

async function engineInfo(mod: string): Promise<EngineInfo | null> {
	const file = Bun.file(join(mod, ".run", "engine.json"));
	return (await file.exists()) ? (await file.json() as EngineInfo) : null;
}

function open(info: EngineInfo): Promise<WebSocket> {
	return new Promise((resolve, reject) => {
		const ws = new WebSocket(`ws://127.0.0.1:${info.port}/?token=${info.token}`);
		ws.onopen = () => resolve(ws);
		ws.onerror = () => reject(new Error("engine not reachable"));
	});
}

/** A socket to the running engine, starting one when there is none (it needs Herdr's omo-web mod installed). */
export async function connectEngine(mod = webModDir(), startMs = 15_000): Promise<WebSocket> {
	const existing = await engineInfo(mod);
	if (existing) { try { return await open(existing); } catch { /* stale engine.json: start a new engine below */ } }
	const server = join(mod, "engine", "server.ts");
	if (!existsSync(server)) throw new Error(`The Web tab isn't installed (${server} missing): run omo-mods herdr install`);
	Bun.spawn(["/bin/sh", "-c", 'mkdir -p "$3"; nohup "$0" "$1" >> "$2" 2>&1 < /dev/null &', process.execPath, server, join(mod, ".run", "engine.log"), join(mod, ".run")], { stdio: ["ignore", "ignore", "ignore"] });
	const end = Date.now() + startMs;
	while (Date.now() < end) {
		await Bun.sleep(200);
		const info = await engineInfo(mod);
		if (info && info !== existing) { try { return await open(info); } catch { /* still starting */ } }
	}
	throw new Error("The web engine did not start (see .run/engine.log in the omo-web mod)");
}

/** One agent call ({@link AGENT_OPS} in server.ts); resolves with its data or rejects with the engine's error. */
export async function callEngine(op: string, args: Record<string, unknown> = {}, timeoutMs = 60_000): Promise<Record<string, unknown>> {
	const ws = await connectEngine();
	const rid = crypto.randomUUID();
	try {
		return await new Promise((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error(`${op} timed out after ${timeoutMs / 1000}s`)), timeoutMs);
			ws.onmessage = (m) => {
				const msg = JSON.parse(String(m.data));
				if (msg.t === "error" && !msg.rid) { clearTimeout(timer); reject(new Error(msg.message)); }
				if (msg.t !== "result" || msg.rid !== rid) return;
				clearTimeout(timer);
				if (msg.ok) resolve(msg.data ?? {}); else reject(new Error(msg.error));
			};
			// The engine answers "ready" (or why it can't run) first; the call goes after.
			const send = () => ws.send(JSON.stringify({ t: "call", rid, op, args }));
			const first = ws.onmessage;
			ws.onmessage = (m) => { const msg = JSON.parse(String(m.data)); if (msg.t === "ready") { ws.onmessage = first; send(); } else first?.call(ws, m); };
		});
	} finally {
		ws.close();
	}
}
