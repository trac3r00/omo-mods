import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { deliver, type DeliverDeps, type DeliveryTarget } from "./agent-inbox.ts";

export type AgentRequest =
	| { action: "agent"; op: "spawn"; sessionId: string; text: string }
	| { action: "agent"; op: "open" | "cancel"; taskId: string }
	| { action: "agent"; op: "message"; taskId: string; text: string };

export function parseAgentRequest(raw: Record<string, unknown>): AgentRequest {
	if (raw.op === "spawn") {
		if (typeof raw.sessionId !== "string" || !raw.sessionId.trim()) throw new Error("Missing parent session");
		if (typeof raw.text !== "string" || !raw.text.trim() || raw.text.length > 20_000) throw new Error("Task needs 1 to 20000 characters");
		return { action: "agent", op: "spawn", sessionId: raw.sessionId, text: raw.text.trim() };
	}
	if (typeof raw.taskId !== "string" || !/^[\w-]{1,200}$/.test(raw.taskId)) throw new Error("Invalid task id");
	if (raw.op === "open" || raw.op === "cancel") return { action: "agent", op: raw.op, taskId: raw.taskId };
	if (raw.op !== "message" || typeof raw.text !== "string" || !raw.text.trim() || raw.text.length > 20_000) throw new Error("Agent message needs 1 to 20000 characters");
	return { action: "agent", op: "message", taskId: raw.taskId, text: raw.text };
}

export interface AgentRequestDeps extends DeliverDeps {
	executeTool?(name: "task", params: unknown): Promise<Pick<Awaited<ReturnType<ExtensionAPI["executeTool"]>>, "content" | "isError">>;
	open(taskId: string): Promise<void>;
	host?: Pick<NonNullable<ExtensionContext["evalHandleHost"]>, "cancel">;
}

export async function applyAgentRequest(request: AgentRequest, deps: AgentRequestDeps): Promise<void> {
	if (request.op === "spawn") {
		if (request.sessionId !== deps.ownerSessionId) throw new Error("The parent session has changed");
		if (!deps.executeTool) throw new Error("Task execution unavailable");
		const result = await deps.executeTool("task", {
			category: "unspecified-low", prompt: request.text, run_in_background: true,
			task_summary: request.text.replace(/\s+/g, " ").slice(0, 80),
		});
		if (result.isError) throw new Error(result.content.find(part => part.type === "text")?.text || "Subagent launch failed");
		return;
	}
	const target: DeliveryTarget | undefined = deps.task(request.taskId);
	if (!target) throw new Error("Subagent is not owned by this session");
	switch (request.op) {
		case "open": await deps.open(request.taskId); return;
		case "message": {
			const result = await deliver({ id: request.taskId, taskId: request.taskId, text: request.text, at: (deps.now ?? Date.now)() }, deps);
			if (!result.ok) throw new Error(result.error ?? "Agent message delivery failed");
			return;
		}
		case "cancel": {
			if (!target.live) throw new Error("Subagent is not running");
			if (!deps.host || target.runEpoch === undefined) throw new Error("This host does not expose cancellation for this subagent");
			const receipt = await deps.host.cancel({ kind: "agent", id: request.taskId, run_epoch: target.runEpoch }, { ownerSessionId: deps.ownerSessionId });
			if (!receipt.cancelled) throw new Error("Subagent ended before cancellation");
			return;
		}
	}
}
