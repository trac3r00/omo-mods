#!/usr/bin/env node
// Generates the shared parts of the four *-init skills from one template.
// Per-model identity gates, scope lines and model-specific guidance live in
// scripts/init-skills/models.json; vendor references stay hand-maintained per package.
//   node scripts/build-init-skills.mjs          write skills/<name>/SKILL.md and assets/task-contract.md
//   node scripts/build-init-skills.mjs --check  exit 1 and list drifted files without writing
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "scripts", "init-skills");

/** Returns every generated file as { path, text }, relative to the repository root. */
export function renderInitSkills() {
	const template = readFileSync(join(source, "SKILL.template.md"), "utf8");
	const contract = readFileSync(join(source, "task-contract.md"), "utf8");
	const models = JSON.parse(readFileSync(join(source, "models.json"), "utf8"));
	return models.flatMap((model) => {
		const skill = template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
			if (typeof model[key] !== "string") throw new Error(`${model.name}: missing template value ${key}`);
			return model[key];
		});
		return [
			{ path: join("skills", model.name, "SKILL.md"), text: skill },
			{ path: join("skills", model.name, "assets", "task-contract.md"), text: contract },
		];
	});
}

/** Paths whose committed bytes differ from the generated output. */
export function driftedInitSkills() {
	return renderInitSkills()
		.filter(({ path, text }) => {
			try {
				return readFileSync(join(root, path), "utf8") !== text;
			} catch {
				return true;
			}
		})
		.map(({ path }) => path);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	if (process.argv.includes("--check")) {
		const drifted = driftedInitSkills();
		for (const path of drifted) console.error(`drifted: ${path}`);
		process.exitCode = drifted.length ? 1 : 0;
	} else {
		for (const { path, text } of renderInitSkills()) writeFileSync(join(root, path), text);
	}
}
