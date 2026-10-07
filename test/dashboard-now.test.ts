import { describe, expect, test } from "bun:test";
import dashboardModule from "../src/modules/dashboard/index.ts";
import { emptyView } from "../src/modules/dashboard/log.ts";
import { renderStrip } from "../src/modules/dashboard/render.ts";
import { nowLine } from "../src/modules/dashboard/now.ts";

const strip = (value: string): string => value.replace(/\x1b\[[0-9;]*m/g, "");

describe("dashboard now line", () => {
	test("follows status priority from pause to idle", () => {
		expect(nowLine({ paused: true, waitingForUser: true, tool: "bash", busy: true, subagents: 0, jobs: 0, now: 0 })).toBe("paused");
		expect(nowLine({ waitingForUser: true, tool: "bash", busy: true, subagents: 0, jobs: 0, now: 0 })).toBe("waiting for your answer");
		expect(nowLine({ busy: true, subagents: 0, jobs: 0, now: 0 })).toBe("thinking");
		expect(nowLine({ busy: false, subagents: 0, jobs: 0, now: 0 })).toBe("idle - your turn");
	});

	test("shows the current tool with elapsed whole seconds", () => {
		expect(nowLine({ busy: true, tool: "bash", toolStartedAt: 500, subagents: 0, jobs: 0, now: 12_999 })).toBe("running bash 12s");
		expect(nowLine({ busy: true, tool: "read", toolStartedAt: 12_500, subagents: 0, jobs: 0, now: 12_999 })).toBe("running read 0s");
	});

	test("appends singular and plural background counts", () => {
		expect(nowLine({ busy: false, subagents: 1, jobs: 1, now: 0 })).toBe("idle - your turn · 1 subagent · 1 background job");
		expect(nowLine({ busy: false, subagents: 2, jobs: 3, now: 0 })).toBe("idle - your turn · 2 subagents · 3 background jobs");
	});

	test("renders the snapshot now text at the start of the session column", () => {
		const lines = renderStrip({
			view: emptyView(),
			quota: { providers: [], api: [] },
			hud: { statuses: {}, now: "thinking", updatedAt: 0 },
			ended: false,
			now: 0,
		}, 200, 5);
		expect(strip(lines[0] ?? "")).toContain("now  thinking");
	});

	test("/dashboard help names each pane and explains the dashboard layout", async () => {
		let command: { handler(args: string, ctx: never): unknown } | undefined;
		let notice = "";
		const pi = {
			on: () => undefined,
			events: undefined,
			registerCommand: (_name: string, options: { handler(args: string, ctx: never): unknown }) => {
				command = options;
			},
		};
		dashboardModule(pi as never, {} as never);
		if (!command) throw new Error("dashboard command was not registered");

		await command.handler("help", {
			agentDir: "/tmp/omo-mods-dashboard-now",
			ui: { notify: (message: string) => { notice = message; } },
		} as never);

		expect(notice).toContain("Todo");
		expect(notice).toContain("Session");
		expect(notice).toContain("Quota");
		expect(notice).toContain("clock");
		expect(notice).toContain("OmO Agents");
		expect(notice).toContain("one tab per subagent");
		expect(notice.split("\n")).toHaveLength(7);
	});
});
