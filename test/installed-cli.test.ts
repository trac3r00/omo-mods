import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

test("package manifest points at the shipped Node-loadable CLI", () => {
	const root = join(import.meta.dir, "..");
	const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
		bin?: Record<string, string>;
		files?: string[];
	};
	const entry = manifest.bin?.["omo-extension"];
	expect(entry).toBe("./dist/bin/omo-extension.js");
	expect(manifest.files).toContain("dist");
	expect(readFileSync(join(root, entry?.replace(/^\.\//, "") ?? ""), "utf8")).toContain("#!/usr/bin/env node");
});
