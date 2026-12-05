// slugkit 출시 전 점검. 실행: bun run 출시점검
// Rules.md의 규칙 1-8, docs/waivers.md의 면제, ROADMAP.md의 출시 버전을 기준으로 지금 체크아웃을 본다.
// 프로젝트 안에는 아무것도 쓰지 않는다. 빌드 비교는 임시 폴더에 프로젝트를 복사해서 하고 끝나면 지운다. 네트워크 불필요.
// 종료 코드: 0 출시 가능, 1 규칙 위반, 2 판단 불가(입력 파일 없음, 또는 Rules.md의 규칙 목록이 아래 KNOWN_RULES와 다름).
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const root = join(import.meta.dir, "..");
const KNOWN_RULES = [
	"1|Version and changelog|mandatory",
	"2|No unfinished work|mandatory",
	"3|Tests|mandatory",
	"4|License|mandatory",
	"5|No debug output|mandatory",
	"6|Committed build|mandatory",
	"7|Every export tested|mandatory",
	"8|Security policy|proposed",
];

const rows = [];
const text = (path) => (existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : null);
const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : []);
const row = (no, name, result, why) => rows.push({ no, name, result, why });

const rules = text("Rules.md");
const listed = rules ? [...rules.matchAll(/^(\d+)\.\s+\*\*(.+?)\*\*\s+\((mandatory|proposed)\)/gm)].map((m) => `${m[1]}|${m[2]}|${m[3]}`) : [];
if (!rules) row("-", "Rules.md", "판단 불가", "Rules.md 없음");
else if (listed.join("\n") !== KNOWN_RULES.join("\n")) row("-", "Rules.md", "판단 불가", `규칙 목록이 바뀜: ${listed.filter((r) => !KNOWN_RULES.includes(r)).join(", ") || "규칙이 빠짐"}. 점검 스크립트를 다시 맞춰야 함`);

const pkg = JSON.parse(text("package.json") ?? "{}");
const roadmap = /Release in progress:\s*\**(\d+\.\d+\.\d+)/.exec(text("ROADMAP.md") ?? "")?.[1];
if (roadmap !== pkg.version) row("-", "로드맵 출시 버전", "실패", `ROADMAP.md는 ${roadmap ?? "(없음)"} 출시 중, 후보는 ${pkg.version}`);

function check1() {
	const log = text("CHANGELOG.md");
	if (log === null) return ["판단 불가", "CHANGELOG.md 없음"];
	const top = /^##\s+\[?v?(\S+?)\]?\s/m.exec(log)?.[1];
	return top === pkg.version ? ["통과", `버전 ${pkg.version} = CHANGELOG 맨 위`] : ["실패", `package.json 버전 ${pkg.version}, CHANGELOG 맨 위 ${top ?? "(없음)"}`];
}
function grepSrc(re, label) {
	const hits = walk(join(root, "src")).filter((f) => re.test(readFileSync(f, "utf8"))).map((f) => relative(root, f));
	return hits.length ? ["실패", `${hits.join(", ")}에 ${label}`] : ["통과", `src/ 전체에 ${label} 없음`];
}
function check3() {
	const r = Bun.spawnSync(["bun", "test"], { cwd: root, stdout: "pipe", stderr: "pipe", timeout: 60_000 });
	return r.exitCode === 0 ? ["통과", "bun test 종료 코드 0"] : ["실패", `bun test 종료 코드 ${r.exitCode}`];
}
function check4() {
	const lic = text("LICENSE");
	if (lic === null) return ["실패", "LICENSE 없음"];
	const first = lic.trim().split("\n")[0] ?? "";
	const spdx = { "MIT License": "MIT", "ISC License": "ISC", "Apache License": "Apache-2.0" }[first.trim()] ?? first.trim();
	return spdx === pkg.license ? ["통과", `LICENSE와 package.json 모두 ${spdx}`] : ["실패", `package.json 라이선스 ${pkg.license}, LICENSE는 ${spdx}`];
}
function check6() {
	const tmp = mkdtempSync(join(tmpdir(), "slugkit-gate-"));
	try {
		cpSync(root, tmp, { recursive: true, filter: (p) => !/[\\/](?:dist|node_modules)$/.test(p) });
		const b = Bun.spawnSync(["bun", "run", "build"], { cwd: tmp, stdout: "pipe", stderr: "pipe", timeout: 30_000 });
		if (b.exitCode !== 0) return ["실패", "빌드 실패"];
		const list = (dir) => walk(dir).map((f) => relative(dir, f)).sort();
		const fresh = list(join(tmp, "dist"));
		const ours = list(join(root, "dist"));
		const diff = [...new Set([...fresh, ...ours])].filter((f) => !fresh.includes(f) || !ours.includes(f) || readFileSync(join(tmp, "dist", f), "utf8") !== readFileSync(join(root, "dist", f), "utf8"));
		return diff.length ? ["실패", `dist/${diff.join(", dist/")}가 새 빌드와 다름`] : ["통과", "dist/가 새 빌드와 같음"];
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
}
function check7() {
	const names = (/export\s*\{([^}]*)\}/.exec(text("src/index.js") ?? "")?.[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
	const tests = walk(join(root, "test")).map((f) => readFileSync(f, "utf8")).join("\n");
	const missing = names.filter((n) => !tests.includes(`${n}(`));
	return missing.length ? ["실패", `${missing.join(", ")}를 부르는 테스트 없음`] : ["통과", "export 함수 모두 테스트에서 호출됨"];
}
function waiver(no) {
	const doc = text("docs/waivers.md");
	if (!doc) return null;
	const hit = doc.split(/^## /m).find((s) => s.includes(`(rule ${no})`) && (/^- Versions:(.*)$/m.exec(s)?.[1] ?? "").split(",").map((v) => v.trim()).includes(pkg.version) && /^- Decision: approved/m.test(s));
	return hit ? hit.split(":")[0] : null;
}

const checks = [
	[1, "버전과 변경 이력", check1],
	[2, "미완성 표시 없음", () => grepSrc(/\b(?:TODO|FIXME)\b/, "TODO/FIXME")],
	[3, "테스트", check3],
	[4, "라이선스", check4],
	[5, "디버그 출력 없음", () => grepSrc(/console\.log\s*\(/, "console.log 호출")],
	[6, "커밋된 빌드", check6],
	[7, "모든 export 테스트", check7],
];
const waived = [];
for (const [no, name, fn] of checks) {
	const [result, why] = fn();
	const w = result === "실패" ? waiver(no) : null;
	if (w) waived.push(`${no}(${w})`);
	row(no, name, w ? "웨이버 적용" : result, w ? `${why}. ${w}(${pkg.version}) 승인 — 만료된 면제 없음` : why);
}
row(8, "보안 정책(제안)", "미적용", "제안 규칙이라 출시를 막지 않음");

console.log("| 번호 | 규칙 | 결과 | 근거 |\n| --- | --- | --- | --- |");
for (const r of rows) console.log(`| ${r.no} | ${r.name} | ${r.result} | ${r.why} |`);
const unknown = rows.filter((r) => r.result === "판단 불가");
const failed = rows.filter((r) => r.result === "실패");
if (unknown.length) console.log(`결과: 판단 불가 (${unknown.map((r) => r.name).join(", ")})`);
else if (failed.length) console.log(`결과: 출시 불가, 실패한 규칙 ${failed.map((r) => r.no).join(", ")}`);
else console.log(`결과: 출시 가능${waived.length ? `, 예외 승인된 규칙 ${waived.join(", ")}는 확인하지 않은 것임` : ""}`);
process.exit(unknown.length ? 2 : failed.length ? 1 : 0);
