import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { MODULE_INFO } from "../src/modules/registry.ts";
import { VERSION } from "../src/modules/intelligence/profiles.ts";

const models = ["claude-opus-5-5", "claude-fable-5-2", "claude-sonnet-5-5", "claude-haiku-5-5", "gpt-6.3-astra", "gemini-4-neon"];
const optionalModels = ["claude-opus-5-6", "claude-sonnet-5-6", "codex", "claude-fable-5-1", "gpt-6.2-sol"];
const commonModels = ["gpt-6.1-terra", "gpt-6-luna"];
const goModels = ["muse-ember-1.1", "deepseek-v4.1-flash", "deepseek-v4.1-flash-fast"];
const tag = "INTELLIGENCE_PREVIEW:";

/** Loaded last in the disposable session. Inspect the actual prompt without printing its contents. */
export default function observe(pi: ExtensionAPI): void {
	pi.on("before_agent_start", (event) => {
		const prompt = event.systemPrompt;
		const count = (s: string) => prompt.split(s).length - 1;
		console.error(tag + JSON.stringify({
			model: /^<omo-mods-intelligence version="\d+" model="([^"]+)">/.exec(prompt)?.[1],
			current: prompt.startsWith(`<omo-mods-intelligence version="${VERSION}" `),
			cores: count("<omo-mods-intelligence "), legacy: count("<omo-mods-gemini>"),
			append: count("INTELLIGENCE_APPEND_FIXTURE"), workstation: count("<workstation>"),
			skill: count("INTELLIGENCE_SKILL_FIXTURE"), tools: count("## Tool Guidelines"),
		}));
	}, { previewSafe: true });
}

async function preview(root: string, model: string, enabled: boolean, expected = model) {
	const agent = join(root, "agent");
	const modules = join(agent, "omo-mods");
	const keep = new Set(["artifacts", "handoff", ...(enabled ? ["intelligence", "gemini"] : [])]);
	writeFileSync(join(modules, "modules.json"), JSON.stringify({
		profile: "lite", enabled: [...keep], disabled: MODULE_INFO.map(m => m.id).filter(id => !keep.has(id)),
	}));
	const child = Bun.spawn([
		"omo", "--offline", "--no-session", "--no-extensions", "-e", resolve(import.meta.dir, "../src/index.ts"),
		"-e", import.meta.path, "--no-context-files", "--no-prompt-templates", "--no-skills", "--skill", join(root, "fixture"),
		"--append-system-prompt", "INTELLIGENCE_APPEND_FIXTURE", "--print-prompt-sizes", "--model", `fixture/${model}`,
	], {
		cwd: root, stdout: "pipe", stderr: "pipe", timeout: 60_000,
		env: { HOME: root, PATH: process.env.PATH, TMPDIR: root, OMO_CODING_AGENT_DIR: agent, SENPI_CODING_AGENT_DIR: agent, OMO_MODS_AUTO_REPAIR: "0", FORCE_COLOR: "0" },
	});
	const [code, out, err] = await Promise.all([
		child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
	]);
	const line = err.split("\n").find(line => line.startsWith(tag));
	if (code || !line) throw new Error(`${model}: preview failed (${code}) ${err.slice(-800)}`);
	const seen = JSON.parse(line.slice(tag.length));
	const supplement = enabled && (model === "gemini-4-hydrogen" || model === "gemini-4-carbon");
	if (seen.model !== (enabled ? expected : undefined) || seen.current !== enabled || seen.cores !== Number(enabled) || seen.legacy !== Number(supplement) ||
		seen.append !== 1 || seen.workstation !== 1 || seen.skill !== 1 || seen.tools !== 1) {
		throw new Error(`${model} enabled=${enabled}: ${line}`);
	}
	const { total } = JSON.parse(out) as { total: { bytes: number; estimatedTokens: number } };
	return total;
}

if (import.meta.main && process.argv[2] === "--first-principles") {
	const { runPrinciples } = await import("./intelligence-principles-run.ts");
	process.exitCode = await runPrinciples(process.argv.slice(3));
} else if (import.meta.main && (process.argv[2] === "--quality" || process.argv[2] === "--quality-go")) {
	const { runQuality } = await import("./intelligence-run.ts");
	const go = process.argv[2] === "--quality-go";
	const args = process.argv.slice(3);
	let selected = go ? goModels : models;
	if (args[0] === "--model") {
		const id = args[1];
		const available = go ? goModels : [...models, ...optionalModels, ...commonModels];
		if (!id || !available.includes(id)) throw new Error(`Expected --model followed by one of: ${available.join(", ")}`);
		selected = [id];
		args.splice(0, 2);
	}
	process.exitCode = await runQuality(go ? selected.map(id => `opencode-go/${id}`) : selected, args);
} else if (import.meta.main) {
	const root = mkdtempSync(join(tmpdir(), "omo-intelligence-"));
	try {
		const baseline = process.argv[2] === "--baseline";
		const aliases = new Map([["claude-mythos-5-2", "claude-fable-5-2"], ["gemini-4-hydrogen", "common"], ["gemini-4-carbon", "common"], ...commonModels.map(id => [id, "common"] as const)]);
		const previewModels = baseline ? goModels : [...models, ...optionalModels, ...goModels, ...aliases.keys()];
		mkdirSync(join(root, "agent/omo-mods"), { recursive: true });
		mkdirSync(join(root, "fixture"));
		writeFileSync(join(root, "fixture/SKILL.md"), "---\nname: fixture\ndescription: INTELLIGENCE_SKILL_FIXTURE\n---\nRead only.\n");
		writeFileSync(join(root, "agent/models.json"), JSON.stringify({ providers: { fixture: {
			baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "fixture", models: previewModels.map(id => ({ id })),
		} } }));
		for (const model of previewModels) {
			const native = await preview(root, model, false);
			const intelligence = await preview(root, model, true, baseline ? "common" : aliases.get(model) ?? model);
			console.log(JSON.stringify({ model, native, intelligence, savedBytes: native.bytes - intelligence.bytes }));
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}
