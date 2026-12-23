import { expect, onTestFinished, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isSessionPaneView } from "../src/modules/dashboard/teardown.ts";
import { fileLinkURL } from "../src/modules/herdr/file-links.ts";
import { runHook } from "../src/modules/notify/deliver.ts";
import { liveConsumers, startsOmo } from "../src/modules/repair/engine.ts";
import { classifyInstall, isBackgroundService } from "../src/modules/repair/upgrade.ts";
import { shellLine } from "../src/shared/herdr.ts";
import { browserCommand } from "../src/shared/open.ts";
import { installedStandaloneOmo } from "../src/shared/paths.ts";
import { parseProcessTable } from "../src/shared/process-table.ts";
import { npmCommand, posixCommandLine, posixShell, typedPath } from "../src/shared/shell.ts";

function box(): string {
	const root = mkdtempSync(join(tmpdir(), "omo platforms "));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	return root;
}

function program(...parts: string[]): string {
	const path = join(...parts);
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, "");
	chmodSync(path, 0o755);
	return path;
}

test("Windows runs POSIX scripts in the Git Bash beside git, never in the WSL bash on PATH", () => {
	const root = box();
	program(root, "System32", "bash.exe");
	program(root, "Git", "cmd", "git.exe");
	const bash = program(root, "Git", "bin", "bash.exe");
	const wsl = { PATH: join(root, "System32") };
	expect(posixShell("bash", { PATH: join(root, "Git", "cmd") }, "win32")).toBe(bash);
	expect(posixShell("sh", { ...wsl, ProgramFiles: root }, "win32")).toBe(bash);
	expect(() => posixShell("bash", wsl, "win32")).toThrow("winget install --id Git.Git -e");
	expect([posixShell("sh", wsl, "linux"), posixShell("bash", wsl, "darwin")]).toEqual(["sh", "bash"]);
});

test("a pane line keeps the runtime switch and every argument in the shell its platform starts", () => {
	const argv = ["env", "BUN_BE_BUN=1", "C:\\Users\\O'Neil Kim\\omo.exe", "cli.ts", "--owner", "t1"];
	expect(shellLine(argv, "win32")).toBe("$env:BUN_BE_BUN='1'; & 'C:\\Users\\O''Neil Kim\\omo.exe' 'cli.ts' '--owner' 't1'");
	expect(shellLine(argv.slice(2), "win32")).toStartWith("& 'C:\\Users");
	expect(shellLine(["it\u2019s"], "win32")).toBe("& 'it\u2019\u2019s'");
	expect(shellLine(["env", "BUN_BE_BUN=1", "/o'neil/omo", "a b"], "linux")).toBe("env BUN_BE_BUN=1 '/o'\\''neil/omo' 'a b'");
	expect(isSessionPaneView(["omo.exe", "C:\\mods\\bin\\omo-mods.ts", "dashboard", "agent", "--owner", "t1"], "t1")).toBe(true);
});

test("a POSIX command typed into a Windows terminal reaches Git Bash unchanged", () => {
	const root = box();
	const bash = program(root, "Git", "bin", "bash.exe");
	const command = `ssh -t host "echo '한글 $HOME'" && exit "$?"`;
	const line = posixCommandLine(command, { ProgramFiles: root }, "win32");
	expect(line).toStartWith(`& '${bash}' -c '. <(echo `);
	expect(Buffer.from(/echo (\S+) \|/.exec(line)?.[1] ?? "", "base64").toString()).toBe(command);
	expect(line).not.toContain('"');
	expect(posixCommandLine(command, {}, "linux")).toBe(command);
});

test("the browser opens through each platform's own command, and through Windows when WSL has no opener", () => {
	const root = box();
	const url = "http://127.0.0.1:4100/?token=a&tab=usage";
	const windows: [string, ...string[]] = ["rundll32.exe", "url.dll,FileProtocolHandler", url];
	expect(browserCommand(url, "win32", {})).toEqual(windows);
	expect(browserCommand(url, "darwin", {})).toEqual(["open", url]);
	expect(browserCommand(url, "linux", { PATH: root })).toEqual(["xdg-open", url]);
	expect(browserCommand(url, "linux", { PATH: root, WSL_DISTRO_NAME: "Ubuntu" })).toEqual(windows);
	program(root, "xdg-open");
	expect(browserCommand(url, "linux", { PATH: root, WSL_DISTRO_NAME: "Ubuntu" })).toEqual(["xdg-open", url]);
});

test("the Windows process table finds running OmO engines and ignores everything else", () => {
	const rows = parseProcessTable([
		"4 0 System|",
		'10 1 omo.exe|"C:\\Users\\me\\.local\\bin\\omo.exe" --resume',
		'11 1 node.exe|"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\omo-ai\\bin\\omo.js"',
		'12 1 node.exe|"C:\\Program Files\\nodejs\\node.exe" C:\\engine\\dist\\cli.js',
		'13 1 node.exe|"C:\\Program Files\\nodejs\\node.exe" C:\\other\\server.js',
		'14 1 omo.exe.config-viewer.exe|"C:\\apps\\omo.exe.config-viewer.exe"',
		'15 1 notepad.exe|"C:\\Windows\\notepad.exe" "C:\\work\\app-server\\omo.json"',
		"16 1 notepad.exe|notepad C:\\work\\app-server\\omo.js",
		"17 1 node.exe|node C:\\work\\app-server\\omo.js",
		"18 1 node.exe|node.exe C:\\work\\tools.js omo app-server",
		"20 1 node.exe|node.exe C:\\work\\tools.js tools\\omo app-server",
		"21 1 node.exe|node.exe C:\\work\\tools tools\\omo app-server",
		'19 1 bun.exe|"C:\\Users\\A B\\.bun\\bin\\bun.exe" "C:\\Users\\A B\\node_modules\\omo-ai\\bin\\omo.js" --resume',
	].join("\r\n"), "win32");
	expect(rows[0]).toEqual({ pid: 4, ppid: 0, program: "System", command: "" });
	expect(liveConsumers("C:\\engine", rows).map((row) => Number.parseInt(row, 10))).toEqual([10, 11, 12, 19]);
	expect(parseProcessTable("  7     1 /bin/sh -c 'a \"b\"'", "linux")).toEqual([{ pid: 7, ppid: 1, command: "/bin/sh -c 'a \"b\"'" }]);
});

test("OmO is recognised as a program or a runtime's script, never as an argument", () => {
	for (const line of ["omo --resume", "/Users/me/.local/bin/omo", "/Users/a b/bin/omo -p x", "node /usr/local/bin/omo", "node /Users/a b/.bun/bin/omo --resume", "bun --smol /home/u/.bun/bin/omo --mode rpc", "/opt/node/bin/node /lib/node_modules/omo-ai/bin/omo.js"]) expect(startsOmo(line), line).toBe(true);
	for (const line of ["node /work/tools.js omo app-server", "node /work/tools.js tools/omo app-server", "vim omo", "grep -r /src/omo x", "node /work/omo.js", "/usr/bin/code --folder /src/omo"]) expect(startsOmo(line), line).toBe(false);
});

test("only OmO's own service commands count as background services", () => {
	for (const line of ["1 omo app-server --stdio", "1 C:/Users/A%20B/.local/bin/omo.exe app-server", "1 C:/Program%20Files/nodejs/node.exe C:/npm/node_modules/omo-ai/bin/omo.js app-server daemon", "1 omo --mode rpc", "1 node /usr/local/bin/omo --mode rpc", "1 /Users/me/.omo/binary-runtime/5.1.184/omo --internal-rpc-host-supervisor --socket /s", "1 bun --smol /x/node_modules/omo-ai/plugin/memory-run-supervisor.js", "1 bun /x/node_modules/omo-ai/plugin/runtime/lsp-daemon/dist/cli.js daemon"]) expect(isBackgroundService(line)).toBe(true);
	for (const line of ["1 omo --resume", "1 node /work/app-server/omo", "1 node C:/work/tools.js app-server", "1 node.exe C:/work/tools.js tools/omo app-server", "1 node /work/tools tools/omo app-server", "1 node.exe C:/work/tools.js C:/work/omo-ai/worker.js --mode rpc", "1 node /work/tools.js /x/omo-ai/worker.js --mode rpc", "1 vim /x/omo-ai/memory-run-supervisor.js", "1 node.exe C:/work/omo-ai/worker.js --mode rpc", "1 node.exe C:/work/tools/omo --mode rpc"]) expect(isBackgroundService(line)).toBe(false);
});

test("a Windows install is recognised by its own file names", () => {
	const root = box();
	const omo = join(root, "npm", "node_modules", "omo-ai");
	program(root, "npm", "omo.cmd");
	expect(classifyInstall(omo, "5.1.9", "win32")).toEqual({ version: "5.1.9", manager: "npm", prefix: join(root, "npm") });
	expect(() => classifyInstall(omo, "5.1.9", "linux")).toThrow("neither a global bun nor a global npm install");
	const node = program(root, "R&D", "node.exe");
	program(root, "R&D", "npm.cmd");
	const cli = program(root, "R&D", "node_modules", "npm", "bin", "npm-cli.js");
	const prefix = ["--prefix", "C:\\R&D\\npm"];
	expect(npmCommand(prefix, "win32", { PATH: join(root, "R&D") })).toEqual([node, cli, ...prefix]);
	expect(npmCommand(prefix, "win32", { PATH: root })).toEqual(["npm", ...prefix]);
	expect(npmCommand(prefix, "linux")).toEqual(["npm", ...prefix]);

	const command = program(root, "bin", "omo.exe");
	const files = join(root, ".omo", "binary-runtime", "5.1.184");
	program(files, "omo.exe");
	writeFileSync(join(files, "package.json"), JSON.stringify({ name: "omo", version: "5.1.184" }));
	writeFileSync(join(root, ".omo", "install.json"), JSON.stringify({ method: "standalone", version: "5.1.184", binPath: command }));
	expect(installedStandaloneOmo({ PATH: join(root, "bin"), OMO_HOME: join(root, ".omo") }, "win32")).toMatchObject({ command, version: "5.1.184" });
});

test("file links always carry an absolute URI path", () => {
	expect(fileLinkURL("/a b/c.ts")).toBe("omo-open:///a%20b/c.ts");
	expect(fileLinkURL("C:/a/c.ts")).toBe("omo-open:///C%3A/a/c.ts");
});

test("a notification hook runs in the platform's own shell and reports its exit", async () => {
	const alert = { kind: "test", title: "t", body: "b", at: 0, urgent: false } as const;
	const probe = process.platform === "win32" ? 'if "%OMO_ALERT_KIND%"=="test" (exit 0) else (exit 9)' : '[ "$OMO_ALERT_KIND" = test ] || exit 9';
	await runHook(probe, alert);
	await expect(runHook("exit 3", alert)).rejects.toThrow("exited with 3");
});

test("a computer without hc gets an error it can show, never an unhandled one that ends OmO", () => {
	const root = box();
	const script = `
		const { defaultCoreExec } = await import(${JSON.stringify(join(import.meta.dir, "../src/shared/herdr-core.ts"))});
		const outcome = await defaultCoreExec("doc", ["herdr-app"]).then(() => "answered", (error) => \`refused \${error.code}\`);
		console.log(outcome);
	`;
	const result = Bun.spawnSync([process.execPath, "-e", script], { env: { ...process.env, HC_BIN_PATH: join(root, "missing-hc") }, timeout: 20_000 });
	expect([result.stdout.toString().trim(), result.exitCode], result.stderr.toString()).toEqual(["refused ENOENT", 0]);
});

test("folders typed in Git Bash or PowerShell name the same place", () => {
	expect(["/c/My Project", "'C:\\My Project'", '"/d"', "../x", "/config"].map((path) => typedPath(path, "win32"))).toEqual(["c:/My Project", "C:\\My Project", "d:", "../x", "/config"]);
	expect(typedPath("/c/project", "linux")).toBe("/c/project");
});
