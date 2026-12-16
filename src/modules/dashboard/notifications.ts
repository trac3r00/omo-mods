import { join } from "node:path";
import { isRecord, readJson, writeJsonAtomic } from "../../shared/data.ts";
import { dashboardDir } from "./config.ts";
import type { RosterDag } from "./dags.ts";
import { type BackgroundJob, jobFailed } from "./jobs.ts";
import type { RosterAgent, RosterRunner } from "./roster.ts";

export interface DashboardNotice {
	title: string;
	body: string;
	error: boolean;
}

/** Durable receipts prevent reloads and polling from repeating completion notifications. */
export class DashboardNotifications {
	private readonly seen = new Set<string>();
	private runners = new Set<string>();
	private readonly path: string;

	constructor(dataDir: string, owner: string, sessionId: string) {
		this.path = join(dashboardDir(dataDir), "notifications", `${owner.replace(/[^\w.-]/g, "_")}.json`);
		const raw = readJson<unknown>(this.path, undefined);
		if (isRecord(raw) && raw.sessionId === sessionId) {
			if (Array.isArray(raw.seen)) for (const key of raw.seen) if (typeof key === "string") this.seen.add(key);
			if (Array.isArray(raw.runners)) for (const key of raw.runners) if (typeof key === "string") this.runners.add(key);
		}
		this.sessionId = sessionId;
	}
	private readonly sessionId: string;

	collect(snapshot: { subagents?: readonly RosterAgent[]; dags?: readonly RosterDag[]; runners?: readonly RosterRunner[]; jobs?: readonly BackgroundJob[] }, enabled: boolean): DashboardNotice[] {
		const notices: DashboardNotice[] = [];
		let changed = false;
		const once = (key: string, notice: DashboardNotice): void => {
			if (this.seen.has(key)) return;
			this.seen.add(key);
			changed = true;
			if (enabled) notices.push(notice);
		};
		for (const agent of snapshot.subagents ?? []) {
			if (agent.state !== "done" && agent.state !== "failed") continue;
			once(`agent:${agent.id}:${agent.state}:${agent.endedAt ?? agent.startedAt ?? ""}`, {
				title: `Subagent ${agent.state === "failed" ? "failed" : "finished"}`, body: `${agent.name} (${agent.id})${agent.state === "failed" ? "; open the agent monitor to inspect or retry" : ""}`, error: agent.state === "failed",
			});
		}
		for (const dag of snapshot.dags ?? []) {
			if (dag.state !== "completed" && dag.state !== "failed") continue;
			once(`dag:${dag.id}:${dag.state}:${dag.endedAt ?? dag.startedAt ?? ""}`, {
				title: `DAG ${dag.state === "failed" ? "failed" : "finished"}`, body: `${dag.name ?? dag.id}${dag.state === "failed" ? "; inspect the failed nodes" : ""}`, error: dag.state === "failed",
			});
		}
		for (const job of snapshot.jobs ?? []) {
			if (job.kind !== "monitor" || job.endedAt === undefined || !jobFailed(job) && job.ended !== "deadline") continue;
			once(`monitor:${job.id}:${job.endedAt}`, { title: "Monitor ended", body: `${job.description}: ${job.ended}${job.exitCode != null ? ` (exit ${job.exitCode})` : ""}; inspect the job output`, error: true });
		}
		if (snapshot.runners) {
			const failures = new Set(snapshot.runners.filter((runner) => runner.failed || runner.state === "failed" || runner.state === "stalled").map((runner) => runner.id));
			for (const runner of snapshot.runners) {
				if (!failures.has(runner.id) || this.runners.has(runner.id)) continue;
				if (enabled) notices.push({ title: "Runner failure", body: `${runner.name} on ${runner.host}: ${runner.error ?? runner.state}; refresh log, check the host, then retry the handoff`, error: true });
			}
			if ([...failures].sort().join("\n") !== [...this.runners].sort().join("\n")) changed = true;
			this.runners = failures;
		}
		if (changed) writeJsonAtomic(this.path, { sessionId: this.sessionId, seen: [...this.seen], runners: [...this.runners] });
		return notices;
	}
}
