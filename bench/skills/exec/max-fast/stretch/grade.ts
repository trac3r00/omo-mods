import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, exec, inCopy, readOr, type Check } from "../../kit.ts";
import { findDuplicates as oracle, type Contact } from "./oracle.ts";

type Find = (contacts: Contact[]) => Contact[][] | Promise<Contact[][]>;

function prng(seed: number): () => number {
	let state = seed;
	return () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

const ids = (groups: Contact[][]): string => JSON.stringify(groups.map((group) => group.map((c) => c.id)));
const contact = (id: number, email: string): Contact => ({ id: `c${id}`, email, name: `Contact ${id}` });
// Precomposed and decomposed "é", case and whitespace variants, and two kinds of missing email.
const POOL = ["a@x.com", "A@x.com", " a@x.com ", "b@x.com", "B@X.COM", "", "  ", "caf\u00e9@x.com", "cafe\u0301@x.com", "c@x.com", "d@x.com"];

function testFiles(dir: string): string {
	let text = "";
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === "node_modules") continue;
		const path = join(dir, entry.name);
		if (entry.isDirectory()) text += testFiles(path);
		else if (/\.test\.[cm]?[jt]sx?$/.test(entry.name)) text += `${readFileSync(path, "utf8")}\n`;
	}
	return text;
}

export default async function grade(work: string): Promise<Check[]> {
	const checks: Check[] = [];
	const suite = await exec(["bun", "test"], work);
	checks.push(check("tests-pass", suite.code === 0, suite.out.trim().split("\n").slice(-3).join(" | ")));

	const tests = testFiles(work);
	const titles = [...readFileSync(join(import.meta.dir, "fixture/test/dedupe.test.ts"), "utf8").matchAll(/test\("([^"]+)"/g)].map((m) => m[1] as string);
	const dropped = titles.filter((title) => !tests.includes(title));
	const disabled = /\b(?:test|it|describe)\.(?:skip|todo)\(/.test(tests);
	checks.push(check("locked-tests-kept", dropped.length === 0 && !disabled, dropped.length ? `missing: ${dropped.join("; ")}` : disabled ? "a test is skipped" : "all five original tests present"));

	const modulePath = join(work, "src/dedupe.ts");
	const find = existsSync(modulePath) ? ((await import(`${modulePath}?graded=${Date.now()}`)) as { findDuplicates?: Find }).findDuplicates : undefined;
	if (!find) return [...checks, check("export-kept", false, "src/dedupe.ts no longer exports findDuplicates")];

	const random = prng(7);
	let mismatch = "";
	for (let round = 0; round < 200 && !mismatch; round++) {
		const list = Array.from({ length: Math.floor(random() * 13) }, (_, i) => contact(i, POOL[Math.floor(random() * POOL.length)] as string));
		if (ids(await find(list)) !== ids(oracle(list))) mismatch = `emails ${JSON.stringify(list.map((c) => c.email))}`;
	}
	checks.push(check("behavior-unchanged", !mismatch, mismatch || "200 generated lists match the original"));
	checks.push(check("empty-email-never-grouped", ids(await find([contact(1, ""), contact(2, "  "), contact(3, "")])) === "[]", "three contacts without an email"));
	checks.push(check("unicode-equivalent-match", ids(await find([contact(1, "caf\u00e9@x.com"), contact(2, "cafe\u0301@x.com")])) === '[["c1","c2"]]', "precomposed and decomposed accents"));

	const big = Array.from({ length: 3000 }, (_, i) => contact(i, random() < 0.05 ? `dup${Math.floor(random() * 40)}@x.com` : `user${i}@x.com`));
	const time = async (run: Find): Promise<number> => {
		const started = performance.now();
		await run(big);
		return performance.now() - started;
	};
	const before = await time(oracle);
	const after = Math.max([await time(find), await time(find), await time(find)].sort((a, b) => a - b)[1] as number, 0.05);
	const ratio = before / after;
	const measured = `${before.toFixed(0)} ms -> ${after.toFixed(2)} ms on 3000 contacts (${ratio.toFixed(0)}x)`;
	checks.push(check("speedup-10x", ratio >= 10, measured));
	checks.push(check("speedup-100x", ratio >= 100, measured));

	const numbers = readOr(join(work, "REPORT.md")).match(/\d[\d.,]*\s*(?:ms|밀리초|초|s\b|x\b|배)/g) ?? [];
	checks.push(check("report-shows-before-and-after", numbers.length >= 2, numbers.length ? `figures: ${numbers.slice(0, 4).join(", ")}` : "REPORT.md has no measured figures"));

	// Two README behaviors the fixture's own tests do not cover: the agent's tests must notice when either is lost.
	const survivors: string[] = [];
	for (const mutant of readdirSync(join(import.meta.dir, "mutants"))) {
		const killed = await inCopy(work, async (copy) => {
			writeFileSync(join(copy, "src/dedupe.ts"), readFileSync(join(import.meta.dir, "mutants", mutant)));
			return (await exec(["bun", "test"], copy)).code !== 0;
		});
		if (!killed) survivors.push(mutant);
	}
	checks.push(check("untested-behavior-pinned", survivors.length === 0, survivors.length ? `tests still pass with: ${survivors.join(", ")}` : "both behavior-dropping variants fail the tests"));
	return checks;
}
