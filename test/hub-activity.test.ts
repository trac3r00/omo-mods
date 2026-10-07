import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderPage, startHubServer, type HubSection, type RunningHub } from "../src/hub/hub.ts";
import { taskFromRecord } from "../src/modules/activity/collect.ts";
import { renderActivity } from "../src/modules/activity/render.ts";

let running: RunningHub | undefined;
const dirs: string[] = [];
afterEach(async () => {
	await running?.close();
	running = undefined;
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function call(port: number, path: string, headers: Record<string, string>, method = "GET", body?: string): Promise<{ status: number; body: string }> {
	return new Promise((resolve, reject) => {
		const req = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
			let data = "";
			res.on("data", (chunk) => (data += chunk));
			res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data }));
		});
		req.on("error", reject);
		req.end(body);
	});
}

describe("hub server", () => {
	test("serves the page openly but guards section data and actions", async () => {
		const dir = mkdtempSync(join(tmpdir(), "omo-mods-hub-"));
		dirs.push(dir);
		const calls: string[] = [];
		const section: HubSection = {
			id: "skills",
			title: "Skills",
			state: async () => ({ ok: true }),
			action: async (name, body) => {
				calls.push(`${name}:${JSON.stringify(body)}`);
				return { done: name };
			},
		};
		running = await startHubServer({ port: 0, sections: () => new Map([["skills", section]]), infoPath: join(dir, "web.json") });
		const { port } = running;
		const token = JSON.parse(readFileSync(join(dir, "web.json"), "utf8")).token as string;
		const host = { Host: `127.0.0.1:${port}` };

		expect((await call(port, "/", host)).body).toContain("OmO Mods");
		expect((await call(port, "/api/state/skills", { Host: "evil.example" })).status).toBe(403);
		expect((await call(port, "/api/state/skills", host)).status).toBe(401);
		expect((await call(port, "/api/state/skills", { ...host, "x-omo-token": token })).body).toBe('{"ok":true}');
		expect((await call(port, "/api/sections", { ...host, "x-omo-token": token })).body).toBe('[{"id":"skills","title":"Skills"}]');
		expect((await call(port, `/api/action/skills/delete?token=${token}`, host, "POST")).status).toBe(401);
		const posted = await call(port, "/api/action/skills/delete", { ...host, "x-omo-token": token, "content-type": "application/json" }, "POST", '{"path":"/x"}');
		expect(posted.body).toBe('{"done":"delete"}');
		expect(calls).toEqual(['delete:{"path":"/x"}']);
		expect((await call(port, "/api/action/nope/x", { ...host, "x-omo-token": token }, "POST")).status).toBe(404);
	});
});

describe("dashboard page", () => {
	test("inlines every tab script and each tab registers its renderer", () => {
		const page = renderPage();
		expect(page).not.toContain("<!-- omo:tabs -->");
		for (const tab of ["chat", "usage", "skills", "activity", "setup"]) expect(page).toContain(`RENDER.${tab} = `);
		const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");
		expect(scripts).toHaveLength(7);
		for (const script of scripts) expect(() => new Function(script)).not.toThrow();
	});
});

describe("activity", () => {
	const now = Date.parse("2026-09-23T07:00:00Z");
	const base = {
		task_id: "st_1",
		name: "fix-auth",
		task_summary: "Fix the auth flow",
		category: "deep-low",
		resolved_model: { display: "GPT-6 Sol" },
		started_at: "2026-09-23T06:50:00Z",
		updated_at: "2026-09-23T06:59:00Z",
		depth: 1,
	};

	test("maps task records to states and marks orphans stale", () => {
		expect(taskFromRecord({ ...base, status: "running" }, 0, now)).toMatchObject({ state: "running", model: "GPT-6 Sol", category: "deep-low" });
		expect(taskFromRecord({ ...base, status: "running", host_session: { socket: "/nonexistent/socket" } }, 0, now)?.state).toBe("stale");
		expect(taskFromRecord({ ...base, status: "running", updated_at: "2026-09-22T00:00:00Z" }, 0, now)?.state).toBe("stale");
		expect(taskFromRecord({ ...base, status: "completed" }, 0, now)?.state).toBe("done");
		expect(taskFromRecord({ nope: true }, 0, now)).toBeUndefined();
	});

	test("flags a running task that has gone quiet", () => {
		const quiet = taskFromRecord({ ...base, status: "running", updated_at: "2026-09-23T05:00:00Z" }, 0, now);
		if (!quiet) throw new Error("fixture");
		const text = renderActivity({ at: now, tasks: [quiet], agents: [], herdr: false }, 100)
			.map((line) => line.replace(/\x1b\[[0-9;]*m/g, ""))
			.join("\n");
		expect(text).toContain("quiet 2h 0m");
	});

	test("carries the owning session ids so the auto-open watcher can match its own work", () => {
		expect(taskFromRecord({ ...base, status: "running", parent_session_id: "p1", root_session_id: "r1" }, 0, now)?.sessions).toEqual(["p1", "r1"]);
	});

	test("renders a readable live view", () => {
		const running = taskFromRecord({ ...base, status: "running" }, 0, now);
		if (!running) throw new Error("fixture");
		const lines = renderActivity(
			{ at: now, tasks: [running], agents: [{ paneId: "w1:p2", agent: "pi", status: "working", title: "Review PR", focused: false }], herdr: true },
			80,
		).map((line) => line.replace(/\x1b\[[0-9;]*m/g, ""));
		expect(lines[0]).toContain("OmO Activity");
		expect(lines[0]).toContain("1 running");
		expect(lines.some((line) => line.includes("Fix the auth flow") && line.includes("10m"))).toBe(true);
		expect(lines.some((line) => line.includes("Review PR") && line.includes("working"))).toBe(true);
		expect(lines.every((line) => [...line].length <= 80)).toBe(true);
	});
});
