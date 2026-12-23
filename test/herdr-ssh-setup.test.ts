import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
const modulePath = "../herdr-app/mods/omo-machines/ssh-setup.mjs";
interface SetupActions {
	verify(args: string[]): boolean;
	install(args: string[], platform: string): void;
	ask(text: string): string | undefined;
}
const { connectionArgs, setupKeys, verificationArgs, loginVerified }: {
	loginVerified(result: { status: number; stdout: string; stderr: string }): boolean;
	connectionArgs(target: string): string[];
	verificationArgs(args: string[]): string[];
	setupKeys(args: string[], actions: SetupActions): boolean;
} = await import(modulePath);

test("only an authenticated reply is ready; a host or network failure cannot offer key installation", () => {
	expect(loginVerified({ status: 0, stdout: "herdr-key-ok\r\n", stderr: "" })).toBe(true);
	expect(loginVerified({ status: 255, stdout: "", stderr: "Permission denied (publickey,password)." })).toBe(false);
	for (const stderr of ["Host key verification failed.", "Connection refused", "Permission denied (password)."]) {
		expect(() => loginVerified({ status: 255, stdout: "herdr-key-ok", stderr })).toThrow();
	}
	expect(() => loginVerified({ status: 0, stdout: "", stderr: "" })).toThrow();
});

test("key verification uses the saved SSH destination without a password or shared connection", () => {
	const args = connectionArgs("Administrator@desktop:2222");
	const config = execFileSync("ssh", ["-G", "-F", "/dev/null", ...verificationArgs(args)], { encoding: "utf8" });
	for (const field of ["hostname desktop", "user Administrator", "port 2222", "batchmode yes",
		"preferredauthentications publickey", "passwordauthentication no", "kbdinteractiveauthentication no"]) {
		expect(config.split(/\r?\n/)).toContain(field);
	}
	expect(config).not.toMatch(/^controlpath (?!none$)/m);
	expect(connectionArgs("desk")).toEqual(["desk"]);
	expect(connectionArgs("user@[::1]:2200")).toEqual(["-p", "2200", "user@::1"]);
	for (const bad of ["-oFoo", "x@-p", "a:65536", "a\nHost *", "a;cmd", "a:0"]) {
		expect(() => connectionArgs(bad)).toThrow();
	}
});

test("existing key login skips installation; cancellation and missing shared-key consent never install", () => {
	const unexpected = (): never => { throw new Error("unexpected prompt or install"); };
	expect(setupKeys(["desk"], { verify: () => true, ask: unexpected, install: unexpected })).toBe(true);
	for (const choice of ["", "unknown", "admin"]) {
		const inputs = [choice, "no"];
		expect(setupKeys(["desk"], { verify: () => false, ask: () => inputs.shift(), install: unexpected })).toBe(false);
	}
});

test.each([["1", "windows"], ["2", "admin"], ["3", "unix"]])("choice %s asks only for the platform and required consent", (choice, platform) => {
	const answers = platform === "admin" ? [choice, "SHARE"] : [choice];
	let installed = false;
	expect(setupKeys(["desk"], {
		verify: () => installed,
		ask: () => answers.shift(),
		install: (_args, kind) => { expect(kind).toBe(platform); installed = true; },
	})).toBe(true);
	expect(answers).toHaveLength(0);
});

test.each(["unix", "windows", "admin"])("%s installation alone cannot mark the destination ready", (platform) => {
	const target = ["-p", "2222", "user@desk"];
	const inputs = [platform, "SHARE"];
	const events: string[] = [];
	expect(() => setupKeys(target, {
		verify: (args: string[]) => { expect(args).toEqual(target); events.push("verify"); return false; },
		ask: () => inputs.shift(),
		install: (args: string[], kind: string) => { expect(args).toEqual(target); events.push(kind); },
	})).toThrow(/still requires/);
	expect(events).toEqual(["verify", platform, "verify"]);
});
