#!/usr/bin/env node
// Produce a runtime tree from one committed source snapshot, not the developer's build directory.
import { execFileSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

const root = resolve(import.meta.dirname, "..");
const runtime = ["package.json", "bun.lock", "install.sh", "install.ps1", "LICENSE", "THIRD-PARTY-NOTICES.md", "README.md", "CHANGELOG.md", "bin", "src", "skills", "herdr-app"];
const buildOnly = ["tsconfig.json", "tsconfig.build.json", "scripts"];

function destination(args) {
	if (args.length !== 1 || !args[0] || args[0].startsWith("-")) throw new TypeError("usage: npm run release:tree -- NEW_DIRECTORY");
	const requested = resolve(args[0]);
	const parent = realpathSync(dirname(requested));
	const output = join(parent, basename(requested));
	if (lstatSync(output, { throwIfNoEntry: false })) throw new Error(`destination already exists: ${output}`);
	if (output.startsWith(root + sep) && !output.startsWith(join(root, ".qa") + sep)) {
		throw new Error("choose a directory outside the checkout or under .qa/");
	}
	return output;
}

function verify(tree) {
	const pkg = JSON.parse(readFileSync(join(tree, "package.json"), "utf8"));
	for (const entry of readdirSync(tree, { recursive: true, withFileTypes: true })) {
		if (entry.isSymbolicLink()) throw new Error(`unexpected release link: ${entry.name}`);
	}
	for (const entry of pkg.pi.extensions) {
		if (!lstatSync(join(tree, entry)).isFile()) throw new Error(`invalid extension: ${entry}`);
	}
	const cli = join(tree, "dist/bin/omo-mods.js");
	if (join(tree, pkg.bin["omo-mods"]) !== cli) throw new Error("CLI entry does not match install.sh");
	chmodSync(cli, 0o755);
	const version = execFileSync(process.execPath, [cli, "--version"], { cwd: tree, encoding: "utf8", timeout: 15_000 });
	if (version.trim() !== `omo-mods ${pkg.version}`) throw new Error(`CLI version does not match ${pkg.version}`);
}

function build(output) {
	const git = (...args) => execFileSync("git", ["--git-dir=.git", "--work-tree=.", ...args], { cwd: root, encoding: "utf8" });
	const revision = git("rev-parse", "--verify", "HEAD^{commit}").trim();
	const scratch = mkdtempSync(join(dirname(output), ".omo-mods-build-"));
	try {
		const source = join(scratch, "source");
		const tree = join(scratch, "tree");
		mkdirSync(source);
		git("archive", "--format=tar", `--output=${join(scratch, "source.tar")}`, revision, "--", ...runtime, ...buildOnly);
		execFileSync("tar", ["-xf", "../source.tar"], { cwd: source });

		// Only the compiler needs these links. They stay outside the deliverable, even on failure.
		for (const name of ["node_modules", ".host"]) symlinkSync(realpathSync(join(root, name)), join(source, name), "junction");
		const [npm, ...args] = process.platform === "win32" ? ["cmd.exe", "/d", "/c", "npm"] : ["npm"];
		execFileSync(npm, [...args, "--offline", "--no-update-notifier", "run", "build"], { cwd: source, stdio: "inherit" });

		mkdirSync(tree);
		for (const name of [...runtime, "dist"]) renameSync(join(source, name), join(tree, name));
		verify(tree);
		renameSync(tree, output);
		process.stdout.write(`omo-mods ${revision} -> ${output}\n`);
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

build(destination(process.argv.slice(2)));
