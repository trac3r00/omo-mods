import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LINK_HANDLER_ID, LSREGISTER, linkHandlerCommand } from "../src/modules/herdr/link-handler.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
	const root = mkdtempSync(join(tmpdir(), "omo-link-handler-"));
	roots.push(root);
	const source = join(root, "source", "OmoFileOpen.app");
	const target = join(root, "Applications", "OmoFileOpen.app");
	mkdirSync(join(source, "Contents"), { recursive: true });
	writeFileSync(join(source, "Contents", "Info.plist"), `<plist><dict><key>CFBundleIdentifier</key><string>${LINK_HANDLER_ID}</string></dict></plist>`);
	writeFileSync(join(source, "Contents", "payload"), "source retained");
	const calls: { file: string; args: string[] }[] = [];
	let selected = "";
	const run = async (file: string, args: string[]): Promise<string> => {
		calls.push({ file, args });
		if (file === LSREGISTER) {
			if (args[0] === "-f") expect(readFileSync(join(target, "Contents", "payload"), "utf8")).toBe("source retained");
			else expect(existsSync(target)).toBe(true);
			selected = args[0] === "-f" ? target : "";
			return "";
		}
		return selected;
	};
	return { source, target, calls, run, platform: "darwin" as const, out: () => {} };
}

test("install copies source to stable destination, registers it, checks selection and unregisters before removal", async () => {
	const options = fixture();
	expect(await linkHandlerCommand(["status"], options)).toBe(1);
	expect(await linkHandlerCommand(["install"], options)).toBe(0);
	expect(existsSync(options.source)).toBe(true);
	expect(options.calls).toContainEqual({ file: LSREGISTER, args: ["-f", options.target] });
	expect(await linkHandlerCommand(["status"], options)).toBe(0);
	writeFileSync(join(options.target, "Contents", "retired"), "obsolete");
	expect(await linkHandlerCommand(["install"], options)).toBe(0);
	expect(existsSync(join(options.target, "Contents", "retired"))).toBe(false);
	expect(await linkHandlerCommand(["uninstall"], options)).toBe(0);
	expect(options.calls).toContainEqual({ file: LSREGISTER, args: ["-u", options.target] });
	expect(existsSync(options.target)).toBe(false);
	expect(existsSync(options.source)).toBe(true);
	expect(await linkHandlerCommand(["uninstall"], options)).toBe(0);
});

test("refuses foreign apps, failed unregister removal, and unsupported usage", async () => {
	const options = fixture();
	expect(await linkHandlerCommand(["install"], options)).toBe(0);
	const failed = { ...options, run: async (): Promise<string> => { throw new Error("unregister failed"); } };
	expect(await linkHandlerCommand(["uninstall"], failed)).toBe(1);
	expect(existsSync(options.target)).toBe(true);
	writeFileSync(join(options.target, "Contents", "Info.plist"), "<plist>foreign</plist>");
	expect(await linkHandlerCommand(["install"], options)).toBe(1);
	expect(await linkHandlerCommand(["uninstall"], options)).toBe(1);
	expect(await linkHandlerCommand(["unknown"], options)).toBe(1);
	expect(await linkHandlerCommand(["install"], { ...options, platform: "linux" })).toBe(1);
});
