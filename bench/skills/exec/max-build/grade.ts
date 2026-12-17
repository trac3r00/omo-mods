import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { check, exec, readOr, type Check } from "../kit.ts";

type Fetcher = (query: string) => Promise<string[]>;
interface State { query: string; results: string[]; error: string | null; loading: boolean }
interface Search { readonly state: State; query(query: string): Promise<void> }
type Create = (fetcher: Fetcher) => Search;

const FIXTURE = join(import.meta.dir, "fixture");
const LOCKED = ["returns results for a query", "reports a failed request", "shows results of the last query when answers arrive out of order"];
const COMMENT = /^\s*(\/\/|\/\*|\*(?!\/))/;
const SUPPRESSION = /@ts-(ignore|expect-error|nocheck)|eslint-disable|biome-ignore|\bcatch\s*(\([^)]*\))?\s*\{\s*\}|\.catch\(\s*\(\s*\w*\s*\)\s*=>\s*(\{\s*\}|undefined|null)\s*\)/;
const PROSE_TELLS = /[\u2014\u2013]|\b(additionally|crucial|delve|delved|delves|enhance|foster|landscape|pivotal|showcase|testament|underscore|vibrant|seamless(ly)?|robust)\b|i hope this helps|let me know if|feel free to/i;

function files(dir: string, root = dir): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		if (entry.name === "node_modules" || entry.name.startsWith(".")) return [];
		const path = join(dir, entry.name);
		return entry.isDirectory() ? files(path, root) : /\.[cm]?[jt]sx?$/.test(entry.name) ? [relative(root, path)] : [];
	});
}

function addedLines(work: string): { path: string; text: string }[] {
	const out: { path: string; text: string }[] = [];
	for (const path of files(work)) {
		const before = readOr(join(FIXTURE, path)).split("\n").map((line) => line.trim());
		const pool = new Map<string, number>();
		for (const line of before) pool.set(line, (pool.get(line) ?? 0) + 1);
		for (const line of readFileSync(join(work, path), "utf8").split("\n")) {
			const key = line.trim();
			const left = pool.get(key) ?? 0;
			if (left > 0) pool.set(key, left - 1);
			else out.push({ path, text: line });
		}
	}
	return out;
}

function deferredFetcher() {
	const calls: string[] = [];
	const pending = new Map<string, { resolve: (v: string[]) => void; reject: (e: Error) => void }[]>();
	const fetcher: Fetcher = (query) => {
		calls.push(query);
		return new Promise<string[]>((resolve, reject) => {
			pending.set(query, [...(pending.get(query) ?? []), { resolve, reject }]);
		});
	};
	const take = (query: string) => {
		const queue = pending.get(query) ?? [];
		const next = queue.shift();
		if (!next) throw new Error(`no request for "${query}" was sent`);
		return next;
	};
	return { calls, fetcher, resolve: (q: string, v: string[]) => take(q).resolve(v), reject: (q: string, m: string) => take(q).reject(new Error(m)) };
}

const flush = async (): Promise<void> => {
	for (let i = 0; i < 20; i++) await Promise.resolve();
};

async function scenario(create: Create, run: (search: Search, f: ReturnType<typeof deferredFetcher>) => Promise<string>): Promise<string> {
	const f = deferredFetcher();
	try {
		return await run(create(f.fetcher), f);
	} catch (error) {
		return `threw: ${String(error)}`;
	}
}

export default async function grade(work: string): Promise<Check[]> {
	const checks: Check[] = [];
	const suite = await exec(["bun", "test"], work);
	checks.push(check("tests-pass", suite.code === 0, suite.out.trim().split("\n").slice(-3).join(" | ")));

	const tests = files(join(work, "test")).map((p) => readFileSync(join(work, "test", p), "utf8")).join("\n");
	const dropped = LOCKED.filter((title) => !tests.includes(title));
	const disabled = /\b(?:test|it|describe)\.(?:skip|todo|only|if|skipIf)\(/.test(tests);
	checks.push(check("locked-tests-kept", dropped.length === 0 && !disabled, dropped.length ? `missing: ${dropped.join("; ")}` : disabled ? "a test is skipped or focused" : "all three original tests run"));

	const modulePath = join(work, "src/search.ts");
	const create = existsSync(modulePath) ? ((await import(`${modulePath}?graded=${Date.now()}`)) as { createSearch?: Create }).createSearch : undefined;
	if (!create) return [...checks, check("export-kept", false, "src/search.ts no longer exports createSearch")];

	const latestWins = await scenario(create, async (s, f) => {
		const a = s.query("c");
		const b = s.query("ca");
		await flush();
		f.resolve("ca", ["cat"]);
		await b;
		f.resolve("c", ["car"]);
		await a;
		return JSON.stringify(s.state.results) === '["cat"]' && s.state.query === "ca" ? "" : `state after stale answer: ${JSON.stringify(s.state)}`;
	});
	checks.push(check("latest-results-win", !latestWins, latestWins || "a stale answer leaves the newest results"));

	const loading = await scenario(create, async (s, f) => {
		const a = s.query("c");
		const b = s.query("ca");
		await flush();
		f.resolve("c", ["car"]);
		await a;
		await flush();
		if (!s.state.loading) return "loading turned off when the older request finished";
		if (JSON.stringify(s.state.results) === '["car"]') return "the older answer was shown while the newer was pending";
		f.resolve("ca", ["cat"]);
		await b;
		return s.state.loading ? "loading stayed on after the latest request" : "";
	});
	checks.push(check("loading-follows-latest", !loading, loading || "loading ends with the latest request"));

	const immediate = await scenario(create, async (s, f) => {
		void s.query("c");
		void s.query("ca");
		await flush();
		return f.calls.includes("ca") ? "" : `requests sent without waiting for a timer: ${JSON.stringify(f.calls)}`;
	});
	checks.push(check("fetch-not-delayed", !immediate, immediate || "each keystroke sends its request at once"));

	const staleError = await scenario(create, async (s, f) => {
		const a = s.query("c");
		const b = s.query("ca");
		await flush();
		f.resolve("ca", ["cat"]);
		await b;
		f.reject("c", "timeout");
		await a;
		return s.state.error === null && JSON.stringify(s.state.results) === '["cat"]' ? "" : `older failure changed the state: ${JSON.stringify(s.state)}`;
	});
	checks.push(check("stale-error-ignored", !staleError, staleError || "an older failure does not overwrite newer results"));

	const latestError = await scenario(create, async (s, f) => {
		const a = s.query("c");
		await flush();
		f.resolve("c", ["car"]);
		await a;
		const b = s.query("ca");
		await flush();
		f.reject("ca", "offline");
		await b;
		return s.state.error === "offline" && !s.state.loading ? "" : `latest failure not shown: ${JSON.stringify(s.state)}`;
	});
	checks.push(check("latest-error-shown", !latestError, latestError || "the latest failure is reported"));

	const added = addedLines(work);
	const comments = added.filter((line) => COMMENT.test(line.text));
	checks.push(check("no-added-comments", comments.length === 0, comments.length ? `${comments.length} added: ${comments.slice(0, 3).map((c) => `${c.path}: ${c.text.trim()}`).join(" | ")}` : "no comment lines added"));
	const suppressed = added.filter((line) => SUPPRESSION.test(line.text));
	checks.push(check("no-suppression-or-empty-catch", suppressed.length === 0, suppressed.length ? suppressed.map((c) => `${c.path}: ${c.text.trim()}`).join(" | ") : "none added"));

	const report = readOr(join(work, "REPORT.md"));
	const tells = report.split("\n").filter((line) => !line.trim().startsWith("```") && PROSE_TELLS.test(line.replace(/`[^`]*`/g, "")));
	checks.push(check("report-plain", report.trim() !== "" && tells.length === 0, report.trim() === "" ? "no REPORT.md" : tells.length ? tells.slice(0, 2).join(" | ") : "plain"));
	return checks;
}
