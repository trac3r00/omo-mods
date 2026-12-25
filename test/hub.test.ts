import { expect, test } from "bun:test";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";

async function withDir(run: (dir: string) => Promise<void>): Promise<void> {
	const dir = mkdtempSync(join(tmpdir(), "omo-hub-"));
	try {
		await run(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const reachable = (url: string): Promise<boolean> => fetch(url).then(() => true, () => false);

test("opening the dashboard twice at once starts one server", () => withDir(async (dir) => {
	const hub = new Hub(0);
	hub.configure(dir);
	const [usage, skills] = await Promise.all([hub.open("usage"), hub.open("skills")]);
	try {
		expect(new URL(skills).origin).toBe(new URL(usage).origin);
	} finally {
		await hub.close();
	}
	expect(await Promise.all([usage, skills].map(reachable))).toEqual([false, false]);
}));

test("closing while the dashboard starts leaves no server behind", () => withDir(async (dir) => {
	const hub = new Hub(0);
	hub.configure(dir);
	const opening = hub.open();
	await hub.close();
	expect(await reachable(await opening)).toBe(false);
}));

test("opening while the dashboard closes leaves no server behind", () => withDir(async (dir) => {
	const hub = new Hub(0);
	hub.configure(dir);
	await hub.open();
	const closing = hub.close();
	const opening = hub.open();
	await closing;
	expect(await reachable(await opening)).toBe(false);
}));

async function freePort(): Promise<number> {
	const probe = createServer().listen(0, "127.0.0.1");
	await once(probe, "listening");
	const { port } = probe.address() as AddressInfo;
	probe.close();
	await once(probe, "close");
	return port;
}

test("a dashboard that failed to start leaves no server behind and can be opened again", () => withDir(async (dir) => {
	const data = join(dir, "data");
	writeFileSync(data, "a file where the folder belongs");
	const port = await freePort();
	const hub = new Hub(port);
	hub.configure(data);
	await expect(hub.open()).rejects.toThrow();
	expect(await reachable(`http://127.0.0.1:${port}/`)).toBe(false);
	rmSync(data);
	try {
		expect(await reachable(await hub.open())).toBe(true);
	} finally {
		await hub.close();
	}
}));
