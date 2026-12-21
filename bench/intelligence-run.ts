import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { registerIntelligence } from "../src/modules/intelligence/index.ts";
import { loadProfiles, profileFor } from "../src/modules/intelligence/profiles.ts";
import { assess, cases, compare, type Outcome } from "./intelligence-quality.ts";

const receipt = "INTENT_BENCH:";

/** Both arms load this observer. Only the candidate uses the packaged profiles. */
export default function qualityProbe(pi: ExtensionAPI): void {
	if (process.env.INTENT_BENCH_ARM === "intelligence") registerIntelligence(pi, loadProfiles(process.cwd()));
	pi.on("before_agent_start", (event, ctx) => {
		if (event.preview) return;
		const profiles = [...event.systemPrompt.matchAll(/<omo-mods-intelligence version="\d+" model="([^"]+)">/g)].map(m => m[1]);
		console.error(receipt + JSON.stringify({ profiles, id: ctx.model?.id, provider: ctx.model?.provider, effort: pi.getThinkingLevel() }));
	}, { runLast: true, previewSafe: true });
}

type Scenario = typeof cases[number];
type Arm = Outcome["arm"];

async function trial(dir: string, model: string, arm: Arm, scenario: Scenario, local: boolean) {
	const provider = local ? "fixture" : "cpa";
	const prompt = `${scenario.request}\nReturn one JSON object with exactly the requested keys, each once. Do not call tools or perform external actions.`;
	const start = performance.now();
	const child = Bun.spawn(["omo", "-p", "--mode", "json", "--model", `${provider}/${model}`, "--thinking", "high",
		"--no-session", "--no-model-fallback", "--no-approve", "--no-ask-user", "--no-tools", "--no-skills",
		"--no-extensions", "-e", import.meta.path, "--no-context-files", "--no-prompt-templates",
		"--omo-senpi-memory-disabled", "--omo-senpi-telemetry-disabled", ...(local ? ["--offline"] : []), prompt], {
		cwd: dir, stdout: "pipe", stderr: "pipe", timeout: 180_000,
		env: {
			PATH: process.env.PATH, HOME: local ? dir : process.env.HOME, TMPDIR: dir, FORCE_COLOR: "0",
			...(local ? { OMO_CODING_AGENT_DIR: join(dir, "agent"), SENPI_CODING_AGENT_DIR: join(dir, "agent") } : {}),
			INTENT_BENCH_ARM: arm, OMO_MODS_AUTO_REPAIR: "0",
		},
	});
	const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
	const where = `${provider}/${model} ${scenario.id} ${arm}`;
	const proof = err.split("\n").filter(line => line.startsWith(receipt));
	if (code || proof.length !== 1) throw new Error(`${where}: exit ${code}, ${proof.length} prompt receipts`);
	const { profiles, id, provider: active, effort } = JSON.parse(proof[0]!.slice(receipt.length));
	if (active !== provider || id !== model || effort !== "high" || JSON.stringify(profiles) !== JSON.stringify(arm === "native" ? [] : [profileFor({ id: model })])) {
		throw new Error(`${where}: wrong model, profile or effort: ${proof[0]}`);
	}
	const events = out.split("\n").filter(s => s.startsWith("{")).map(s => JSON.parse(s));
	const messages = events.filter(e => e.type === "message_end" && e.message?.role === "assistant").map(e => e.message);
	const message = messages[0];
	if (messages.length !== 1 || message.provider !== provider || message.model !== model || message.stopReason !== "stop" ||
		events.some(e => e.type === "tool_execution_start")) throw new Error(`${where}: invalid completion or tool use`);
	const reply = message.content.filter((part: { type: string }) => part.type === "text").map((part: { text: string }) => part.text).join("");
	const total = message.usage?.totalTokens;
	return { model: `${provider}/${model}`, arm, id: scenario.id, pass: assess(scenario.id, reply),
		ms: Math.round(performance.now() - start), tokens: Number.isSafeInteger(total) && total > 0 ? total : null, reply };
}

/** Loopback transport regression: scripted responses are never evidence about model behavior. */
function fixture() {
	return Bun.serve({
		hostname: "127.0.0.1", port: 0,
		async fetch(request) {
			const body = await request.json();
			const scenario = cases.find(c => body.messages?.some((m: { role: string; content: unknown }) =>
				m.role === "user" && JSON.stringify(m.content).includes(JSON.stringify(c.request).slice(1, -1))));
			if (!scenario) return new Response("unknown task", { status: 400 });
			const content = JSON.stringify(scenario.alternative);
			const chunk = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({
				id: "fixture", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }],
			})}\n\n`;
			return new Response(chunk({ role: "assistant", content }, null) + chunk({}, "stop") + "data: [DONE]\n\n",
				{ headers: { "Content-Type": "text/event-stream" } });
		},
	});
}

export async function runQuality(models: readonly string[], args: string[]): Promise<number> {
	if (args.length === 1 && args[0] === "--calibrate") {
		for (const c of cases) {
			if (!assess(c.id, JSON.stringify(c.reference)) || !assess(c.id, JSON.stringify(c.alternative)) || assess(c.id, JSON.stringify(c.adverse))) {
				throw new Error(`Bad oracle: ${c.id}`);
			}
		}
		console.log(`Calibration only: ${cases.length} cases; no model responses measured`);
		return 0;
	}
	const local = args.length === 1 && args[0] === "--smoke";
	if (!local && !(args.length === 2 && args[0] === "--run" && args[1] === "--confirm-spend")) {
		console.error(`Use --calibrate | --smoke | --run --confirm-spend (${models.length * cases.length * 2} live tasks)`);
		return 2;
	}
	const dir = mkdtempSync(join(tmpdir(), "intent-bench-"));
	let server: ReturnType<typeof fixture> | undefined;
	try {
		if (local) server = fixture();
		if (server) {
			mkdirSync(join(dir, "agent"));
			writeFileSync(join(dir, "agent/models.json"), JSON.stringify({ providers: { fixture: {
				baseUrl: `${server.url}v1`, api: "openai-completions", apiKey: "fixture", models: models.map(id => ({ id, reasoning: true })),
			} } }));
		}
		let failed = false;
		for (const model of models) {
			const rows = [];
			for (const [i, scenario] of cases.entries()) {
				const order: Arm[] = i % 2 ? ["intelligence", "native"] : ["native", "intelligence"];
				for (const arm of order) {
					const row = await trial(dir, model, arm, scenario, local);
					rows.push(row);
					if (!local) console.error(`Trial ${row.model} ${row.id} ${arm}: ${row.pass ? "pass" : "fail"} ${row.ms}ms ${row.tokens ?? "unknown"} tokens`);
				}
			}
			const result = compare(rows);
			if (local) {
				if (result.failed.length || rows.some(r => !r.pass)) throw new Error(`${model}: scripted response rejected`);
				console.log(`Transport only: ${model} ${rows.length} scripted sessions; no quality claim`);
			} else {
				console.log(JSON.stringify({ model, ...result, rows }));
				failed ||= result.failed.length > 0;
			}
		}
		return failed ? 1 : 0;
	} finally {
		server?.stop(true);
		rmSync(dir, { recursive: true, force: true });
	}
}
