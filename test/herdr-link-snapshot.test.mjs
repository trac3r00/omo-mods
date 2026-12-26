import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { posixTest } from "./platform.ts";
import { LIMITS, MAX_STDOUT, prepareFile } from "../herdr-app/mods/omo-files/snapshot.mjs";

const CODE = "/opt/vscode/bin/code";
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("0000000d49484452", "hex")]);
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

// The "remote" is a local python3 run with HOME pointed into an owned temp root: the real remote script is
// exercised without SSH or network. Failures surface as thrown Errors, as the hc callback contract requires.
function fixture() {
	const root = mkdtempSync(join(tmpdir(), "omo-link-snapshot-"));
	roots.push(root);
	const home = join(root, "home"), temp = join(root, "temp");
	mkdirSync(join(home, "src"), { recursive: true });
	mkdirSync(temp);
	const calls = [];
	const runRemote = async (argv) => {
		calls.push(argv);
		const child = Bun.spawn(argv, { env: { ...process.env, HOME: home }, stdout: "pipe", stderr: "pipe" });
		const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
		if (code !== 0) throw new Error(err.trim() || `exit ${code}`);
		return out;
	};
	const base = { runRemote, editor: { code: CODE, remoteSsh: true }, platform: "darwin", tempRoot: temp };
	return { home, temp, calls, base };
}

posixTest("MP4 files larger than one hc reply open intact as video, never text", async () => {
	const { home, base, calls } = fixture();
	const video = Buffer.alloc(6_520_373);
	video.writeUInt32BE(24);
	video.write("ftypisom", 4);
	video[video.length - 1] = 42;
	writeFileSync(join(home, "film.mp4"), video);
	const request = { ...base, path: "~/film.mp4", targets: ["box"] };
	const result = await prepareFile(request);
	try {
		expect(calls.length).toBeGreaterThan(1);
		expect(result.snapshot.endsWith(".mp4")).toBe(true);
		expect(result.args).toEqual([result.snapshot]);
		expect(readFileSync(result.snapshot).equals(video)).toBe(true);
	} finally { await result.close(); }
	expect(existsSync(result.snapshot)).toBe(false);
	writeFileSync(join(home, "film.mp4"), "not a movie");
	await expect(prepareFile(request)).rejects.toThrow(/media/);
});

posixTest("ordinary documents never request VS Code even when Remote SSH is installed", async () => {
	const { home, base } = fixture();
	for (const name of ["README.md", "notes.txt", "report.html", "events.log", "table.csv", "unknown.blob"]) {
		writeFileSync(join(home, name), "sample");
		const result = await prepareFile({ ...base, path: `~/${name}`, targets: ["box"] });
		try {
			expect(result.command).toBe("/usr/bin/open");
			expect(result.copy).toBe(true);
			expect(result.snapshot.endsWith(".txt")).toBe(true);
			expect(result.args.at(-1)).toBe(result.snapshot);
		} finally { await result.close(); }
	}
});

posixTest("direct POSIX source opens VS Code Remote SSH at line and column, with no local copy", async () => {
	const { home, temp, calls, base } = fixture();
	const name = "a b;$(touch pwned).ts";
	writeFileSync(join(home, "src", name), "const x = 1;\n");
	const result = await prepareFile({ ...base, path: `~/src/${name}`, line: 3, column: 7, targets: ["dev@box"] });
	expect(result.command).toBe(CODE);
	expect(result.args).toEqual(["--remote", "ssh-remote+dev@box", "--goto", `${home}/src/${name}:3:7`]);
	expect(result.copy).toBe(false);
	expect(result.snapshot).toBeUndefined();
	expect(calls).toHaveLength(1);
	expect(calls[0].some((arg) => arg.includes("touch pwned"))).toBe(false);
	expect(readdirSync(temp)).toEqual([]);
	await result.close();
	await result.close();
});

posixTest("nested, hc via, missing editor or unsupported authority fall back to a marked read-only snapshot", async () => {
	const { home, temp, base } = fixture();
	writeFileSync(join(home, "src", "a.ts"), "export const a = 1;\n");
	const variants = [
		[{ targets: ["jump", "dev@box"] }, true],
		[{ targets: null }, true],
		[{ targets: ["box:22"] }, true],
		[{ targets: ["-oProxyCommand=x"] }, true],
		[{ targets: ["dev@box"], editor: { code: CODE, remoteSsh: false } }, true],
		[{ targets: ["dev@box"], editor: { code: null, remoteSsh: false } }, false],
	];
	for (const [variant, hasCode] of variants) {
		const result = await prepareFile({ ...base, path: `${home}/src/a.ts`, line: 3, column: 7, ...variant });
		expect(result.copy).toBe(true);
		expect(result.snapshot.startsWith(`${temp}/`)).toBe(true);
		expect(result.snapshot.endsWith("/a.ts.txt")).toBe(true);
		expect(readFileSync(result.snapshot, "utf8")).toBe("export const a = 1;\n");
		expect(statSync(result.snapshot).mode & 0o777).toBe(0o400);
		expect(statSync(dirname(result.snapshot)).mode & 0o777).toBe(0o700);
		if (hasCode) expect([result.command, result.args]).toEqual([CODE, ["--goto", `${result.snapshot}:3:7`]]);
		else expect([result.command, result.args]).toEqual(["/usr/bin/open", ["-t", result.snapshot]]);
		await Promise.all([result.close(), result.close()]);
		expect(existsSync(dirname(result.snapshot))).toBe(false);
		await result.close();
	}
	expect(readdirSync(temp)).toEqual([]);
});

posixTest("media keeps its safe extension; executable or active text becomes inert .txt", async () => {
	const { home, base } = fixture();
	writeFileSync(join(home, "src", "shot.PNG"), PNG);
	writeFileSync(join(home, "src", "run.sh"), "#!/bin/sh\necho hi\n");
	chmodSync(join(home, "src", "run.sh"), 0o755);
	writeFileSync(join(home, "src", "page.html"), "<script>alert(1)</script>\n");
	const media = await prepareFile({ ...base, path: "~/src/shot.PNG", targets: ["dev@box"] });
	expect(media.snapshot.endsWith("/shot.png")).toBe(true);
	expect(readFileSync(media.snapshot)).toEqual(PNG);
	expect([media.command, media.args, media.copy]).toEqual(["/usr/bin/open", [media.snapshot], true]);
	writeFileSync(join(home, "src", "x.__proto__"), "p\n");
	writeFileSync(join(home, "src", "x.constructor"), "c\n");
	for (const [name, safe] of [["run.sh", "run.sh.txt"], ["page.html", "page.html.txt"], ["x.__proto__", "x.__proto__.txt"], ["x.constructor", "x.constructor.txt"]]) {
		const text = await prepareFile({ ...base, path: `~/src/${name}`, targets: ["jump", "box"], editor: { code: null, remoteSsh: false }, platform: "linux" });
		expect(text.snapshot.endsWith(`/${safe}`)).toBe(true);
		expect(statSync(text.snapshot).mode & 0o777).toBe(0o400);
		expect([text.command, text.args]).toEqual(["xdg-open", [text.snapshot]]);
		await text.close();
	}
	await media.close();
});

posixTest("rejects bad input, non-regular, binary, oversize, mislabeled or forged data, leaving no files", async () => {
	const { home, temp, calls, base } = fixture();
	mkdirSync(join(home, "src", "dir.ts"));
	writeFileSync(join(home, "src", "real.ts"), "x\n");
	symlinkSync(join(home, "src", "real.ts"), join(home, "src", "link.ts"));
	writeFileSync(join(home, "src", "blob.dat"), Buffer.from([0x41, 0x00, 0x42]));
	writeFileSync(join(home, "src", "fake.png"), "not a png");
	writeFileSync(join(home, "src", "big.txt"), Buffer.alloc(LIMITS.text + 1, 0x61));
	writeFileSync(join(home, "src", "big.png"), Buffer.concat([PNG, Buffer.alloc(LIMITS.media + 1 - PNG.length)]));
	expect(LIMITS.media).toBe(5 * 1024 * 1024);
	expect(Math.ceil(LIMITS.media / 3) * 4 + 4096).toBeLessThanOrEqual(MAX_STDOUT);
	const nested = { ...base, targets: ["jump", "box"] };
	for (const path of ["src/a.ts", "~user/a.ts", "/a\nb.ts", "C:relative", "\\\\server\\share\\a.txt", "", "//server/share/a.txt", "~//etc/passwd", "/a//b.ts", "C:\\\\a.txt", "C://a.txt"]) {
		await expect(prepareFile({ ...nested, path })).rejects.toThrow();
	}
	await expect(prepareFile({ ...nested, path: "/a.ts", targets: [] })).rejects.toThrow();
	await expect(prepareFile({ ...nested, path: "/a.ts", targets: ["a", "b", "c"] })).rejects.toThrow();
	expect(calls).toHaveLength(0);
	for (const [name, message] of [["dir.ts", /regular/], ["link.ts", /./], ["blob.dat", /binary/], ["fake.png", /image|media/], ["big.txt", /large/], ["big.png", /large/]]) {
		await expect(prepareFile({ ...nested, path: `~/src/${name}` })).rejects.toThrow(message);
	}
	await expect(prepareFile({ ...base, path: "~/src/dir.ts", targets: ["dev@box"] })).rejects.toThrow(/regular/);
	const forged = (reply) => ({ ...base, runRemote: async () => JSON.stringify(reply) });
	await expect(prepareFile({ ...forged({ path: "/etc/passwd" }), path: "~/src/real.ts", targets: ["dev@box"] })).rejects.toThrow(/path/);
	await expect(prepareFile({ ...forged({ data: Buffer.alloc(LIMITS.text + 1).toString("base64") }), path: "/r.ts", targets: null })).rejects.toThrow(/large/);
	await expect(prepareFile({ ...forged({ data: "!!" }), path: "/r.ts", targets: null })).rejects.toThrow();
	await expect(prepareFile({ ...forged([]), path: "/r.ts", targets: null })).rejects.toThrow(/valid/);
	await expect(prepareFile({ ...base, runRemote: async () => '{"__proto__":{"data":"eA=="}}', path: "/r.ts", targets: null })).rejects.toThrow(/valid/);
	await expect(prepareFile({ ...base, runRemote: async () => "x".repeat(MAX_STDOUT + 1), path: "/r.png", targets: null })).rejects.toThrow(/large/);
	await expect(prepareFile({ ...base, runRemote: async () => { throw new Error("hc failed"); }, path: "/r.ts", targets: null })).rejects.toThrow("hc failed");
	expect(readdirSync(temp)).toEqual([]);
});

test("Windows paths snapshot through an encoded PowerShell command that never carries the raw path", async () => {
	const { base } = fixture();
	const path = "C:\\Users\\me\\it's $(x).md";
	let argv;
	const runRemote = async (args) => { argv = args; return JSON.stringify({ data: Buffer.from("# hi\n").toString("base64") }); };
	const result = await prepareFile({ ...base, runRemote, path, line: 2, targets: ["win"], editor: { code: null, remoteSsh: false }, platform: "win32" });
	expect(argv.slice(0, -1)).toEqual(["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand"]);
	const script = Buffer.from(argv.at(-1), "base64").toString("utf16le");
	expect(script).toContain(Buffer.from(path, "utf8").toString("base64"));
	expect(script.includes("it's")).toBe(false);
	expect(basename(result.snapshot) === "it_s_x_.md.txt").toBe(true);
	expect(readFileSync(result.snapshot, "utf8")).toBe("# hi\n");
	expect([result.command, result.copy]).toEqual(["powershell.exe", true]);
	const launch = Buffer.from(result.args.at(-1), "base64").toString("utf16le");
	expect(launch).toContain(Buffer.from("notepad.exe").toString("base64"));
	expect(launch).toContain(Buffer.from(`"${result.snapshot}"`).toString("base64"));
	await result.close();
});
