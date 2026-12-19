// Script the caller, not the tools. This measures transport overhead, never model quality.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const files = ["entry.txt", "caller.txt", "check.txt"];
const model = "batch-fixture";
const mode = process.argv[2];
if (mode !== "single" && mode !== "bulk") throw new Error("Expected single or bulk");
const groups = mode === "single" ? files.map(file => [file]) : [files];
const dir = mkdtempSync(join(tmpdir(), "omo-batch-"));
const agent = join(dir, "agent");
let requests = 0;
let bytes = 0;
let firstRequest = 0;
let failure = "";
const expected = files.map(() => crypto.randomUUID());

function respond(body: { messages: { role: string; content: unknown }[] }) {
	const step = requests++;
	const results = body.messages.filter(message => message.role === "tool");
	if (step > groups.length || results.length !== step) throw new Error("Unexpected request or retry");
	if (step === 0) firstRequest = performance.now();
	if (step > 0) {
		const output = JSON.stringify(results.at(-1)?.content);
		for (const file of groups[step - 1] ?? []) {
			if (!output.includes(expected[files.indexOf(file)]!)) throw new Error(`Missing ${file}: ${output.slice(0, 300)}`);
		}
	}
	const group = groups[step];
	const args = {
		language: "js", summary: "Read independent fixtures",
		code: `print(await parallel(${JSON.stringify(group)}.map(file => async () => await read(file))))`,
	};
	const delta = group ? { tool_calls: [{ index: 0, id: `call_${step}`, type: "function",
		function: { name: "eval", arguments: JSON.stringify(args) } }] } : { content: expected.join(" ") };
	const chunk = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({
		id: `fixture-${step}`, object: "chat.completion.chunk", created: 1, model,
		choices: [{ index: 0, delta, finish_reason }],
	})}\n\n`;
	return new Response(chunk({ role: "assistant", ...delta }, null) + chunk({}, group ? "tool_calls" : "stop") + "data: [DONE]\n\n",
		{ headers: { "Content-Type": "text/event-stream" } });
}

try {
	using server = Bun.serve({
		hostname: "127.0.0.1", port: 0,
		async fetch(request) {
			try {
				const raw = await request.text();
				bytes += Buffer.byteLength(raw);
				return respond(JSON.parse(raw));
			} catch (err) {
				failure ||= String(err);
				return new Response("invalid sequence", { status: 400 });
			}
		},
	});
	mkdirSync(agent);
	files.forEach((file, i) => writeFileSync(join(dir, file), expected[i]!));
	writeFileSync(join(agent, "models.json"), JSON.stringify({ providers: { fixture: {
		baseUrl: `${server.url}v1`, api: "openai-completions", apiKey: "fixture", models: [{ id: model }],
	} } }));
	const start = performance.now();
	await using child = Bun.spawn(["omo", "-p", "--mode", "json", "--model", `fixture/${model}`,
		"--offline", "--no-session", "--no-model-fallback", "--no-approve", "--no-ask-user", "--tools", "eval",
		"--no-extensions", "--no-skills", "--no-context-files", "--no-prompt-templates",
		"--omo-senpi-memory-disabled", "--omo-senpi-telemetry-disabled", `Read ${files.join(", ")} and return their values in order.`], {
		cwd: dir, stdout: "pipe", stderr: "pipe", timeout: 30_000,
		env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, OMO_CODING_AGENT_DIR: agent,
			SENPI_CODING_AGENT_DIR: agent, OMO_MODS_AUTO_REPAIR: "0", FORCE_COLOR: "0" },
	});
	const [exit, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
	const end = performance.now();
	const events = out.split("\n").filter(line => line.startsWith("{")).map(line => JSON.parse(line));
	const calls = events.filter(e => e.type === "tool_execution_end");
	const final = events.findLast(e => e.type === "message_end" && e.message?.role === "assistant")?.message;
	if (failure || exit || requests !== groups.length + 1 || calls.length !== groups.length ||
		calls.some(e => e.toolName !== "eval" || e.isError) || final?.stopReason !== "stop" ||
		final.content[0]?.text !== expected.join(" ")) {
		throw new Error(failure || `exit=${exit} requests=${requests} calls=${calls.length} ${err.slice(-400)} ${out.slice(-400)}`);
	}
	console.log(JSON.stringify({ mode, requests, bytes, calls: calls.length, reads: files.length,
		totalMs: Math.round(end - start), afterFirstRequestMs: Math.round(end - firstRequest) }));
} finally {
	rmSync(dir, { recursive: true, force: true });
}
