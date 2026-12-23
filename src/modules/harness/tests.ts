import { isRecord } from "../../shared/data.ts";
import type { RunCheck } from "../../shared/harness.ts";

const SECONDS = 120;
const MAX_ROUNDS = 3;

export interface RepeatedExport { readonly path: string; readonly name: string; readonly others: readonly string[] }
interface TestRun { readonly path: string; readonly status: "passed" | "reused" | "failed" | "unfinished" | "no-runner"; readonly output?: string; readonly unsteady?: boolean }
export interface TestReport { readonly text: string; readonly failed: boolean; readonly giveUp: boolean; readonly unfinished?: boolean }
type State = Readonly<Record<string, string>>;

const plural = (count: number): string => `${count} test file${count === 1 ? "" : "s"}`;

/** Files this session changed whose tests have not passed since. A failing run keeps its files here until it passes. */
export class TestDebt {
	private seen: State = {};
	private owed = new Set<string>();
	private rounds = 0;
	private readonly toldUnknown = new Set<string>();
	private current: AbortController | undefined;
	private readonly run: RunCheck;

	constructor(run: RunCheck) {
		this.run = run;
	}

	/** What was already different when the checks started belongs to whoever changed it. */
	begin(state: State): void {
		this.stop();
		this.seen = state;
		this.owed.clear();
		this.rounds = 0;
	}

	stop(): void {
		this.current?.abort();
		this.current = undefined;
	}

	userSpoke(): void {
		this.rounds = 0;
	}

	changed(state: State): void {
		for (const path of new Set([...Object.keys(state), ...Object.keys(this.seen)])) if (state[path] !== this.seen[path]) this.owed.add(path);
		this.seen = state;
	}

	async settle(cwd: string): Promise<TestReport | undefined> {
		if (!this.owed.size) return undefined;
		this.stop();
		const current = this.current = new AbortController();
		const paths = [...this.owed];
		const result = await this.run(["test", "--json", "--timeout", String(SECONDS), ...paths.map((path) => `--path=${path}`)], cwd, { timeoutMs: (SECONDS + 30) * 1_000, signal: current.signal });
		if (current.signal.aborted) return undefined;
		this.current = undefined;
		if (result.code === 2) throw new Error(result.stderr.trim().split("\n")[0] || "no output");
		const parsed: unknown = JSON.parse(result.stdout);
		const runs = isRecord(parsed) && Array.isArray(parsed.results) ? parsed.results as TestRun[] : [];
		const of = (status: TestRun["status"]): TestRun[] => runs.filter((test) => test.status === status);
		const bad = [...of("failed"), ...of("unfinished")];
		const unknown = of("no-runner").filter((test) => !this.toldUnknown.has(test.path));
		for (const test of unknown) this.toldUnknown.add(test.path);
		if (!bad.length) for (const path of paths) this.owed.delete(path);
		if (!bad.length && !unknown.length) {
			const ran = of("passed").length, reused = of("reused").length;
			const unsteady = of("passed").filter((test) => test.unsteady).map((test) => test.path);
			return ran ? { failed: false, giveUp: false, text: `${plural(ran)} passed${reused ? `, ${reused} already passed on this code` : ""}${unsteady.length ? `; only alone, not beside other tests: ${unsteady.join(", ")}` : ""}` } : undefined;
		}
		const why = { failed: "failed", unfinished: `did not finish within ${SECONDS} s`, "no-runner": "was not run: no known runner (bun:test, node:test, Vitest or Jest). Run it yourself" } as const;
		const details = [...bad, ...unknown].map((test) => `${test.path}: ${why[test.status as keyof typeof why]}\n${test.output ?? ""}`.trimEnd()).join("\n\n");
		return { failed: true, giveUp: ++this.rounds > MAX_ROUNDS, text: details, unfinished: of("unfinished").length > 0 };
	}
}
