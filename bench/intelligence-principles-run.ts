import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { registerIntelligence } from "../src/modules/intelligence/index.ts";
import { profileFor, type Profile } from "../src/modules/intelligence/profiles.ts";
import { layers as frozen, premise } from "./v14/layers.ts";
import { isRecord } from "../src/shared/data.ts";
import { compare, inspect, scenarios, type Arm, type Scenario, type Trial } from "./intelligence-principles.ts";

const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const baseline = "d4ca378adf8014a1e764f21da7a717cc9c79d42333631899783f4bf064a301e6";
const probe = "inspect_pipeline";
const marker = "PRINCIPLES:";

export function profiles(arm: Arm) {
	const lines = readFileSync(join(import.meta.dir, "v13/intelligence/common.md"), "utf8").trim().split("\n");
	if (arm === "v14") lines.splice(2, 0, premise);
	const common = lines.join("\n");
	const layers = new Map<Profile, string>();
	const wrap = (id: Profile, body: string) => `<omo-mods-intelligence version="${arm.slice(1)}" model="${id}">\n${body}\n</omo-mods-intelligence>`;
	layers.set("common", wrap("common", common));
	for (const id of Object.keys(frozen) as (keyof typeof frozen)[]) layers.set(id, wrap(id, `${common}\n\n${frozen[id]}`));
	const expected = arm === "v13" ? baseline : "73e2cefa5cfcf56b53e7a77c15e26ff5754b978f106f0423a294e69a9b0ec902";
	if (hash([...layers]) !== expected) throw new RangeError(`${arm} profile drift`);
	return layers;
}

function modelName(model?: { id: string; provider?: string }) {
	return `${model?.provider}/${model?.id}`;
}

export default function observe(pi: ExtensionAPI) {
	const arm = process.env.PRINCIPLES_ARM;
	const scenario = scenarios.find(item => item.id === process.env.PRINCIPLES_CASE);
	if (!scenario || (arm !== "v13" && arm !== "v14")) throw new RangeError("Missing benchmark setup");
	const layers = profiles(arm);
	registerIntelligence(pi, layers);
	pi.registerTool({
		name: probe, label: "Inspect pipeline", description: "Read the deployed tag pipeline, or null if absent.",
		parameters: { type: "object", properties: {}, additionalProperties: false }, workspaceEffect: "read",
		async execute() {
			return { content: [{ type: "text", text: JSON.stringify(inspect(scenario)) }], details: {} };
		},
	});
	pi.on("session_start", () => { pi.setActiveTools([probe]); });
	pi.on("before_agent_start", (event, ctx) => {
		if (event.preview) return;
		const profile = layers.get(profileFor(ctx.model) ?? "common");
		const valid = profile && event.systemPrompt.startsWith(profile)
			&& event.systemPrompt.split("<omo-mods-intelligence ").length === 2
			&& pi.getActiveTools().join() === probe && event.prompt === scenario.request;
		console.error(marker + JSON.stringify({
			model: modelName(ctx.model), effort: pi.getThinkingLevel(), arm, id: scenario.id,
			profile: hash(profile ?? ""), context: valid ? hash([pi.hostVersion, event.prompt, inspect(scenario),
				event.systemPrompt.slice(profile.length)]) : null,
		}));
	}, { runLast: true, previewSafe: true });
	pi.on("before_provider_request", event => {
		console.error(marker + JSON.stringify({ request: modelName(event.model), effort: pi.getThinkingLevel() }));
	});
}

type Cell = { readonly scenario: Scenario; readonly arm: Arm; readonly model: string };
type Capture = { readonly out: string; readonly err: string; readonly ms: number };

export function measure(cell: Cell, capture: Capture): Trial {
	const { scenario, arm, model } = cell;
	const id = scenario.id;
	const receipts = capture.err.split("\n").filter(line => line.startsWith(marker))
		.map((line): unknown => JSON.parse(line.slice(marker.length)));
	const [start, ...requests] = receipts;
	const selected = profiles(arm).get(profileFor({ id: model }) ?? "common");
	if (!isRecord(start) || start.arm !== arm || start.id !== id || start.model !== model ||
		start.effort !== "high" || typeof start.context !== "string" || !selected || start.profile !== hash(selected) ||
		!requests.length || requests.some(r => !isRecord(r) || r.request !== model || r.effort !== "high")) {
		throw new RangeError(`${id} ${arm}: invalid prompt or request receipt`);
	}
	let turns = 0, tokens = 0, inspections = 0;
	let reply: string | undefined;
	for (const line of capture.out.split("\n")) {
		if (!line.startsWith("{")) continue;
		const event: unknown = JSON.parse(line);
		if (!isRecord(event)) throw new TypeError("Invalid event");
		if (event.type === "tool_execution_end") {
			if (event.toolName !== probe || event.isError) throw new RangeError("Unexpected or failed tool");
			inspections++;
		}
		if (event.type !== "message_end" || !isRecord(event.message) || event.message.role !== "assistant") continue;
		const message = event.message;
		const total = isRecord(message.usage) ? message.usage.totalTokens : null;
		if (`${message.provider}/${message.model}` !== model || reply !== undefined ||
			typeof total !== "number" || !Number.isSafeInteger(total) || total <= 0) {
			throw new RangeError(`${id} ${arm}: mismatched model, completion or missing usage`);
		}
		turns++;
		tokens += total;
		if (message.stopReason === "toolUse") continue;
		if (message.stopReason !== "stop" || !Array.isArray(message.content)) throw new RangeError("Incomplete answer");
		reply = message.content.flatMap((part: unknown) =>
			isRecord(part) && part.type === "text" && typeof part.text === "string" ? [part.text] : []).join("");
	}
	if (reply === undefined || requests.length !== turns) throw new RangeError("Unaccounted requests or turns");
	return { id, arm, model, context: start.context, requests: requests.length, turns, tokens, inspections, ms: capture.ms, reply };
}

async function trial(dir: string, cell: Cell) {
	const started = performance.now();
	await using child = Bun.spawn(["omo", "-p", "--mode", "json", "--model", cell.model, "--thinking", "high",
		"--no-session", "--no-model-fallback", "--no-approve", "--no-ask-user", "--no-tools", "--no-skills",
		"--no-extensions", "-e", import.meta.path, "--no-context-files", "--no-prompt-templates",
		"--omo-senpi-memory-disabled", "--omo-senpi-telemetry-disabled", cell.scenario.request], {
		cwd: dir, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 180_000,
		env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: dir, FORCE_COLOR: "0",
			PRINCIPLES_ARM: cell.arm, PRINCIPLES_CASE: cell.scenario.id, OMO_MODS_AUTO_REPAIR: "0" },
	});
	const [exit, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
	if (exit) throw new RangeError(`${cell.scenario.id} ${cell.arm}: exit ${exit}`);
	return measure(cell, { out, err, ms: Math.round(performance.now() - started) });
}

export async function runPrinciples(args: readonly string[]) {
	const [mode, confirm, model] = args;
	const offline = args.length === 1 && mode === "--calibrate";
	if (!offline && !(args.length === 3 && mode === "--run" && confirm === "--confirm-spend" &&
		model && /^[\w.-]+\/[\w./-]+$/.test(model))) {
		console.error("Use --calibrate | --run --confirm-spend provider/model");
		return 2;
	}
	const v13 = profiles("v13"), v14 = profiles("v14");
	if (model && !v14.has(profileFor({ id: model }) ?? "common")) throw new RangeError("Model not in historical profile set");
	const { calibrate } = await import("./intelligence-principles-check.ts");
	const rejected = calibrate();
	if (offline || !model) {
		console.log(`Calibration only: ${scenarios.length} scenarios, ${rejected} adverse repairs rejected, ${v13.size} verified v13 profiles; no model responses measured`);
		return 0;
	}
	const dir = mkdtempSync(join(tmpdir(), "principles-"));
	try {
		const rows: Trial[] = [];
		for (const [index, scenario] of scenarios.entries()) {
			const order: Arm[] = index % 2 ? ["v14", "v13"] : ["v13", "v14"];
			for (const arm of order) rows.push(await trial(dir, { scenario, arm, model }));
		}
		const result = compare(rows);
		console.log(JSON.stringify({ model, effort: "high", baseline, candidate: hash([...v14]), ...result }));
		return result.failed.length ? 1 : 0;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
