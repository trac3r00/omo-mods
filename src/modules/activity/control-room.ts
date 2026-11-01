import type { AgentActivity, TaskActivity } from "./collect.ts";

export type RoomAction =
	| { kind: "focus"; paneId: string }
	| { kind: "prompt"; paneId: string; text: string }
	| { kind: "interrupt"; paneId: string }
	| { kind: "task-stop"; task: TaskActivity }
	| { kind: "task-resume"; task: TaskActivity }
	| { kind: "quit" };

export function taskRequest(kind: "task-stop" | "task-resume", task: TaskActivity): string {
	return kind === "task-stop"
		? `Stop the background task "${task.name}" (${task.id}) now with task_cancel. Do not start a replacement.`
		: `Resume the background task "${task.name}" (${task.id}) with task_send and let it continue its work.`;
}

const KEY = { up: "\x1b[A", down: "\x1b[B", enter: "\r", escape: "\x1b", backspace: "\x7f", ctrlC: "\u0003" } as const;

export class ControlRoom {
	selected = 0;
	selectedTask = 0;
	mode: "agents" | "tasks" = "agents";
	draft: string | undefined;
	flash: string | undefined;

	selectedTaskOf(tasks: readonly TaskActivity[]): TaskActivity | undefined {
		if (tasks.length === 0) return undefined;
		this.selectedTask = Math.min(Math.max(0, this.selectedTask), tasks.length - 1);
		return tasks[this.selectedTask];
	}

	keyInTasks(input: string, tasks: readonly TaskActivity[]): RoomAction | undefined {
		if (input === KEY.ctrlC || input === "q") return { kind: "quit" };
		this.flash = undefined;
		if (input === "t") {
			this.mode = "agents";
			return undefined;
		}
		if (input === KEY.up || input === "k") this.selectedTask = Math.max(0, this.selectedTask - 1);
		else if (input === KEY.down || input === "j") this.selectedTask = Math.min(Math.max(0, tasks.length - 1), this.selectedTask + 1);
		const task = this.selectedTaskOf(tasks);
		if (!task) return undefined;
		if (input === "x" && (task.state === "running" || task.state === "queued")) return { kind: "task-stop", task };
		if (input === "r" && (task.state === "failed" || task.state === "cancelled" || task.state === "done")) return { kind: "task-resume", task };
		return undefined;
	}

	selectedAgent(agents: readonly AgentActivity[]): AgentActivity | undefined {
		if (agents.length === 0) return undefined;
		this.selected = Math.min(Math.max(0, this.selected), agents.length - 1);
		return agents[this.selected];
	}

	key(input: string, agents: readonly AgentActivity[]): RoomAction | undefined {
		if (input === KEY.ctrlC) return { kind: "quit" };
		const agent = this.selectedAgent(agents);
		if (this.draft !== undefined) return this.typing(input, agent);
		this.flash = undefined;
		if (input === "q") return { kind: "quit" };
		if (input === "t") {
			this.mode = "tasks";
			return undefined;
		}
		if (input === KEY.up || input === "k") this.selected = Math.max(0, this.selected - 1);
		else if (input === KEY.down || input === "j") this.selected = Math.min(Math.max(0, agents.length - 1), this.selected + 1);
		else if (!agent) return undefined;
		else if (input === KEY.enter || input === "f") return { kind: "focus", paneId: agent.paneId };
		else if (input === "s") this.draft = "";
		else if (input === "x") return { kind: "interrupt", paneId: agent.paneId };
		return undefined;
	}

	private typing(input: string, agent: AgentActivity | undefined): RoomAction | undefined {
		const draft = this.draft ?? "";
		if (input === KEY.escape) {
			this.draft = undefined;
			return undefined;
		}
		if (input === KEY.enter) {
			this.draft = undefined;
			const text = draft.trim();
			return text && agent ? { kind: "prompt", paneId: agent.paneId, text } : undefined;
		}
		if (input === KEY.backspace) {
			this.draft = draft.slice(0, -1);
			return undefined;
		}
		if (!input.startsWith("\x1b")) this.draft = draft + input.replace(/[\x00-\x1f]/g, "");
		return undefined;
	}

	hint(): string {
		if (this.draft !== undefined) return `steer › ${this.draft}▏  (enter send · esc cancel)`;
		if (this.mode === "tasks") return this.flash ?? "↑↓ pick task · x ask its session to stop it · r ask to resume · t agents · q quit";
		return this.flash ?? "↑↓ pick agent · enter jump · s steer · x interrupt · t tasks · q quit";
	}
}
