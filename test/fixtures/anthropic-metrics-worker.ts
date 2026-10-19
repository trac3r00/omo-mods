import { recordApiRequest } from "../../src/modules/anthropic/metrics.ts";

const [dir, worker] = process.argv.slice(2);
if (!dir || !worker) throw new Error("agent directory and worker identity required");
process.once("message", () => {
	for (let i = 0; i < 50; i++) {
		recordApiRequest(dir, {
			requestId: `${worker}:${i}`, provider: "anthropic", model: "claude",
			startedAt: Number(worker) * 50 + i, durationMs: 1, outcome: "success",
		});
	}
	process.disconnect?.();
});
process.send?.({ ready: true });
