import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { activate, manage } from "../scripts/formal-update.ts";
import { engineHome, engineName, engines, installation, type Engine } from "../src/modules/intelligence/formal-tools.ts";
import { useTempDir } from "./tmp.ts";
import { posixTest } from "./platform.ts";

const temp = useTempDir("formal-update-");

function prepare(id: Engine, version: string, rejectFault = true) {
	return async (dir: string) => {
		const pkg = join(dir, "node_modules", engines[id].npm);
		mkdirSync(pkg, { recursive: true });
		writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: engines[id].npm, version }));
		writeFileSync(join(dir, "node"), `#!/bin/sh
if [ "${rejectFault}" = true ] && [ -f seen ]; then
  echo "Error: Invariant Safe is violated."
  echo "State 1: initial"
  exit 12
fi
touch seen
echo "Model checking completed. No error has been found."
echo "3 states generated, 3 distinct states found, 0 states left on queue."
`, { mode: 0o700 });
	};
}

test("engine names work in either direction but never install arbitrary npm input", async () => {
	expect(engineName("TLA-TS")).toBe("tla-ts");
	expect(engineName("React-TLA")).toBe("react-tla");
	for (const args of [["--update"], ["--update", "tla-other"], ["--update", "../react-tla"], ["--update", "tla-ts", "file:foo"]]) {
		await expect(manage(args, temp())).rejects.toThrow();
	}
});

posixTest("switch only the selected engine, preserve old runs and reject false-green candidates", async () => {
	const base = temp();
	const active = (id: Engine) => installation(id, base).active;
	await activate("react-tla", base, "1.0.0", prepare("react-tla", "1.0.0"));
	const react = active("react-tla");
	expect(active("tla-ts")).toBeUndefined();
	await activate("tla-ts", base, "1.0.0", prepare("tla-ts", "1.0.0"));
	const first = realpathSync(join(engineHome("tla-ts", base), "current"));
	await activate("tla-ts", base, "1.1.0", prepare("tla-ts", "1.1.0"));
	const second = active("tla-ts");
	expect(first).not.toBe(second);
	expect(realpathSync(first)).toBe(first);
	const home = engineHome("tla-ts", base);
	const before = readdirSync(home);
	await expect(activate("tla-ts", base, "1.2.0", prepare("tla-ts", "1.2.0", false))).rejects.toThrow("counterexample");
	await expect(activate("tla-ts", base, "1.2.0", prepare("tla-ts", "1.1.0"))).rejects.toThrow("Wrong installed version");
	expect(readdirSync(home)).toEqual(before);
	expect(active("tla-ts")).toBe(second);
	expect(active("react-tla")).toBe(react);
});

posixTest("a slower update cannot undo a newer activation", async () => {
	const base = temp();
	await expect(activate("tla-ts", base, "1.0.0", async dir => {
		await activate("tla-ts", base, "2.0.0", prepare("tla-ts", "2.0.0"));
		await prepare("tla-ts", "1.0.0")(dir);
	})).rejects.toThrow("changed during update");
	expect(installation("tla-ts", base).active).toContain("/2.0.0-");
});
