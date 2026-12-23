import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INSTALL_SCRIPT } from "../src/modules/update-cli.ts";
import { posixPath, testShell } from "./platform.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const INSTALLER = 'echo "installer ran with: $*"';

/** Runs the update script with stand-in gh and curl first on PATH; each logs its arguments and answers per scenario. */
async function run(scenario: { gh?: "authed" | "signed-out" | "fails"; curl?: "ok" | "404"; token?: string }) {
	const root = mkdtempSync(join(tmpdir(), "omo-update-"));
	roots.push(root);
	const log = join(root, "calls.log");
	const bin = (name: string, body: string) => {
		writeFileSync(join(root, name), `#!/bin/sh\necho "${name} $*" >> ${JSON.stringify(log)}\n${body}\n`);
		chmodSync(join(root, name), 0o755);
	};
	if (scenario.gh) {
		bin("gh", scenario.gh === "signed-out"
			? 'exit 1'
			: `[ "$1" = auth ] && exit 0\n${scenario.gh === "fails" ? "exit 1" : `cat <<'EOF'\n${INSTALLER}\nEOF`}`);
	}
	bin("curl", scenario.curl === "ok" ? `cat <<'EOF'\n${INSTALLER}\nEOF` : 'echo "curl: (56) The requested URL returned error: 404" >&2; exit 56');
	const env: Record<string, string> = { PATH: posixPath(root), HOME: root };
	if (scenario.token) env.GITHUB_TOKEN = scenario.token;
	const proc = Bun.spawn([testShell, "-c", INSTALL_SCRIPT, "omo-mods update", "--ref", "main"], { env, stdout: "pipe", stderr: "pipe" });
	const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	let calls: string[] = [];
	try { calls = readFileSync(log, "utf8").trim().split("\n"); } catch { calls = []; }
	return { code, stdout, stderr, calls };
}

test("a signed-in gh fetches the private installer and the installer gets the update arguments", async () => {
	const r = await run({ gh: "authed", curl: "404" });
	expect(r.code).toBe(0);
	expect(r.stdout).toBe("installer ran with: --ref main\n");
	expect(r.calls).toEqual(["gh auth status", "gh api -H Accept: application/vnd.github.raw repos/trac3r00/omo-mods/contents/install.sh?ref=main"]);
});

test("without gh, GITHUB_TOKEN authorizes the download", async () => {
	const r = await run({ curl: "ok", token: "t0ken" });
	expect(r.code).toBe(0);
	expect(r.stdout).toBe("installer ran with: --ref main\n");
	expect(r.calls).toHaveLength(1);
	expect(r.calls[0]).toContain("-H Authorization: Bearer t0ken");
});

test("a failing gh falls through to curl instead of stopping", async () => {
	const r = await run({ gh: "fails", curl: "ok" });
	expect(r.code).toBe(0);
	expect(r.stdout).toBe("installer ran with: --ref main\n");
	expect(r.calls.map((c) => c.split(" ")[0])).toEqual(["gh", "gh", "curl"]);
});

test("when nothing can download it, the update stops with the reason and never runs a partial installer", async () => {
	const r = await run({ gh: "signed-out", curl: "404" });
	expect(r.code).toBe(1);
	expect(r.stdout).toBe("");
	expect(r.stderr).toContain("the repository is private, so run 'gh auth login'");
});
