// Proves task2/grade.ts separates right from wrong before any model run (no model calls):
//   bun bench/skills/ablation/task2/calibrate.ts [--keep DIR]
// Each overlay is a patch applied to a fresh condition-C copy (`run.ts prepare C --study study2`). The untouched
// copy must fail most probes, the reference and every variant must pass all, and every sample must fail exactly
// the checks its expect.json names. A patch that no longer applies means the checkout moved: regenerate it.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { exec } from "../../exec/kit.ts";
import grade from "./grade.ts";

const HERE = import.meta.dir;
const RUN = resolve(HERE, "..", "run.ts");
const keepIndex = process.argv.indexOf("--keep");
const keep = keepIndex >= 0 ? process.argv[keepIndex + 1] : undefined;
const scratch = keep ? resolve(keep) : mkdtempSync(join(tmpdir(), "omo-task2-calibrate-"));

type Overlay = { name: string; patch?: string; expect: "fail-most" | "pass-all" | string[] };
const overlays: Overlay[] = [{ name: "untouched", expect: "fail-most" }, { name: "reference", patch: join(HERE, "reference", "change.patch"), expect: "pass-all" }];
for (const kind of ["samples", "variants"] as const) {
	const root = join(HERE, kind);
	for (const name of existsSync(root) ? readdirSync(root).sort() : []) {
		const expected = kind === "variants" ? "pass-all" : (JSON.parse(readFileSync(join(root, name, "expect.json"), "utf8")) as { fails: string[] }).fails;
		overlays.push({ name: `${kind}/${name}`, patch: join(root, name, "change.patch"), expect: expected });
	}
}

let wrong = 0;
try {
	for (const overlay of overlays) {
		const dir = join(scratch, overlay.name.replace("/", "-"));
		const prepared = await exec([process.execPath, RUN, "prepare", "C", dir, "--study", "study2"], HERE, 120_000);
		if (prepared.code !== 0) throw new Error(`prepare ${overlay.name}: ${prepared.out}`);
		if (overlay.patch) {
			const applied = await exec(["git", "apply", overlay.patch], dir);
			if (applied.code !== 0) throw new Error(`${overlay.name}: patch does not apply to this checkout, regenerate it: ${applied.out}`);
		}
		const checks = await grade(dir);
		const failed = checks.filter((c) => !c.pass).map((c) => c.id);
		const passed = checks.length - failed.length;
		const ok = overlay.expect === "fail-most" ? passed * 2 < checks.length
			: overlay.expect === "pass-all" ? failed.length === 0
			: failed.length > 0 && failed.join() === [...overlay.expect].sort((a, b) => checks.findIndex((c) => c.id === a) - checks.findIndex((c) => c.id === b)).join();
		if (!ok) wrong++;
		process.stdout.write(`${ok ? "OK  " : "BAD "} ${overlay.name.padEnd(34)} ${passed}/${checks.length}  expected ${Array.isArray(overlay.expect) ? `fails ${overlay.expect.join(",")}` : overlay.expect}${failed.length ? `  failed: ${failed.join(", ")}` : ""}\n`);
		if (!ok) for (const c of checks.filter((check) => !check.pass)) process.stdout.write(`       ${c.id}: ${c.detail.slice(0, 200)}\n`);
	}
} finally {
	if (!keep) rmSync(scratch, { recursive: true, force: true });
}
process.stdout.write(wrong ? `CALIBRATION FAILED: ${wrong} overlay(s) graded unlike expected\n` : `CALIBRATED: ${overlays.length} overlays graded as expected\n`);
process.exit(wrong ? 1 : 0);
