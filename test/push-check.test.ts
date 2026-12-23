import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { outgoingCommits } from "../scripts/push-check.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

/** The real hook and push check around a stand-in CI that fails when src/a.ts says so. */
function repository() {
	const root = mkdtempSync(join(tmpdir(), "omo-push-test-"));
	roots.push(root);
	const work = join(root, "work");
	const env = Object.fromEntries(Object.entries({ ...process.env, GIT_CONFIG_GLOBAL: join(root, "none"), GIT_CONFIG_NOSYSTEM: "1", PATH: [dirname(process.execPath), process.env.PATH].join(delimiter) }).filter(([key]) => !/^GIT_(?!CONFIG)/.test(key)));
	const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: work, env, encoding: "utf8" });
	const put = (path: string, text: string) => { mkdirSync(dirname(join(work, path)), { recursive: true }); writeFileSync(join(work, path), text); };
	mkdirSync(work);
	git("init", "-q", "-b", "main");
	spawnSync("git", ["init", "-q", "--bare", join(root, "remote.git")], { env });
	git("remote", "add", "origin", join(root, "remote.git"));
	git("config", "core.hooksPath", ".githooks");
	put(".gitignore", "checked\n");
	put("src/a.ts", "good");
	put("scripts/platforms.ts", "");
	put("scripts/ci.ts", 'import { appendFileSync, readFileSync } from "node:fs";\nconst text = readFileSync("src/a.ts", "utf8");\nappendFileSync(process.env.OMO_CHECKED!, text + "\\n");\nprocess.exit(text === "good" ? 0 : 1);\n');
	copyFileSync(join(import.meta.dir, "../scripts/push-check.ts"), join(work, "scripts/push-check.ts"));
	mkdirSync(join(work, ".githooks"));
	copyFileSync(join(import.meta.dir, "../.githooks/pre-push"), join(work, ".githooks/pre-push"));
	const commit = (text: string) => { put("src/a.ts", text); git("add", "-A"); git("commit", "-qm", text); };
	env.OMO_CHECKED = join(root, "checked");
	return { git, put, commit, checked: () => readFileSync(join(root, "checked"), "utf8").trim().split("\n") };
}

test("a push checks what is sent, not what the folder holds", () => {
	const { git, put, commit, checked } = repository();
	commit("good");
	expect(git("push", "-q", "origin", "main").status).toBe(0);
	commit("broken");
	put("src/a.ts", "good");
	expect(git("push", "-q", "origin", "main").status).not.toBe(0);
	git("checkout", "-q", "--", "src/a.ts");
	git("switch", "-q", "-c", "fixed", "HEAD~1");
	expect(git("push", "-q", "origin", "main").status).not.toBe(0);
	put("src/a.ts", "broken and not committed");
	expect(git("push", "-q", "origin", "fixed").status).toBe(0);
	expect(checked()).toEqual(["good", "broken", "broken", "good"]);
	expect(git("worktree", "list", "--porcelain").stdout.match(/^worktree /gm)).toHaveLength(1);
	expect(git("push", "-q", "origin", "--delete", "fixed").status).toBe(0);
}, 60_000);

test("every pushed commit is checked once and deletions are not checked", () => {
	const [a, b] = ["a".repeat(40), "b".repeat(40)];
	expect(outgoingCommits(`refs/heads/x ${a} refs/heads/x ${b}\nrefs/tags/t ${a} refs/tags/t ${b}\n(delete) ${"0".repeat(40)} refs/heads/y ${b}\n`)).toEqual([a]);
	expect(outgoingCommits("")).toEqual([]);
});
