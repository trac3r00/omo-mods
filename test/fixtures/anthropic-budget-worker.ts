import { AnthropicBudget } from "../../src/modules/anthropic/budget.ts";

const [agentDir, requestId, mode] = process.argv.slice(2);
if (!agentDir || !requestId || !process.send) throw new Error("worker requires IPC and arguments");
const budget = new AnthropicBudget({ agentDir, limits: { dailyUsd: 1 } });

if (mode === "hold") {
	process.on("message", (message: unknown) => {
		if (typeof message === "object" && message !== null && "start" in message && message.start === true) {
			const result = budget.reserve({ requestId, estimateUsd: 1, timestamp: Date.UTC(2026, 9, 9, 12), provider: "anthropic-api", model: "claude-sonnet" });
			process.send?.({ admitted: result.admitted });
			budget.close();
		}
	});
	process.send({ ready: true });
} else {
	const result = budget.reserve({ requestId, estimateUsd: 1, timestamp: Date.UTC(2026, 9, 9, 12), provider: "anthropic-api", model: "claude-sonnet" });
	process.send({ admitted: result.admitted });
	budget.close();
}
