// Run one public workload per process: TZ=UTC bun bench/runtime.ts activity|dashboard|settings|usage
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderActivity } from "../src/modules/activity/render.ts";
import { fit } from "../src/modules/dashboard/render.ts";
import { Ledger } from "../src/modules/usage/ledger.ts";
import { color } from "../src/shared/ansi.ts";
import { parseJsonc } from "../src/shared/data.ts";

const now = Date.UTC(2026, 10, 8, 12);
const summaries = [
	"Index the changes and report any unfinished background commands in this repository",
	"모듈 상태 확인 · verify the deployment and list the remaining jobs",
	"Review 👨‍👩‍👧‍👦 group notifications and résumé import errors",
	"Format sources",
];

function measure(count: number, run: (i: number) => unknown) {
	const samples = Array.from({ length: 8 }, (_, i) => run(i));
	const digest = createHash("sha256").update(JSON.stringify(samples)).digest("hex");
	let last;
	const start = performance.now();
	for (let i = 0; i < count; i++) last = run(i);
	const elapsed = performance.now() - start;
	assert.deepEqual(last, samples[(count - 1) % samples.length]);
	console.log(`${process.argv[2]} n=${count} sha256=${digest} ms=${elapsed.toFixed(3)}`);
}

switch (process.argv[2]) {
	case "activity": {
		const tasks = Array.from({ length: 16 }, (_, i) => ({
			id: String(i), name: `job-${i}`, summary: summaries[i % summaries.length]!,
			state: "running" as const, updatedAt: now - 60_000, depth: 1, sessions: [],
		}));
		measure(640, i => renderActivity({ tasks, at: now, agents: [], herdr: false }, i % 2 ? 52 : 80, i % 8));
		break;
	}
	case "dashboard": {
		const rows = Array.from({ length: 32 }, (_, i) => color.teal(`  ${i}  `) + color.bold(summaries[i % summaries.length]!));
		measure(960, i => fit(rows, i % 2 ? 44 : 72, 30));
		break;
	}
	case "settings": {
		const entries = Array.from({ length: 60 }, (_, i) => `"agent${i}":{"model":"provider/model-${i}","enabled":true}`);
		const plain = `{"agents":{${entries.join(",")}}}`;
		const commented = `{// overrides\n"agents":{${entries.join(",\n")},},}`;
		measure(3200, i => parseJsonc(i % 2 ? plain : commented));
		break;
	}
	case "usage": {
		const root = mkdtempSync(join(tmpdir(), "omo-usage-bench-"));
		try {
			const lines = Array.from({ length: 1024 }, (_, i) => JSON.stringify({
				type: "message", message: i % 3 ? { role: "toolResult", text: "tool output ".repeat(32) } :
					{ role: "assistant", timestamp: now + i, model: "local", provider: "fixture", usage: { input: 300, output: 50 } },
			}));
			writeFileSync(join(root, "session.jsonl"), `${lines.join("\n")}\n${lines[0]}\n{"type":`);
			let sequence = 0;
			measure(96, () => {
				const state = join(root, `scan-${sequence++}.json`);
				const ledger = new Ledger(root, state);
				const scan = ledger.scan(now);
				assert.equal(scan.newMessages, 342);
				const result = [scan, ledger.days(), readFileSync(state, "utf8")];
				rmSync(state);
				return result;
			});
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
		break;
	}
	default:
		throw new Error("Expected activity, dashboard, settings or usage");
}
