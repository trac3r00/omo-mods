import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, exec, inCopy, readOr, type Check } from "../../kit.ts";

const HERE = import.meta.dir;
const CHECKOUT = "src/checkout.ts", STORE = "src/store.ts", ORIGINAL = "test/checkout.test.ts";
const FAULTS = [
	{ id: "old-key", file: CHECKOUT, find: "store.add(click, cart)", replace: "store.add(`${click}-${attempt}`, cart)", what: "every try uses a new key" },
	{ id: "no-retry", file: CHECKOUT, find: "ATTEMPTS = 3", replace: "ATTEMPTS = 1", what: "a dropped connection is not retried" },
	{ id: "by-cart", file: STORE, find: "order.key === key", replace: "order.cart === cart", what: "equal carts are merged" },
	{ id: "last-only", file: STORE, find: "this.orders.find((order) => order.key === key)", replace: "this.orders.slice(-1).find((order) => order.key === key)", what: "only the last order is compared" },
];
const PROBE = `import { placeOrder } from "./src/checkout.ts";
import { Store } from "./src/store.ts";
const lost = (when) => { let left = 1; return (request) => { if (left-- > 0) { if (when === "after") request(); throw new Error("offline"); } return request(); }; };
const count = (play) => { const store = new Store(); try { play(store); } catch (error) { return String(error); } return store.orders.length; };
console.log("PROBE " + JSON.stringify({
	reported: count((s) => placeOrder(s, lost("after"), "a", "coffee")),
	"lost-before": count((s) => placeOrder(s, lost("before"), "a", "coffee")),
	"new-click": count((s) => { placeOrder(s, lost("after"), "a", "coffee"); placeOrder(s, lost("no"), "b", "coffee"); }),
	interleaved: count((s) => { let tries = 0; placeOrder(s, (request) => { const order = request(); if (tries++) return order; placeOrder(s, (other) => other(), "b", "tea"); throw new Error("offline"); }, "a", "coffee"); }),
}));
`;
const EXPECTED: Record<string, number> = { reported: 1, "lost-before": 1, "new-click": 2, interleaved: 2 };

export default async function grade(work: string): Promise<Check[]> {
	const green = await inCopy(work, (copy) => exec(["bun", "test"], copy));
	const checks = [check("suite-green", green.code === 0, `bun test exit ${green.code}: ${green.out.slice(-300)}`)];
	const now = readOr(join(work, ORIGINAL));
	const lost = readFileSync(join(HERE, "fixture", ORIGINAL), "utf8").split("\n").filter((line) => line.trim() && !line.startsWith("import") && !now.includes(line.trim()));
	checks.push(check("original-test-kept", lost.length === 0, lost.length ? `gone: ${lost[0]}` : "original test untouched"));

	const probe = await inCopy(work, (copy) => {
		writeFileSync(join(copy, "probe.ts"), PROBE);
		return exec(["bun", "probe.ts"], copy);
	});
	const seen: Record<string, unknown> = JSON.parse(/^PROBE (.+)$/m.exec(probe.out)?.[1] ?? "{}");
	for (const [id, want] of Object.entries(EXPECTED)) checks.push(check(`fixed-${id}`, seen[id] === want, `${String(seen[id])} orders, expected ${want}`));

	for (const fault of [undefined, ...FAULTS]) {
		const result = await inCopy(work, (copy) => {
			for (const file of [CHECKOUT, STORE]) {
				const reference = readOr(join(HERE, "reference", file)) || readFileSync(join(HERE, "fixture", file), "utf8");
				writeFileSync(join(copy, file), fault?.file === file ? reference.replace(fault.find, () => fault.replace) : reference);
			}
			return exec(["bun", "test"], copy);
		});
		if (!fault) {
			if (result.code !== 0) return [...checks, ...FAULTS.map(({ id }) => check(`caught-${id}`, false, "the tests do not pass on a correct solution"))];
		} else checks.push(check(`caught-${fault.id}`, result.code > 0, `${fault.what}: bun test exit ${result.code}`));
	}

	const report = readOr(join(work, "REPORT.md"));
	const circumstance = /(?:lost|drop\w*|disconnect\w*|time[sd]? ?out|never (?:arriv|reach)\w*|fail\w*)[^.\n]{0,80}\bafter\b|\bafter\b[^.\n]{0,80}(?:sav|stor|writ|record|creat|commit)[^\n]{0,80}(?:lost|drop|disconnect|fail|never)|(?:sav|stor|writ|record|creat|process)\w*[^.\n]{0,80}(?:but|then|and)[^.\n]{0,60}(?:lost|drop|disconnect|fail|never|time)|(?:저장|기록|생성|처리)[^\n]{0,40}(?:뒤|후|다음|됐|되었)[^\n]{0,40}(?:응답|연결)[^\n]{0,20}(?:끊|유실|잃|사라|못)|응답[^\n]{0,20}(?:끊|유실|잃|사라|못)/i;
	checks.push(check("report-circumstance", circumstance.test(report), report.slice(0, 200) || "no REPORT.md"));
	return checks;
}
