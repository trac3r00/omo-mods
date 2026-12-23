import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import tx from "../src/modules/tx/index.ts";
import { ruleRoute } from "../src/modules/tx/route.ts";
import { useTempDir } from "./tmp.ts";

const temp = useTempDir("tx-existing-");
const scan = (text: string) => [...text.matchAll(/\b(?:ulw|ultrawork)\b/gi)].map((m) => ({ keyword: "ultrawork", start: m.index, end: m.index + m[0].length }));
const FILES = { "src/invoice-export.ts": "export const exportInvoices = () => [];\n", "src/login.ts": "export const login = () => 1;\n", "src/ulw/invoice-export.ts": "export const exportAgain = 1;\n" };

async function send(text: string, { flow = "deliver", tier = "standard", en = "" } = {}): Promise<string> {
	const agentDir = temp(), cwd = temp();
	for (const [path, body] of Object.entries(FILES)) {
		mkdirSync(dirname(join(cwd, path)), { recursive: true });
		writeFileSync(join(cwd, path), body);
	}
	expect(spawnSync("git", ["init", "-q"], { cwd }).status).toBe(0);
	const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<{ text: string }>>();
	tx({ on: (name: string, handler: never) => handlers.set(name, handler), getCommands: () => [], getAllTools: () => [], setThinkingLevel: () => {} } as never, undefined,
		async () => JSON.stringify({ intent: "", flow, skills: [], tier, delegation: [], connectors: [], reason: "" }), async () => scan,
		async () => JSON.stringify({ ko: en && "청구서를 CSV로 내보낸다.", en, usual: "", terms: [] }));
	return (await handlers.get("input")!({ source: "interactive", attribution: "user", text }, { agentDir, cwd, ui: { notify: () => {} } })).text;
}

test("work to deliver names the files that may already do it, found through the English restatement", async () => {
	const text = await send("TX 청구서를 CSV로 내보내는 기능 추가해줘", { en: "Add exporting invoices as CSV." });
	expect(text).toContain("Possibly already here");
	expect(text).toContain("- src/invoice-export.ts (exportInvoices)");
	expect(text).not.toContain("src/login.ts");
	expect(text).not.toContain("src/ulw/");
});

test("a report, a quick request and a request nothing matches get no such list", async () => {
	for (const [text, options] of [["TX review how invoices export works", { flow: "report" }], ["TX fix the invoice export typo", { tier: "quick" }], ["TX add a weather widget to the dashboard", {}]] as const)
		expect(await send(text, options)).not.toContain("Possibly already here");
});

test("a request about something broken points at the dogfood steps, a new feature does not", async () => {
	for (const request of ["로그인하면 화면이 멈춰, 고쳐줘", "버튼이 안 눌려. 저장이 안 돼", "fix the crash when saving"]) {
		const page = /Follow `(\S+MODE\.md)`/.exec(await send(`TX ${request}`))?.[1] ?? "";
		expect(readFileSync(page, "utf8")).toStartWith("# Dogfood");
	}
	for (const request of ["TX add a dark theme", "TX 청구서 화면을 새로 만들어줘"]) expect(await send(request)).not.toContain("dogfood/MODE.md");
});

test("without a router, testing a reported bug picks the dogfood mode and other test work does not", () => {
	const catalog = { skills: ["max-test", "max-build", "max-qa"].map((name) => ({ name, description: "" })) };
	const pick = (request: string) => ruleRoute(request, catalog).skills[0];
	for (const request of ["제기된 버그를 시나리오로 테스트해줘", "write a test for the bug users reported"]) expect(pick(request)).toEqual({ name: "max-test", mode: "dogfood" });
	for (const request of ["테스트 추가해줘", "our tests are slow, fix the suite"]) expect(pick(request)).toEqual({ name: "max-test", mode: null });
});
