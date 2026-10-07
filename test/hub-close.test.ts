import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";

let hub: Hub | undefined;
let dir: string | undefined;

afterEach(async () => {
	await hub?.close();
	hub = undefined;
	if (dir) rmSync(dir, { recursive: true, force: true });
	dir = undefined;
});

test("closing the hub aborts an active SSE stream promptly", async () => {
	dir = mkdtempSync(join(tmpdir(), "omo-mods-hub-close-"));
	hub = new Hub(0);
	hub.configure(dir);
	let streamAborted = false;
	hub.register({
		id: "skills",
		title: "Skills",
		state: async () => ({}),
		stream: (_params, _emit, signal) => {
			signal.addEventListener("abort", () => {
				streamAborted = true;
			});
		},
	});
	const dashboard = new URL(await hub.open());
	const token = dashboard.hash.slice(1).split("=")[1];
	const response = await fetch(`http://127.0.0.1:${dashboard.port}/api/stream/skills`, {
		headers: { "x-omo-token": token ?? "" },
	});
	const reader = response.body?.getReader();
	if (!reader) throw new Error("stream response had no body");
	await reader.read();

	const started = performance.now();
	await hub.close();
	expect(performance.now() - started).toBeLessThan(500);
	expect(streamAborted).toBe(true);
	hub = undefined;
});
