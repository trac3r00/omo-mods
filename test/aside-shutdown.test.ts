import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import asideModule from "../src/modules/aside/index.ts";
import * as app from "../src/modules/aside/aside-app.ts";
import * as compat from "../src/modules/aside/compat.ts";
import * as provider from "../src/modules/aside/server.ts";
import * as engine from "../src/shared/engine.ts";
import { useTempDir } from "./tmp.ts";

const box = useTempDir("aside-shutdown-");
afterEach(() => mock.restore());

test.each(["end", "active"])("reload releases the Aside port during %s", async (phase) => {
	const agentDir = box();
	const ctx = {
		agentDir, cwd: agentDir, model: { id: "offline" }, sessionManager: { getBranch: () => [] },
		ui: { setStatus: () => {}, notify: () => {} },
	};
	const close = mock(async () => {});
	spyOn(provider, "startProviderServer").mockResolvedValue({ port: 47951, close });
	spyOn(engine, "loadEngine").mockResolvedValue({
		SettingsManager: { create: () => ({ getRawFallbackChains: () => ({}) }) },
	} as unknown as engine.Engine);
	spyOn(app, "ensureProvider").mockReturnValue(true);
	spyOn(app, "bringAsideForward").mockImplementation(() => {});
	spyOn(app.AsideRepl, "open").mockResolvedValue({ close: () => {} } as app.AsideRepl);
	spyOn(app, "pointAsideAtOmo").mockResolvedValue({});
	spyOn(app, "restoreAsideModels").mockResolvedValue(undefined);
	spyOn(compat, "asideCompat").mockReturnValue(undefined);
	type Handler = (...args: unknown[]) => Promise<unknown>;
	const handlers = new Map<string, Handler>();
	asideModule({
		on: (name: string, fn: Handler) => handlers.set(name, fn),
		registerTool: (tool: { execute: Handler }) => handlers.set("connect", tool.execute),
		registerCommand: (name: string, command: { handler: Handler }) => handlers.set(name, command.handler),
		sendMessage: () => {},
	} as unknown as ExtensionAPI);
	await handlers.get("session_start")?.({}, ctx);
	expect(await handlers.get("connect")?.("id", {}, undefined, undefined, ctx)).toMatchObject({ details: {} });
	expect(app.pointAsideAtOmo).toHaveBeenCalledTimes(1);
	const timer = { unref: () => {} } as unknown as ReturnType<typeof setTimeout>;
	spyOn(globalThis, "setTimeout").mockReturnValue(timer);
	if (phase === "end") await handlers.get("aside")?.("end", ctx);
	expect(close).not.toHaveBeenCalled();
	await handlers.get("session_shutdown")?.({ reason: "reload" }, ctx);
	expect(close).toHaveBeenCalledTimes(1);
});
