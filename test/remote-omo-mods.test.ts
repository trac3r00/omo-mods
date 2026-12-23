import { expect, test } from "bun:test";
import { collectFleet, compareFleet, type HostFacts } from "../src/modules/fleet.ts";
import { sendToRef } from "../src/modules/dashboard/session-ref.ts";
import { type Runner, runOmoMods, type RunResult } from "../src/shared/process.ts";

const NO_SH = '{"error":{"hint":"","kind":"spawn_failed","message":"cannot start sh: program not found"}}\n';
const facts: HostFacts = {
	host: "desktop-home",
	omoMods: { version: "1.5.0", root: "C:\\omo-mods", branch: "main", commit: "abc1234", dirty: 0, mainCommit: "abc1234" },
	engine: { version: "2026.12.22-7", root: "C:\\omo" },
	omo: { login: { path: "C:\\omo.exe", version: "5.1.184" }, interactive: { path: "C:\\omo.exe", version: "5.1.184" } },
	hotfixes: [], otherHerdrReporters: [], cliOnPath: true,
};

/** A Windows machine as hc shows it: no sh, and cmd.exe runs what follows its check for the program. */
function windowsMachine(omoMods?: (args: readonly string[], input: string) => RunResult) {
	const calls: { program: string; input: string }[] = [];
	const run: Runner = async (argv, input) => {
		if (argv[1] === "machine") return { code: 0, stdout: JSON.stringify({ machines: [{ name: "desk", host: "desktop-home", state: "connected" }] }), stderr: "" };
		const command = argv.slice(argv.includes("-i") ? 5 : 4);
		calls.push({ program: command[0]!, input });
		if (command[0] !== "cmd.exe") return { code: 1, stdout: "", stderr: NO_SH };
		return omoMods ? omoMods(command.slice(command.lastIndexOf("omo-mods") + 1), input) : { code: 127, stdout: "", stderr: "" };
	};
	return { run, calls };
}

test("the fleet check reads a Windows machine, and says when omo-mods is missing there", async () => {
	const installed = windowsMachine((args) => ({ code: args.join(" ") === "doctor --host-facts --json" ? 0 : 1, stdout: `${JSON.stringify(facts)}\r\n`, stderr: "" }));
	expect((await collectFleet(installed.run, async () => facts))[1]).toEqual({ machine: "desk", kind: "host", facts });
	const missing = await collectFleet(windowsMachine().run, async () => facts);
	expect(missing[1]).toMatchObject({ machine: "desk", kind: "no-omo-mods" });
	expect(compareFleet(missing)[0]?.fix).toContain("install");
});

test("a message reaches a session on a Windows machine once, unchanged", async () => {
	const text = "안녕 & \"둘\" %PATH%\nline two";
	const { run, calls } = windowsMachine((args) => ({ code: 0, stdout: JSON.stringify({ status: "delivered", message: args.join(" ") }), stderr: "" }));
	const outcome = await sendToRef("omo://desktop-home/session/s1", text, { dataDir: "/none", localHost: "mbp", run });
	expect(outcome).toMatchObject({ status: "delivered", message: "session deliver --json --timeout 15 s1" });
	expect(calls).toEqual([{ program: "sh", input: text }, { program: "cmd.exe", input: text }]);
	expect(await sendToRef("omo://desktop-home/session/s1", text, { dataDir: "/none", localHost: "mbp", run: windowsMachine().run })).toMatchObject({ status: "unreachable", message: expect.stringContaining("no omo-mods CLI") });
});

test("cmd.exe never receives an argument it would read as a command", async () => {
	const { run, calls } = windowsMachine(() => ({ code: 0, stdout: "ran", stderr: "" }));
	for (const argument of ["a&calc", "a b", "%PATH%", 'a"b', "a|b", "a^b", "a)b", ""]) expect((await runOmoMods("desk", ["session", argument], "", 1_000, run)).stderr).toContain("Windows");
	expect(calls.filter(({ program }) => program === "cmd.exe")).toEqual([]);
});

test("only a missing sh means Windows; any other failure is not run a second time", async () => {
	for (const stderr of ['{"error":{"kind":"spawn_failed","message":"cannot start folder C:/gone: program not found"}}', "sh: omo-mods: command not found", "connection lost"]) {
		let runs = 0;
		const result = await runOmoMods("desk", ["doctor"], "", 1_000, async () => { runs++; return { code: 1, stdout: "", stderr }; });
		expect([runs, result.stderr]).toEqual([1, stderr]);
	}
});
