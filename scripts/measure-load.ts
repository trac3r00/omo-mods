// Resolve host packages from the global senpi installation via NODE_PATH.
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const child = `
import { mock } from "bun:test";
const pi = new Proxy({ events: { on: () => () => {}, emit: () => {} } }, {
	get(target, key) {
		if (key === "events") return target.events;
		return () => {};
	},
});
// A running OmO has its own TUI and engine loaded already; only what omo-mods adds is timed.
const tui = await import(process.env.OMO_MODS_TUI_ENTRY!);
mock.module("@earendil-works/pi-tui", () => tui);
await import("@code-yeongyu/senpi").catch(() => undefined);
const start = performance.now();
const extension = await import(${JSON.stringify(entry)});
await extension.default(pi);
process.stdout.write(JSON.stringify({ elapsedMs: performance.now() - start }) + "\\n");
`;

function measure(profile: "full" | "lite"): number[] {
	const agentDir = mkdtempSync(join(tmpdir(), `omo-mods-${profile}-`));
	const dataDir = join(agentDir, "omo-mods");
	mkdirSync(dataDir, { recursive: true });
	writeFileSync(join(dataDir, "modules.json"), JSON.stringify({ profile, enabled: [], disabled: [] }));
	try {
		return Array.from({ length: 5 }, () => {
			const result = spawnSync(process.execPath, ["-e", child], {
				cwd: root,
				encoding: "utf8",
				env: {
					...process.env,
					NODE_PATH: join(process.env.HOME ?? "", ".bun", "install", "global", "node_modules"),
					OMO_MODS_TUI_ENTRY: join(process.env.HOME ?? "", ".bun", "install", "global", "node_modules", "@earendil-works", "pi-tui", "dist", "index.js"),
					OMO_CODING_AGENT_DIR: agentDir,
					OMO_MODS_DISABLE: "",
				},
			});
			if (result.status !== 0) throw new Error(result.stderr || `bun exited ${result.status}`);
			const lines = result.stdout.trim().split("\n");
			const last = lines.at(-1);
			if (!last) throw new Error("measurement subprocess returned no output");
			const value = JSON.parse(last) as { elapsedMs: number };
			return value.elapsedMs;
		});
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
}

function median(values: readonly number[]): number {
	const ordered = [...values].sort((a, b) => a - b);
	return ordered[Math.floor(ordered.length / 2)] ?? 0;
}

const fullMs = median(measure("full"));
const liteMs = median(measure("lite"));
process.stdout.write(`${JSON.stringify({ fullMs, liteMs, ratio: liteMs / fullMs })}\n`);
