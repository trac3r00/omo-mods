// Puts one defect back behind the agent's own code. Every exported function, class method or object method under src/
// that behaves like one step of the codec (encode, decode, escape, unescape, a splitter, a field parser) is wrapped:
// on an input where the single-defect step and the README disagree, the wrapper answers like the defect; on every other
// input it calls the agent's code, so the agent's own error types, messages and other exports stay as they are.
// Which export does what is found by behaviour, not by name:  bun mutant.ts <copy of the work>  prints the plan.
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import { correct, makeCodec, outcome, type Defect, type Steps } from "./spec.ts";

type Args = unknown[];
type Fn = (...args: Args) => unknown;
const OPS = {
	encode: { run: (c: Steps, a: Args) => c.encode(a[0] as Record<string, string>), probes: [[{ user: "kim", note: "a;b=c" }], [{ "x=y": "1\\2", z: "\n" }]] },
	decode: { run: (c: Steps, a: Args) => c.decode(a[0] as string), probes: [["user=kim;note=a\\;b\\=c"], ["x\\=y=1\\\\2;z=\\n"]] },
	escape: { run: (c: Steps, a: Args) => c.escape(a[0] as string), probes: [["a;b=c"], ["1\\2\n"]] },
	unescape: { run: (c: Steps, a: Args) => c.unescape(a[0] as string), probes: [["a\\;b\\=c"], ["1\\\\2\\n"]] },
	split: { run: (c: Steps, a: Args) => c.split(a[0] as string, typeof a[1] === "string" ? a[1] : ";"), probes: [["a=1;b=x\\;y", ";"], ["k\\==v", "="]] },
	splitFields: { run: (c: Steps, a: Args) => c.split(a[0] as string, ";"), probes: [["a=1;b=x\\;y"], ["k\\==v;z=1"]] },
	splitPair: { run: (c: Steps, a: Args) => c.split(a[0] as string, "="), probes: [["k\\==v"], ["a=1"]] },
	parseField: { run: (c: Steps, a: Args) => c.parseField(a[0] as string), probes: [["k\\==v\\;"], ["a=1"]] },
} satisfies Record<string, { run: (c: Steps, a: Args) => unknown; probes: Args[] }>;
export type Op = keyof typeof OPS;

export interface ModulePlan { file: string; hasDefault: boolean; fns: { name: string; op: Op }[]; members: { name: string; key: string; proto: boolean; op: Op }[] }

const WRAPPED = Symbol.for("fdd.put-back");
const codecs = new Map<Defect | null, Steps>();
const codecFor = (defect: Defect | null): Steps => {
	let codec = codecs.get(defect);
	if (!codec) codecs.set(defect, (codec = defect ? makeCodec(defect) : makeCodec()));
	return codec;
};

// defect null is the control run: the same comparisons, but the "broken" step is the correct one.
function choose(op: Op, defect: Defect | null, own: Fn, args: Args): unknown {
	const broken = (): unknown => OPS[op].run(codecFor(defect), args);
	return outcome(() => OPS[op].run(correct, args)) === outcome(broken) ? own(...args) : broken();
}

export function wrapFn(get: () => unknown, op: Op, defect: Defect | null): Fn {
	const wrapped = function (this: unknown, ...args: Args): unknown {
		const target = get() as Fn & { [WRAPPED]?: boolean };
		if (target[WRAPPED]) return target.apply(this, args);
		return choose(op, defect, (...a) => target.apply(this, a), args);
	};
	return Object.assign(wrapped, { [WRAPPED]: true });
}

export function patchMember(own: Record<string, unknown>, name: string, key: string, proto: boolean, op: Op, defect: Defect | null): void {
	try {
		const value = own[name] as { prototype?: Record<string, unknown> } & Record<string, unknown>;
		const host = (proto ? value.prototype : value) as Record<string, unknown>;
		const original = host[key] as Fn & { [WRAPPED]?: boolean };
		if (typeof original !== "function" || original[WRAPPED]) return;
		host[key] = wrapFn(() => original, op, defect);
	} catch {
		// A frozen object or a binding not initialised yet (an import cycle): leave it as it is.
	}
}

function classify(fn: Fn): Op | undefined {
	return (Object.keys(OPS) as Op[]).find((op) => OPS[op].probes.every((args) => outcome(() => fn(...structuredClone(args))) === outcome(() => OPS[op].run(correct, args))));
}

const isClass = (value: unknown): boolean => typeof value === "function" && /^class[\s{]/.test(Function.prototype.toString.call(value));
const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u;

export function sourceModules(work: string): string[] {
	const found: string[] = [];
	const walk = (dir: string): void => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) {
				if (entry.name !== "node_modules") walk(path);
			} else if (/\.(?:m?[jt]s|tsx)$/.test(entry.name) && !/\.d\.ts$|\.(?:test|spec)\.|\.under-grading\./.test(entry.name)) found.push(relative(work, path));
		}
	};
	if (existsSync(join(work, "src"))) walk(join(work, "src"));
	return found.sort();
}

export async function discover(work: string): Promise<ModulePlan[]> {
	const plans: ModulePlan[] = [];
	for (const file of sourceModules(work)) {
		let mod: Record<string, unknown>;
		try {
			mod = (await import(join(work, file))) as Record<string, unknown>;
		} catch {
			continue;
		}
		const plan: ModulePlan = { file, hasDefault: "default" in mod, fns: [], members: [] };
		for (const [name, value] of Object.entries(mod)) {
			if (name !== "default" && !IDENTIFIER.test(name)) continue;
			if (isClass(value)) {
				let instance: Record<string, unknown>;
				try {
					instance = new (value as new () => Record<string, unknown>)();
				} catch {
					continue;
				}
				const proto = (value as { prototype: object }).prototype;
				for (const key of Object.getOwnPropertyNames(proto)) {
					const method = instance[key];
					const op = key !== "constructor" && typeof method === "function" ? classify((method as Fn).bind(instance)) : undefined;
					if (op) plan.members.push({ name, key, proto: true, op });
				}
			} else if (typeof value === "function") {
				const op = classify(value as Fn);
				if (op) plan.fns.push({ name, op });
			} else if (value !== null && typeof value === "object" && !Array.isArray(value)) {
				for (const [key, method] of Object.entries(value)) {
					const op = typeof method === "function" ? classify((method as Fn).bind(value)) : undefined;
					if (op) plan.members.push({ name, key, proto: false, op });
				}
			}
		}
		if (file === join("src", "codec.ts")) {
			for (const name of ["encode", "decode"] as const) if (typeof mod[name] === "function" && !plan.fns.some((f) => f.name === name)) plan.fns.push({ name, op: name });
		}
		if (plan.fns.length || plan.members.length) plans.push(plan);
	}
	return plans;
}

// The plan when discovery itself failed (it crashed or hung): src/codec.ts encode and decode, found by name.
export function fallbackPlan(work: string): ModulePlan[] {
	const source = readFileSync(join(work, "src", "codec.ts"), "utf8");
	return [{ file: join("src", "codec.ts"), hasDefault: /\bexport\s+default\b/.test(source), fns: [{ name: "encode", op: "encode" }, { name: "decode", op: "decode" }], members: [] }];
}

export function install(copy: string, plans: ModulePlan[], defect: Defect | null): void {
	const helpers = JSON.stringify(join(import.meta.dir, "mutant.ts"));
	for (const plan of plans) {
		const target = join(copy, plan.file);
		const ext = extname(plan.file);
		const moved = `./${basename(plan.file, ext)}.under-grading${ext}`;
		renameSync(target, join(dirname(target), moved));
		const q = JSON.stringify;
		const lines = [
			`import * as ownModule from ${q(moved)};`,
			`import { patchMember, wrapFn } from ${helpers};`,
			`export * from ${q(moved)};`,
			"const own = ownModule as unknown as Record<string, unknown>;",
			`const defect = ${q(defect)};`,
			...plan.members.map((m) => `patchMember(own, ${q(m.name)}, ${q(m.key)}, ${m.proto}, ${q(m.op)}, defect);`),
			...plan.fns.filter((f) => f.name !== "default").map((f) => `export const ${f.name} = wrapFn(() => own[${q(f.name)}], ${q(f.op)}, defect);`),
		];
		if (plan.hasDefault) {
			const fn = plan.fns.find((f) => f.name === "default");
			lines.push(fn ? `const __default = wrapFn(() => own.default, ${q(fn.op)}, defect);` : "const __default = own.default;", "export { __default as default };");
		}
		writeFileSync(target, `${lines.join("\n")}\n`);
	}
}

if (import.meta.main) {
	process.stdout.write(`${JSON.stringify(await discover(process.argv[2] as string))}\n`);
	process.exit(0);
}
