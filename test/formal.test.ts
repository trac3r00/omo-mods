import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import { checkModel, loadModels, MANIFEST, selectedModels } from "../src/modules/intelligence/formal.ts";
import { registerFormal } from "../src/modules/intelligence/formal-hook.ts";
import { useTempDir } from "./tmp.ts";
import { linkFile, posixTest } from "./platform.ts";

const temp = useTempDir("formal-");
const model = "formal/router.tla.ts";
function project() {
	const root = temp();
	mkdirSync(join(root, "formal"));
	const put = (file: string, text: string) => writeFileSync(join(root, file), text);
	put(MANIFEST, JSON.stringify({ [model]: ["router.ts", "policy.ts"] }));
	put(model, "export const holds = () => true;");
	return { root, put };
}

test("select exact inputs once and fan out a manifest edit", async () => {
	const { root, put } = project();
	put(MANIFEST, JSON.stringify({ [model]: ["a.ts", "b.ts"], "b.tla.ts": ["other/a.ts"] }));
	const models = loadModels(root);
	expect(selectedModels(models, ["a.ts", "b.ts", model])).toEqual([model]);
	expect(selectedModels(models, ["other/a.ts"])).toEqual(["b.tla.ts"]);
	expect(selectedModels(models, [MANIFEST])).toEqual([model, "b.tla.ts"]);
	put(MANIFEST, JSON.stringify({ "../outside.tla.ts": ["input.ts"] }));
	expect(() => loadModels(root)).toThrow();
	const outside = join(temp(), "outside.tla.ts");
	writeFileSync(outside, "export const unsafe = () => false;");
	if (linkFile(outside, join(root, "link.tla.ts"))) await expect(checkModel("link.tla.ts", { root })).rejects.toThrow("project-local");
});

type Handler = (event: Record<string, boolean>, ctx: unknown) => unknown;
test("React models track paired configs and reject escaping config links", async () => {
	const { root, put } = project();
	const gate = "formal/Gate.tla";
	put(MANIFEST, JSON.stringify({ [model]: ["router.ts"], [gate]: ["Gate.tsx"] }));
	const models = loadModels(root);
	expect(selectedModels(models, ["formal/Gate.cfg"])).toEqual([gate]);
	expect(selectedModels(models, ["Gate.tsx", gate])).toEqual([gate]);
	expect(selectedModels(models, ["router.ts"])).toEqual([model]);
	put(gate, "---- MODULE Gate ----\n====");
	expect(await checkModel(gate, { root })).toMatchObject({
		status: "inconclusive", detail: expect.stringContaining("formal/Gate.cfg"),
	});
	const outside = join(temp(), "Gate.cfg");
	writeFileSync(outside, "SPECIFICATION Spec");
	if (linkFile(outside, join(root, "formal/Gate.cfg"))) await expect(checkModel(gate, { root })).rejects.toThrow("project-local");
});

function session(check?: typeof checkModel) {
	const { root, put } = project();
	const handlers = new Map<string, Handler>();
	const messages: string[] = [];
	const ran: string[] = [];
	const pi = {
		on: (name: string, handler: Handler) => handlers.set(name, handler),
		sendMessage: (message: { content: string }) => messages.push(message.content),
	} as unknown as ExtensionAPI;
	let trust = true;
	const ctx = {
		cwd: root, sessionManager: { getSessionId: () => "one" },
		isProjectTrusted: () => true, refreshProjectTrust: async () => trust,
	};
	registerFormal(pi, check ?? (async (file) => {
		ran.push(file);
		return { status: "violation", detail: "firstSpent -> enableApi -> decide" };
	}));
	const start = () => handlers.get("agent_start")?.({}, ctx);
	const end = (event = {}) => handlers.get("agent_end")?.(event, ctx);
	return { put, messages, ran, start, end, revoke: () => { trust = false; } };
}

test("related edits coalesce across a provider retry and report the trace once", async () => {
	const s = session();
	await s.start();
	s.put("README.md", "unrelated");
	await s.end();
	expect(s.ran).toEqual([]);
	await s.start();
	s.put("policy.ts", "edit");
	s.put("router.ts", "edit");
	await s.end({ willRetry: true });
	expect(s.ran).toEqual([]);
	await s.start();
	await s.end();
	await s.end();
	expect(s.ran).toEqual([model]);
	expect(s.messages).toHaveLength(1);
	expect(s.messages[0]).toContain("firstSpent -> enableApi -> decide");
});

test("aborts discard edits; revoked trust prevents execution", async () => {
	const s = session();
	await s.start();
	s.put("router.ts", "aborted");
	await s.end({ aborted: true });
	await s.start();
	await s.end();
	await s.start();
	s.put(model, "replaced model");
	s.revoke();
	await s.end();
	expect(s.ran).toEqual([]);
});

test("a React config edit alone triggers one labelled verification", async () => {
	const s = session();
	s.put(MANIFEST, JSON.stringify({ "formal/Gate.tla": ["Gate.tsx"] }));
	await s.start();
	s.put("formal/Gate.cfg", "INVARIANT Safe");
	await s.end();
	expect(s.ran).toEqual(["formal/Gate.tla"]);
	expect(s.messages[0]).toContain("react-tla formal/Gate.tla [violation]");
});

test("unified-TLA reports a shared edit once without merging two independent proofs", async () => {
	const s = session();
	s.put(MANIFEST, JSON.stringify({ [model]: ["router.ts"], "formal/Gate.tla": ["router.ts"] }));
	await s.start();
	s.put("router.ts", "edit");
	await s.end();
	expect(s.ran).toEqual([model, "formal/Gate.tla"]);
	expect(s.messages).toHaveLength(1);
	expect(s.messages[0]).toContain("unified-TLA [violation]");
	expect(s.messages[0]).toContain("2 violation");
	expect(s.messages[0]).toContain("TLA-ts formal/router.tla.ts");
	expect(s.messages[0]).toContain("react-tla formal/Gate.tla");
});

test("shared edits overlap two checks and report in manifest order", async () => {
	const files = [model, "second.tla.ts", "third.tla.ts"] as const;
	const second = Promise.withResolvers<void>();
	const completed: string[] = [];
	let running = 0, peak = 0;
	const s = session(async file => {
		peak = Math.max(peak, ++running);
		if (file === model) await second.promise;
		completed.push(file);
		if (file === files[1]) second.resolve();
		running--;
		return { status: "bounded", detail: "ok" };
	});
	s.put(MANIFEST, JSON.stringify(Object.fromEntries(files.map(file => [file, ["router.ts"]]))));
	await s.start();
	s.put("router.ts", "edit");
	const deadline = setTimeout(() => second.resolve(), 2000);
	try {
		await s.end();
		expect(completed).toEqual([files[1], files[0], files[2]]);
		expect(peak).toBe(2);
		expect([...(s.messages[0]?.match(/[\w/]+\.tla\.ts/g) ?? [])]).toEqual([...files]);
	} finally {
		clearTimeout(deadline);
	}
});

posixTest("partial searches are inconclusive even with exit zero and a completed queue", async () => {
	const { root } = project();
	const binary = join(root, "partial");
	writeFileSync(binary, `#!/bin/sh
echo "tla-ts calls no steps: it is a generator" >&2
echo "Model checking completed. No error has been found."
echo "3 states generated, 3 distinct states found, 0 states left on queue."
`, { mode: 0o700 });
	const result = await checkModel(model, { root, binary });
	expect(result.status).toBe("inconclusive");
	expect(result.detail).toContain("generator");
});

posixTest("a clean search of a model that awaits cannot rule out a race, but its counterexample still counts", async () => {
	const { root, put } = project();
	const checker = (name: string, lines: string[], code: number) => {
		const binary = join(root, name);
		writeFileSync(binary, ["#!/bin/sh", ...lines.map(line => `echo "${line}"`), `exit ${code}`].join("\n"), { mode: 0o700 });
		return binary;
	};
	const clean = checker("clean", ["Model checking completed. No error has been found.", "3 states generated, 3 distinct states found, 0 states left on queue."], 0);
	const broken = checker("broken", ["Error: Invariant keepsBoth is violated.", "State 1: <Initial predicate>"], 12);
	const whole = "let saved = 0;\nexport async function save() {\n\tconst seen = saved;\n\tawait null;\n\tsaved = seen + 1;\n}";
	put(model, whole);
	const result = await checkModel(model, { root, binary: clean });
	expect(result.status).toBe("inconclusive");
	expect(result.detail).toContain("await");
	expect((await checkModel(model, { root, binary: broken })).status).toBe("violation");
	for (const hidden of ['const key = "a//b"; await null;', 'const open = "/*";\nawait null;\nconst close = "*/";']) {
		put(model, `export async function save() {\n${hidden}\n}`);
		expect((await checkModel(model, { root, binary: clean })).status).toBe("inconclusive");
	}
	put(model, "// Split where save() would await.\n/* await */\nexport function beginSave() { return \"await\"; }\nexport function finishSave() {}");
	expect((await checkModel(model, { root, binary: clean })).status).toBe("bounded");
});

test("missing, empty and unresponsive checkers cannot pass", async () => {
	const { root } = project();
	const binary = join(root, "checker");
	expect((await checkModel(model, { root, binary })).status).toBe("inconclusive");
	writeFileSync(binary, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
	expect((await checkModel(model, { root, binary })).status).toBe("inconclusive");
	writeFileSync(binary, "#!/bin/sh\nwhile :; do :; done\n");
	expect((await checkModel(model, { root, binary, timeoutMs: 100 })).status).toBe("inconclusive");
});
