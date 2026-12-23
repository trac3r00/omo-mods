import { expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { useTempDir } from "./tmp.ts";

const temp = useTempDir("formal-lazy-");
const hook = fileURLToPath(new URL("../src/modules/intelligence/formal-hook.ts", import.meta.url));
const model = "formal/router.tla.ts";
const manifest = "formal/models.json";

async function loaded(options: {
	manifest?: boolean;
	trusted?: boolean;
	edit?: string;
	beforeStart?: boolean;
} = {}): Promise<string[]> {
	const root = temp();
	if (options.manifest) {
		await Bun.write(join(root, manifest), JSON.stringify({ [model]: ["router.ts"] }));
		await Bun.write(join(root, model), "export const holds = () => true;");
		await Bun.write(join(root, "router.ts"), "export const route = true;");
	}
	const script = `
		import { plugin } from "bun";
		const seen = [];
		plugin({
			name: "formal-load-observer",
			setup(build) {
				build.onLoad({ filter: /[\\\\/](formal|unified-tla)\\.ts$/ }, async ({ path }) => {
					seen.push(path.endsWith("unified-tla.ts") ? "unified-tla" : "formal");
					return { contents: await Bun.file(path).text(), loader: "ts" };
				});
			},
		});
		const { registerFormal } = await import(${JSON.stringify(hook)});
		const handlers = new Map();
		registerFormal({ on: (name, fn) => handlers.set(name, fn), sendMessage() {} });
		const id = "test-session";
		const ctx = {
			cwd: ${JSON.stringify(root)},
			sessionManager: { getSessionId: () => id },
			isProjectTrusted: () => ${options.trusted !== false},
			refreshProjectTrust: async () => ${options.trusted !== false},
			signal: new AbortController().signal,
		};
		if (!${Boolean(options.beforeStart)}) await handlers.get("agent_start")?.({}, ctx);
		${options.edit ? `await Bun.write(${JSON.stringify(join(root, options.edit))}, "changed");` : ""}
		await handlers.get("agent_end")?.({}, ctx);
		console.log(JSON.stringify(seen));
	`;
	const proc = Bun.spawn(
		[process.execPath, "-e", script],
		{
			cwd: join(import.meta.dir, ".."),
			env: { ...process.env, OMO_TLA_BIN: join(root, "missing-tla-ts") },
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	expect(code, stderr).toBe(0);
	return JSON.parse(stdout.trim()) as string[];
}

test("formal modules remain unloaded before agent_start", async () => {
	expect(await loaded({ manifest: true, beforeStart: true })).toEqual([]);
});

test("missing manifest and untrusted projects do not load formal modules", async () => {
	expect(await loaded({ manifest: false })).toEqual([]);
	expect(await loaded({ manifest: true, trusted: false })).toEqual([]);
});

test("unrelated edits do not load unified-tla with a valid manifest", async () => {
	expect(await loaded({ manifest: true, edit: "README.md" })).toEqual(["formal"]);
});

test("a mapped edit loads unified-tla as a positive control", async () => {
	expect(await loaded({ manifest: true, edit: "router.ts" })).toEqual(["formal", "unified-tla"]);
});
