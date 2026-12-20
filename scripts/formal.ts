#!/usr/bin/env bun
import { relative, resolve } from "node:path";
import { checkModel, loadModels, selectedModels } from "../src/modules/intelligence/formal.ts";

const root = process.cwd();
const args = process.argv.slice(2);
try {
	if (args.length && (args[0] !== "--changed" || args.length === 1)) {
		throw new Error("Usage: bun scripts/formal.ts [--changed path ...]");
	}
	const changed = args.length ? args.slice(1).map((path) => relative(root, resolve(path)).replaceAll("\\", "/")) : undefined;
	const models = selectedModels(loadModels(root), changed);
	if (!models.length) console.log("TLA-ts skipped: no mapped changes");
	for (const model of models) {
		const result = await checkModel(model, { root });
		console.log(`${model} [${result.status}] ${result.detail}`);
		if (result.status !== "bounded") process.exitCode = 1;
	}
} catch (error) {
	console.error("TLA-ts inconclusive:", error instanceof Error ? error.message : String(error));
	process.exitCode = 2;
}
