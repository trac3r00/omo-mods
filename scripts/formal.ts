#!/usr/bin/env bun
import { relative, resolve } from "node:path";
import { realpathSync, statSync } from "node:fs";

const root = process.cwd();
const args = process.argv.slice(2);
async function run() {
	if (args[0] === "--check-updates" || args[0] === "--update") {
		const { manage } = await import("./formal-update.ts");
		return manage(args);
	}
	const replay = args[0] === "--replay";
	if (replay) args.shift();
	if (args.length && (args[0] !== "--changed" || args.length === 1)) {
		throw new Error("Usage: bun run unified-TLA [--replay] [--changed path ...] | --check-updates [engine] | --update engine [x.y.z]");
	}
	const { loadPlan, projectPath } = await import("../src/modules/intelligence/formal.ts");
	const { verify } = await import("../src/modules/intelligence/unified-tla.ts");
	const changed = args.length ? args.slice(1).map((path) => relative(root, resolve(path)).replaceAll("\\", "/")) : undefined;
	const result = await verify(loadPlan(root), { root, changed });
	if (!result) throw new Error("cancelled");
	console.log(result.text);
	if (result.status === "violation" || result.status === "inconclusive") process.exitCode = 1;
	if (replay && result.rows.length) {
		const tests = new Set(result.rows.flatMap(row => row.replay ? [row.replay] : []));
		if (!tests.size) throw new Error("no replay tests mapped for selected models");
		const unmapped = result.rows.filter(row => !row.replay).map(row => row.model);
		if (unmapped.length) console.log(`unified-TLA replay [unmapped] ${unmapped.join(", ")}`);
		for (const test of tests) {
			if (!projectPath(relative(realpathSync(root), realpathSync(test))) || !statSync(test).isFile()) {
				throw new Error(`Expected project-local replay test: ${test}`);
			}
			const traces = result.rows.filter(row => row.replay === test && row.status === "violation")
				.map(({ model, detail }) => ({ model, detail }));
			const child = Bun.spawn([process.execPath, "test", `./${test}`], {
				stdout: "inherit", stderr: "inherit", env: { ...process.env, UNIFIED_TLA_TRACES: JSON.stringify(traces) },
			});
			const code = await child.exited;
			console.log(`unified-TLA replay ${test} [exit ${code}] ${traces.length} counterexamples`);
			if (code !== 0) {
				console.error(`unified-TLA [failed] replay failed for ${test}`);
				process.exitCode = 1;
			}
		}
	}
}

try {
	await run();
} catch (error) {
	console.error("unified-TLA [inconclusive]", error instanceof Error ? error.message : String(error));
	process.exitCode = 2;
}
