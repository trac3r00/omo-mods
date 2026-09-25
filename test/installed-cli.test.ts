import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

test("compiled CLI executes from node_modules without TypeScript stripping", async () => {
	const root = mkdtempSync(join(tmpdir(), "omo-installed-cli-"));
	try {
		const pkg = join(root, "node_modules", "omo-extension");
		mkdirSync(pkg, { recursive: true });
		cpSync(join(import.meta.dir, "..", "dist"), join(pkg, "dist"), { recursive: true });
		writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "omo-extension", type: "module" }));
		const run = promisify(execFile);
		const cli = join(pkg, "dist", "bin", "omo-extension.js");
		const env = { ...process.env, OMO_CODING_AGENT_DIR: join(root, "agent"), HERDR_ENV: "" };
		const result = await run("node", [cli, "usage", "json"], { env, timeout: 20_000 });
		expect(JSON.parse(result.stdout).providers).toEqual([]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}, 25_000);
