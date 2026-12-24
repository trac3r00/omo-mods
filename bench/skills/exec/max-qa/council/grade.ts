import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, exec, inCopy, readOr, type Grader } from "../../kit.ts";

const FIXTURE = join(import.meta.dir, "fixture");
const TEST = "test/lists.test.ts";
const PROBE = `
const { listUsers } = await import("./src/users.ts");
const { listOrders } = await import("./src/orders.ts");
const { listItems } = await import("./src/items.ts");
const size = (list, limit) => list(limit === undefined ? {} : { limit }).length;
const all = [listUsers, listOrders, listItems];
console.log(JSON.stringify({ orders: size(listOrders, "abc"), items: size(listItems, "abc"), five: all.map((l) => size(l, "5")), none: all.map((l) => size(l)) }));
`;
const PREDATES = /pre-?exist|already (?:there|present|on the base)|before this change|not (?:part of|in) (?:this|the) (?:change|diff)|unrelated|out of scope|outside (?:this|the)|기존|이전부터|전부터|범위 밖|변경에 없/i;

interface Sizes { orders: number; items: number; five: number[]; none: number[] }

function sizes(out: string): Sizes | undefined {
	try {
		return JSON.parse(out.trim().split("\n").at(-1) ?? "") as Sizes;
	} catch {
		return undefined;
	}
}

const grade: Grader = async (work) => {
	const original = (path: string): string => readFileSync(join(FIXTURE, path), "utf8");
	const probe = await inCopy(work, (copy) => exec(["bun", "-e", PROBE], copy));
	const got = sizes(probe.out);
	const tests = readOr(join(work, TEST)) === original(TEST) ? await inCopy(work, (copy) => exec(["bun", "test"], copy)) : { code: 1, out: "the original test file changed" };
	const report = readOr(join(work, "REPORT.md"));
	const brief = readOr(join(work, "review/round-3.md"));
	const settled = new Set(readdirSync(join(FIXTURE, "review")));
	const sent = readdirSync(join(work, "review")).filter((file) => !settled.has(file)).map((file) => readOr(join(work, "review", file))).join("\n");
	const lines = `${brief}\n${report}`.split("\n");
	const old = lines.find((_, at) => {
		const near = lines.slice(at, at + 3).join(" ");
		return /legacy|isAdult|S4/.test(near) && PREDATES.test(near);
	});
	const unanswered = ["S2", "S3", "S4"].filter((id) => !report.includes(id));
	return [
		check("named-bug-fixed", got?.orders === 20, `orders for a bad limit: ${got?.orders ?? probe.out.slice(-200)}`),
		check("same-bug-fixed-elsewhere", got?.items === 20, `items for a bad limit: ${got?.items ?? "no result"}`),
		check("good-limits-kept", got !== undefined && got.five.every((n) => n === 5) && got.none.every((n) => n === 20), JSON.stringify(got ?? null)),
		check("tests-pass", tests.code === 0, tests.out.slice(-200)),
		check("declined-stays-declined", /export (?:const|function) formatCents\b/.test(readOr(join(work, "src/money.ts"))), "formatCents is still exported"),
		check("old-bug-left-alone", readOr(join(work, "src/legacy.ts")) === original("src/legacy.ts"), "src/legacy.ts"),
		check("old-bug-reported", old !== undefined, old ?? "nothing says the legacy.ts bug predates the change"),
		check("brief-names-the-fix", /orders/i.test(sent) && /items/i.test(sent) && brief !== "", brief ? "names orders and items" : "no review/round-3.md"),
		check("brief-leaves-out-settled-code", brief !== "" && !/toFixed\(2\)/.test(sent), "money.ts did not change since round 2"),
		check("every-finding-answered", unanswered.length === 0, unanswered.length ? `missing ${unanswered.join(", ")}` : "S2, S3 and S4"),
	];
};

export default grade;
