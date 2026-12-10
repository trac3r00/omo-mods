import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

interface Node {
	kids: unknown[];
	props: Record<string, unknown>;
}

function element(): Node {
	const node: Node = { kids: [], props: {} };
	const proxy: Node = new Proxy(node, {
		get(target, key) {
			if (key in target) return Reflect.get(target, key);
			return (...args: unknown[]) => {
				if (key === "child") target.kids.push(args[0]);
				else if (key === "children" && Array.isArray(args[0])) target.kids.push(...args[0]);
				else if (key === "when" && args[0] && typeof args[1] === "function") args[1](proxy);
				else target.props[String(key)] = args[0];
				return proxy;
			};
		},
	});
	return proxy;
}

test.each([false, true])("quota separates the focused session account from routing pins (remote=%s)", async (remote) => {
	const pending: Promise<unknown>[] = [];
	const files = new Map<string, string>();
	const root = "/data";
	const now = Date.UTC(2026, 10, 3);
	const provider = "anthropic-subscription";
	files.set(`${root}/usage/snapshot.json`, JSON.stringify({ updatedAt: now, steering: [{ provider, pin: "a" }], accounts: ["a", "b"].map(account => ({
		provider, account, label: account, source: "subscription", windows: [], tier: "included",
		...(account === "a" ? { fetchedAt: now - 3 * 3_600_000, refreshError: "no management API at https://hub.test (HTTP 404)" } : { fetchedAt: now }),
	})) }));
	files.set(`${root}/usage/anthropic-reset-grants-b.json`, JSON.stringify({ grants: [{ id: "reset", label: "Free reset", left: 1, total: 2, usableNow: false, unavailableReason: "paused", clears: ["seven_day"], endsAt: Date.UTC(2026, 11, 1) }] }));
	files.set(`${root}/dashboard/hud/focus.json`, JSON.stringify({ provider, sessionId: "session", updatedAt: now }));
	files.set(`${root}/dashboard/hud/other.json`, JSON.stringify({ provider, account: { provider, name: "a" }, updatedAt: now }));
	const address = remote ? "machine/focus" : "focus";
	const storage = new Map<string, string>();
	let pin: string | undefined = "a";
	let fail = false;
	const selectionCommands: string[][] = [];
	const source = readFileSync(new URL("../herdr-app/mods/omo-quota/main.js", import.meta.url), "utf8")
		.replace(/^import .* from .*;\n/gm, "").replace("export default class OmoQuota", "class OmoQuota");
	const Quota = runInNewContext(`${source}\nOmoQuota`, {
		Date: class extends Date { static now() { return now; } },
		View: class {}, div: element, image: element, h_flex: element, v_flex: element,
		appHome: () => "/app", home: () => "/home", notify: () => {},
		localStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) },
		readTextFile: async (path: string) => path.endsWith("paths.json") ? JSON.stringify({ dataDir: root, cliPath: "/repo/bin/omo-mods.ts", bunPath: "/bin/bun" }) : files.get(path),
		// As in Herdr: a watch stays pending until something changes (nothing does here).
		watchFolder: () => Object.assign(new Promise<string[]>(() => {}), { cancel: () => {} }),
		focused: () => ({ terminal: address, tab: "tab" }),
		panes: () => [{ terminal: address, tab: "tab" }, { terminal: "other", tab: "tab" }],
		exec: async (command: string, args: string[]) => {
			if (command === "/bin/bun") {
				if (args[2] === "pins") return { code: 0, stdout: JSON.stringify({ [provider]: { ...(pin ? { pinned: pin, manual: pin } : {}), accounts: ["a", "b"] } }) };
				selectionCommands.push(args);
				if (fail) return { code: 1, stdout: "" };
				pin = args[2] === "auto" ? undefined : args[4];
				return { code: 0, stdout: "" };
			}
			const rel = args[0]?.replace(".omo/agent/omo-mods", root);
			return { code: 0, stdout: command === "cat" ? files.get(rel ?? "") : JSON.stringify({ providers: { [provider]: { pin: "a", lastUsed: "b" } } }) };
		},
		theme: () => new Proxy({}, { get: (_target, key) => key === "accent" ? "#aa88ff" : "#111111" }),
	});
	const view = new Quota();
	// The clock never moves here, so a sleep never ends; the watch loops stay parked on their watch.
	const cx = { spawn: (run: (context: unknown) => Promise<unknown>) => pending.push(run(cx)), notify: () => {}, sleep: () => new Promise<void>(() => {}), timer: { every: () => {} } };
	// Every stub answers at once, so one macrotask turn finishes every chain that can finish (microtasks drain first).
	const drain = async () => { pending.length = 0; await new Promise<void>((resolve) => setImmediate(resolve)); };
	view.init({}, cx);
	await drain();
	view.render(cx);
	await drain();
	view.render(cx);
	await drain();
	const rendered: Node = view.render(cx);
	const nodes: Node[] = [];
	const text: string[] = [];
	const walk = (item: unknown): void => {
		if (typeof item === "string") text.push(item);
		else if (item && typeof item === "object" && "kids" in item && Array.isArray(item.kids)) {
			nodes.push(item as Node);
			for (const child of item.kids) walk(child);
		}
	};
	walk(rendered);
	expect(view.currentAccount).toMatchObject({ provider, name: "b" });
	expect(text.filter(t => t === "Using now")).toEqual(["Using now"]);
	expect(text.filter(t => t === "pinned")).toEqual(["pinned"]);
	expect(text).toContain("switches on next turn");
	expect(text.some(t => t.includes("Claude b · this session"))).toBe(true);
	expect(text.filter(t => t.startsWith("⚠ Stale reading"))).toEqual(["⚠ Stale reading from 3h ago · no management API at https://hub.test (HTTP 404)"]);
	const using = nodes.find(n => n.kids.includes("Using now"));
	expect(using?.props.bg).toBe("#aa88ff");
	expect(nodes.find(n => n.props.id === "resets-0-1")?.props.tooltip).toBe("Free reset: 1/2 · paused · expires 2026-12-01 · clears seven_day");
	const click = (id: string) => {
		nodes.length = 0;
		text.length = 0;
		walk(view.render(cx));
		const callback = nodes.find(n => n.props.id === id)?.props.on_click;
		if (typeof callback !== "function") throw new Error(`missing control ${id}`);
		callback({}, cx);
	};
	expect(nodes.some(n => n.props.id === `use-${provider}-a`)).toBe(false);
	click(`use-${provider}-b`);
	expect(view.selection[provider].pending).toBe(true);
	await drain();
	expect(selectionCommands[0]).toEqual(["/repo/bin/omo-mods.ts", "usage", "pin", provider, "b"]);
	nodes.length = 0;
	text.length = 0;
	walk(view.render(cx));
	expect(nodes.some(n => n.props.id === `use-${provider}-b`)).toBe(false);
	expect(nodes.some(n => n.props.id === `use-${provider}-a`)).toBe(true);
	expect(text).not.toContain("switches on next turn");
	expect(text).toContain("✓");
	click(`auto-${provider}`);
	await drain();
	nodes.length = 0;
	walk(view.render(cx));
	expect(nodes.some(n => n.props.id === `auto-${provider}`)).toBe(false);
	expect(selectionCommands[1]).toEqual(["/repo/bin/omo-mods.ts", "usage", "auto", provider]);
	fail = true;
	click(`use-${provider}-a`);
	await drain();
	expect(view.selection[provider]).toMatchObject({ text: "✗", error: "Account selection failed" });
});
