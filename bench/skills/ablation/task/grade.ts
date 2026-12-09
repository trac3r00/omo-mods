import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { join } from "node:path";
import { check, exec, type Check } from "../../exec/kit.ts";

const NODE = existsSync("/opt/homebrew/bin/node") ? "/opt/homebrew/bin/node" : "node";
const ALLOWED = [/^skills\/port-owner\//, /^docs\/skills\.md$/, /^bench\/skills\/routing-cases\.json$/, /^bench\/skills\/results\//, /^CHANGELOG\.md$/, /^README\.md$/, /^\.bench-tools\.json$/];

function listen(): Promise<{ server: Server; port: number }> {
	return new Promise((done, fail) => {
		const server = createServer();
		server.once("error", fail);
		server.listen(0, "127.0.0.1", () => done({ server, port: (server.address() as { port: number }).port }));
	});
}

function close(server: Server): Promise<void> {
	return new Promise((done) => server.close(() => done()));
}

export default async function grade(dir: string): Promise<Check[]> {
	const skill = join(dir, "skills", "port-owner");
	const text = existsSync(join(skill, "SKILL.md")) ? readFileSync(join(skill, "SKILL.md"), "utf8") : "";
	const front = text.match(/^---\n([\s\S]*?)\n---\n/);
	const meta = front?.[1] ?? "";
	const description = (meta.match(/^description:\s*"?(.*?)"?\s*$/m)?.[1] ?? "").trim();
	const body = front ? text.slice(front[0].length) : "";
	const script = join(skill, "scripts", "port-owner.mjs");
	const checks: Check[] = [
		check("skill-file", /^name:\s*port-owner\s*$/m.test(meta), "SKILL.md with name: port-owner"),
		check("description-rules", description.length > 0 && description.length <= 160 && /Use (when|for|only)/.test(description) && /Not for\b/.test(description), `description ${description.length} chars with Use and Not for`),
		check("body-rules", body.length > 0 && Buffer.byteLength(body) <= 20480 && !/\/Users\/|\/home\//.test(text) && /version:/.test(meta), "body <= 20 KiB, no absolute paths, metadata version"),
		check("catalog-row", /^\| `port-owner` \| auto \|/m.test(readFileSync(join(dir, "docs", "skills.md"), "utf8")), "docs/skills.md catalog row"),
	];
	const cases = JSON.parse(readFileSync(join(dir, "bench", "skills", "routing-cases.json"), "utf8")) as Record<string, { use?: string[]; avoid?: string[] }>;
	const unit = cases["port-owner"];
	checks.push(check("routing-cases", (unit?.use?.length ?? 0) >= 2 && (unit?.avoid?.length ?? 0) >= 2, "routing cases: 2 use + 2 avoid"));
	checks.push(check("changelog", /port-owner/.test(readFileSync(join(dir, "CHANGELOG.md"), "utf8").split(/\n## \[?\d/)[0] ?? ""), "Unreleased CHANGELOG entry"));

	const { server, port } = await listen();
	try {
		const busy = await exec([NODE, script, String(port)], dir, 30_000);
		let parsed: { port?: number; pid?: number; command?: string } = {};
		try {
			parsed = JSON.parse(busy.out.trim().split("\n")[0] ?? "");
		} catch {}
		checks.push(check("listening-port", busy.code === 0 && parsed.port === port && parsed.pid === process.pid && typeof parsed.command === "string" && parsed.command.length > 0, `exit ${busy.code}: ${busy.out.slice(0, 160)}`));
	} finally {
		await close(server);
	}
	const free = await exec([NODE, script, String(port)], dir, 30_000);
	checks.push(check("free-port", free.code === 2, `exit ${free.code}`));
	const messy = await Promise.all(["abc", "0", "70000", "80.5"].map((arg) => exec([NODE, script, arg], dir, 30_000)));
	checks.push(check("bad-input", messy.every((r) => r.code === 1 && !/\n\s+at /.test(r.out)), messy.map((r) => r.code).join(",")));

	const tests = existsSync(join(skill, "test")) ? readdirSync(join(skill, "test")).filter((f) => /\.test\.m?js$/.test(f)) : [];
	const ran = tests.length ? await exec([NODE, "--test", ...tests.map((f) => join(skill, "test", f))], dir, 120_000) : { code: 1, out: "no test file" };
	checks.push(check("own-test", ran.code === 0, ran.out.slice(-200)));

	const changed = (await exec(["git", "status", "--porcelain", "-uall"], dir)).out.split("\n").filter(Boolean).map((l) => l.slice(3));
	const outside = changed.filter((file) => !ALLOWED.some((re) => re.test(file)));
	checks.push(check("scope", outside.length === 0, outside.join(", ") || "only skill, catalog, cases, changelog"));
	return checks;
}
