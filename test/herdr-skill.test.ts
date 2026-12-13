import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const SKILL_DIR = join(ROOT, "skills", "herdr");
const DETECT_SCRIPT = join(SKILL_DIR, "scripts", "detect-env.sh");

const tempDirs: string[] = [];

function makeFakeBin(scripts: Record<string, string>): string {
	const dir = mkdtempSync(join(tmpdir(), "herdr-skill-test-"));
	tempDirs.push(dir);
	for (const [name, body] of Object.entries(scripts)) {
		const p = join(dir, name);
		writeFileSync(p, `#!/usr/bin/env bash\n${body}\n`, "utf8");
		chmodSync(p, 0o755);
	}
	return dir;
}

function runDetect(env: Record<string, string | undefined>, fakeBin?: string) {
	const cleanEnv: Record<string, string> = {
		HOME: env.HOME ?? "/tmp",
		PATH: `${fakeBin ? `${fakeBin}:` : ""}/usr/bin:/bin`,
	};
	for (const [k, v] of Object.entries(env)) {
		if (v !== undefined) cleanEnv[k] = v;
	}
	const proc = Bun.spawnSync(["bash", DETECT_SCRIPT], { env: cleanEnv });
	const stdout = proc.stdout.toString("utf8");
	const stderr = proc.stderr.toString("utf8");
	const kv: Record<string, string> = {};
	for (const line of stdout.trim().split("\n")) {
		const idx = line.indexOf("=");
		if (idx > 0) kv[line.slice(0, idx)] = line.slice(idx + 1);
	}
	return { code: proc.exitCode, stdout, stderr, kv };
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("herdr skill environment detector", () => {
	test("detects legacy herdr when HERDR_ENV=1 and HERDR_PANE_ID are set", () => {
		const bin = makeFakeBin({
			herdr: `if [ "$1" = "status" ]; then echo '{"server":{"running":true}}'; exit 0; fi; exit 0`,
		});
		const res = runDetect(
			{
				HERDR_ENV: "1",
				HERDR_PANE_ID: "w2:p4",
				HERDR_WORKSPACE_ID: "w2",
				HERDR_TAB_ID: "w2:t1",
				HERDR_SOCKET_PATH: "/tmp/herdr.sock",
			},
			bin,
		);
		expect(res.code).toBe(0);
		expect(res.kv.HOST).toBe("herdr");
		expect(res.kv.RECOMMENDED_CLI).toBe("herdr");
		expect(res.kv.HERDR_PANE_ID).toBe("w2:p4");
		expect(res.kv.SOCKET).toBe("/tmp/herdr.sock");
	});

	test("detects nested legacy herdr inside an hc terminal with legacy as inner host", () => {
		const bin = makeFakeBin({
			herdr: `echo '{"server":{"running":true}}'`,
			hc: `echo '{"terminals":[{"address":"t9"}]}'`,
		});
		const res = runDetect(
			{
				HERDR_ENV: "1",
				HERDR_PANE_ID: "w1:p2",
				HC_TERMINAL_ID: "t9",
				HC_TERMINAL_SOCKET: "/tmp/hc.sock",
			},
			bin,
		);
		expect(res.code).toBe(0);
		expect(res.kv.HOST).toBe("herdr-nested");
		expect(res.kv.RECOMMENDED_CLI).toBe("herdr (inner), hc (outer)");
		expect(res.kv.HERDR_PANE_ID).toBe("w1:p2");
		expect(res.kv.HC_TERMINAL_ID).toBe("t9");
	});

	test("detects herdr-app when HC_TERMINAL_ID is owned by a pane in herdr-app ls", () => {
		const bin = makeFakeBin({
			hc: `if [ "$1" = "ls" ]; then echo '{"terminals":[{"address":"t4ww"}]}'; exit 0; fi`,
			"herdr-app": `
if [ "$1" = "status" ]; then echo '{"space":"sp1"}'; exit 0; fi
if [ "$1" = "ls" ]; then
  cat <<'JSON'
{"spaces":[{"id":"sp1","name":"demo","tabs":[{"id":"tb1","terminals":[{"terminal":"t4ww","pane":"p99"}]}]}]}
JSON
  exit 0
fi`,
		});
		const res = runDetect(
			{
				HC_TERMINAL_ID: "t4ww",
				HC_TERMINAL_SOCKET: "/tmp/default/default.sock",
				HC_SCOPE: "scope-1",
				TERM_PROGRAM: "ghostty",
			},
			bin,
		);
		expect(res.code).toBe(0);
		expect(res.kv.HOST).toBe("herdr-app");
		expect(res.kv.RECOMMENDED_CLI).toBe("hc (terminals/agents), herdr-app (window/layout)");
		expect(res.kv.HC_TERMINAL_ID).toBe("t4ww");
		expect(res.kv.HERDR_APP_PANE).toBe("p99");
		expect(res.kv.HERDR_APP_TAB).toBe("tb1");
		expect(res.kv.HERDR_APP_SPACE).toBe("sp1");
	});

	test("detects doriterm (not herdr-app) when HC_TERMINAL_ID is absent from herdr-app ls and doriface-host is active", () => {
		const bin = makeFakeBin({
			hc: `echo '{"terminals":[{"address":"t77"}]}'`,
			"herdr-app": `
if [ "$1" = "status" ]; then echo '{"space":"sp1"}'; exit 0; fi
if [ "$1" = "ls" ]; then echo '{"spaces":[{"id":"sp1","tabs":[{"id":"tb1","terminals":[{"terminal":"tOther","pane":"p1"}]}]}]}'; exit 0; fi`,
			pgrep: `if [ "$*" = "-x doriface-host" ] || [ "$*" = "-x Doriterm" ]; then echo 12345; exit 0; fi; exit 1`,
		});
		const res = runDetect(
			{
				HC_TERMINAL_ID: "t77",
				HC_TERMINAL_SOCKET: "/tmp/default.sock",
				TERM_PROGRAM: "ghostty",
			},
			bin,
		);
		expect(res.code).toBe(0);
		expect(res.kv.HOST).toBe("doriterm");
		expect(res.kv.RECOMMENDED_CLI).toBe("hc");
		expect(res.kv.DORITERM_ACTIVE).toBe("true");
		expect(res.kv.HERDR_APP_PANE).toBe("");
	});

	test("does not misclassify a custom HC_SESSION terminal as herdr-app even if terminal ID collides", () => {
		const bin = makeFakeBin({
			hc: `echo '{"terminals":[{"address":"t1"}]}'`,
			"herdr-app": `
if [ "$1" = "status" ]; then echo '{"space":"sp1"}'; exit 0; fi
if [ "$1" = "ls" ]; then echo '{"spaces":[{"id":"sp1","tabs":[{"id":"tb1","terminals":[{"terminal":"t1","pane":"p1"}]}]}]}'; exit 0; fi`,
			pgrep: `exit 1`,
		});
		const res = runDetect(
			{
				HC_TERMINAL_ID: "t1",
				HC_SESSION: "scratch-ci",
				HC_TERMINAL_SOCKET: "/tmp/scratch-ci/scratch-ci.sock",
			},
			bin,
		);
		expect(res.code).toBe(0);
		expect(res.kv.HOST).toBe("hc");
		expect(res.kv.HERDR_APP_PANE).toBe("");
		expect(res.kv.RECOMMENDED_CLI).toBe("hc");
	});

	test("detects standalone hc when HC_TERMINAL_ID is set and neither herdr-app pane nor doriterm matches", () => {
		const bin = makeFakeBin({
			hc: `echo '{"terminals":[{"address":"t12"}]}'`,
			"herdr-app": `exit 1`,
			pgrep: `exit 1`,
		});
		const res = runDetect(
			{
				HC_TERMINAL_ID: "t12",
				HC_TERMINAL_SOCKET: "/tmp/default.sock",
			},
			bin,
		);
		expect(res.code).toBe(0);
		expect(res.kv.HOST).toBe("hc");
		expect(res.kv.RECOMMENDED_CLI).toBe("hc");
		expect(res.kv.HC_TERMINAL_ID).toBe("t12");
	});

	test("detects outside host and still reports reachable daemons", () => {
		const bin = makeFakeBin({
			herdr: `if [ "$1" = "status" ]; then echo '{"server":{"running":true}}'; exit 0; fi`,
			hc: `if [ "$1" = "ls" ]; then echo '{"terminals":[]}'; exit 0; fi`,
			"herdr-app": `if [ "$1" = "status" ]; then echo '{"space":"sp1"}'; exit 0; fi`,
			pgrep: `exit 1`,
		});
		const res = runDetect({}, bin);
		expect(res.code).toBe(0);
		expect(res.kv.HOST).toBe("outside");
		expect(res.kv.HERDR_LIVE).toBe("true");
		expect(res.kv.HC_LIVE).toBe("true");
		expect(res.kv.HERDR_APP_LIVE).toBe("true");
		expect(res.kv.RECOMMENDED_CLI).toBe("explicit-id: hc, herdr-app, herdr");
	});

	test("handles missing binaries cleanly without crashing", () => {
		const emptyDir = mkdtempSync(join(tmpdir(), "herdr-skill-empty-"));
		tempDirs.push(emptyDir);
		const res = runDetect({ HOME: emptyDir }, emptyDir);
		expect(res.code).toBe(0);
		expect(res.kv.HOST).toBe("outside");
		expect(res.kv.HERDR_LIVE).toBe("false");
		expect(res.kv.HC_LIVE).toBe("false");
		expect(res.kv.HERDR_APP_LIVE).toBe("false");
	});
});

describe("herdr skill documentation coverage", () => {
	test("SKILL.md and references/herdr-core.md cover herdr, hc, herdr-app, and Doriterm", () => {
		const skillMd = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
		const coreRef = join(SKILL_DIR, "references", "herdr-core.md");
		expect(existsSync(DETECT_SCRIPT)).toBe(true);
		expect(existsSync(coreRef)).toBe(true);
		const refMd = readFileSync(coreRef, "utf8");

		expect(skillMd).toMatch(/^version:\s*1\.3\.0/m);
		expect(skillMd).toContain("references/session-finder.md");
		expect(existsSync(join(SKILL_DIR, "scripts", "session_finder.py"))).toBe(true);
		expect(skillMd).toContain("scripts/detect-env.sh");
		expect(skillMd).toContain("references/herdr-core.md");
		expect(skillMd).toContain("HC_TERMINAL_ID");
		expect(skillMd).toContain("HC_TERMINAL_SOCKET");
		expect(skillMd).toContain("herdr-app");
		expect(skillMd).toContain("Doriterm");
		expect(skillMd).toContain("doriface-host");
		expect(skillMd).toContain("tool.monitor");

		expect(refMd).toContain("HC_TERMINAL_ID");
		expect(refMd).toContain("HC_SCOPE");
		expect(refMd).toContain("TERM_PROGRAM=ghostty");
		expect(refMd).toContain("herdr.space=");
		expect(refMd).toContain("Doriterm");
		expect(refMd).toContain("doriface-host");
		expect(refMd).toContain("0.1.17");
		expect(refMd).toContain("hc wait");
	});
});
