import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@code-yeongyu/senpi";
import redactionModule from "../src/modules/redaction/index.ts";
import { KnownSecrets, Redactor } from "../src/modules/redaction/redact.ts";
import { useTempDir } from "./tmp.ts";

const temp = useTempDir("redaction-");
const letters = "Qw7Rt2Yp9Lk4Jh6Gf3Ds8Az5Xc1Vb0Nm";
const random = (length: number): string => letters.repeat(Math.ceil(length / letters.length)).slice(0, length);
const joined = (...parts: readonly string[]): string => parts.join("");
const jwt = ["eyJ" + random(20), "eyJ" + random(30), random(43)].join(".");
const pem = `-----BEGIN ${"PRIVATE"} KEY-----\n${random(64)}\n${random(64)}\n`;

const FORMATS: readonly (readonly [id: string, secret: string, around?: (secret: string) => string])[] = [
	["anthropic-key", `sk-ant-api03-${random(40)}`],
	["openai-key", `sk-proj-${random(48)}`],
	["github-token", `ghp_${random(36)}`],
	["github-token", `github_pat_${random(60)}`],
	["gitlab-token", `glpat-${random(20)}`],
	["npm-token", `npm_${random(36)}`],
	["slack-token", `xoxb-${random(30)}`],
	["stripe-key", `sk_live_${random(24)}`],
	["google-key", `AIza${random(35)}`],
	["aws-key-id", `AKIA${random(16).toUpperCase()}`],
	["jwt", jwt],
	["private-key", pem.trimEnd()],
	["basic-auth", Buffer.from(joined("deploy:", "Tr0ub", "4dor")).toString("base64"), (s) => `> Authorization: Basic ${s}`],
	["auth-header", random(32), (s) => `curl -H 'Authorization: Bearer ${s}'`],
	["auth-header", random(32), (s) => `x-api-key: ${s}`],
	["url-password", joined("Tr0ub", "4dor"), (s) => `postgres://app:${s}@db.internal/app`],
	["secret-value", random(24), (s) => `INTERNAL_TOKEN=${s}`],
	["secret-value", random(24), (s) => `{"refresh_token": "${s}"}`],
	["secret-value", random(24), (s) => JSON.stringify(JSON.stringify({ client_secret: s }))],
	["private-key", `-----BEGIN OPENSSH ${"PRIVATE"} KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW\n${random(44)}\n-----END OPENSSH ${"PRIVATE"} KEY-----`],
	["secret-value", `${random(11)}/${random(8)}/${random(19)}`, (s) => `aws_secret_access_key = ${s}`],
	["password", joined("hunter2", "Blue"), (s) => `db:\n  password: ${s}\n  port: 1`],
	["password", joined("p&ss", "!Word9"), (s) => `"password": "${s}"`],
];

test.each(FORMATS)("%s is hidden and the text around it stays", (id, secret, around = (s: string) => `before ${s}\nafter`) => {
	const redact = new Redactor();
	expect(redact.text(around(secret))).toBe(around(`[REDACTED:${id}]`));
	expect([...redact.markers]).toEqual([`[REDACTED:${id}]`]);
});

test.each([
	`{"observation_token":"${random(40)}"}`,
	`{"nextPageToken": "${random(40)}", "page_token": "${random(40)}"}`,
	`const token = "${random(24)}"`,
	"const password = generatedPassword1;",
	"const password = generatedPasswordForUser12\n",
	"  password: userPassword1,",
	"password: string",
	"max_tokens: 1234567890123456789",
	"apiKey: process.env.ANTHROPIC_API_KEY2_FOR_TESTS",
	"password = config.db1.main.password",
	"API_KEY_FILE=/home/me/keys/prod2/api.key",
	"OPENAI_API_KEY=your-api-key-goes-here-1",
	`aws_key ${"AKIA"}IOSFODNN7${"EXAMPLE"}`,
	"commit 1767a5b4c0de1767a5b4c0de1767a5b4c0de1767",
	"https://user:${DB_PASSWORD}@db.internal/path",
	"git clone ssh://git@github.com:22/me/app1.git",
	"Bearer authentication is described in the documentation",
])("ordinary output and handles the model must pass on stay readable: %s", (text) => {
	const redact = new Redactor();
	expect(redact.text(text)).toBe(text);
	expect(redact.markers.size).toBe(0);
});

test("a field name says what its value is, also without text around it", () => {
	const redact = new Redactor();
	const value = { api_key: random(20), observation_token: random(20), nested: [{ password: joined("hunter2", "Blue") }], note: random(20) };
	expect(redact.deep(value)).toEqual({ ...value, api_key: "[REDACTED:secret-value]", nested: [{ password: "[REDACTED:password]" }] });
});

test("a password field is hidden whatever it looks like, and nesting hides nothing from the check", () => {
	const redact = new Redactor();
	const letters = joined("correct", "horse", "battery");
	expect(redact.deep({ password: letters, passwordHint: letters })).toEqual({ password: "[REDACTED:password]", passwordHint: letters });
	const nest = (value: unknown, levels: number): unknown => {
		let out = value;
		for (let i = 0; i < levels; i++) out = { a: out };
		return out;
	};
	expect(redact.deep(nest({ api_key: random(20) }, 60))).toEqual(nest({ api_key: "[REDACTED:secret-value]" }, 60));
	expect(JSON.stringify(redact.deep(nest({ api_key: random(20) }, 1000)))).not.toContain(random(20));
	const loop: Record<string, unknown> = { api_key: random(20) };
	loop.self = loop;
	expect((redact.deep(loop) as typeof loop).api_key).toBe("[REDACTED:secret-value]");
});

test("hostile input stays fast", () => {
	for (const unit of ["eyJ-", "a-b-", "x-key-", "password", "a://b:", `-----BEGIN ${"PRIVATE"} KEY-----\n`, "sk-ant-", "\\\"token\\\":"]) {
		const started = performance.now();
		new Redactor().text(unit.repeat(Math.ceil(300_000 / unit.length)));
		expect([unit, performance.now() - started < 2_000]).toEqual([unit, true]);
	}
});

test("a project's own values are known by name, follow edits and ignore templates and ordinary settings", () => {
	const hook = joined("zebra-42", "-lantern");
	const changed = joined("otter-1234", "-quartz");
	const root = temp();
	const cwd = join(root, "app", "src");
	mkdirSync(cwd, { recursive: true });
	writeFileSync(join(root, "app", ".env.local"), `export HOOK_SECRET='${hook}'\nDB_PASSWORD=${"postgres"}\nNODE_ENV=production1\nPUBLIC_KEY=visible-1234\n`);
	writeFileSync(join(root, "app", ".env.example"), "OTHER_SECRET=template-9999\n");
	const known = new KnownSecrets({ DEPLOY_KEY: "walrus-77-anchor", SSH_AUTH_SOCK: "/tmp/agent1.sock", HOME: "/home/me1" });
	const text = "zebra-42-lantern walrus-77-anchor postgres production1 visible-1234 template-9999 /tmp/agent1.sock";
	expect(new Redactor(known.for(cwd)).text(text)).toBe("[REDACTED:HOOK_SECRET] [REDACTED:DEPLOY_KEY] postgres production1 visible-1234 template-9999 /tmp/agent1.sock");
	writeFileSync(join(root, "app", ".env.local"), `HOOK_SECRET=${changed}\n`);
	expect(new Redactor(known.for(cwd)).text("zebra-42-lantern otter-1234-quartz")).toBe("zebra-42-lantern [REDACTED:HOOK_SECRET]");
});

test("a quoted passphrase in a project's settings is known, while a described key is not", () => {
	const cwd = temp();
	const phrase = joined("correct horse", " battery staple");
	writeFileSync(join(cwd, ".env"), `DB_PASSWORD="${phrase}"\nKEY_HELP="ask the platform team"\n`);
	expect(new Redactor(new KnownSecrets({}).for(cwd)).text(`${phrase}; ask the platform team`)).toBe("[REDACTED:DB_PASSWORD]; ask the platform team");
});

test("a password may start like a variable, while real variables and placeholders stay readable", () => {
	const redact = new Redactor();
	for (const password of [`$2b$12$${random(22)}`, `%${random(9)}!x`, `<${random(9)}`]) {
		expect(JSON.stringify(redact.deep({ password }))).not.toContain(password);
	}
	for (const password of ["$DB_PASSWORD_2", "${DB_PASSWORD_2}", "%DB_PASSWORD_2%", "%(password1)s", "<password-1>"]) {
		expect(redact.deep({ password })).toEqual({ password });
	}
});

test("a passphrase is known by a name that ends in the secret, not by one that describes it", () => {
	const cwd = temp();
	const phrase = joined("purple river", " seven lamps");
	writeFileSync(join(cwd, ".env"), `SIGNING_PASSPHRASE="${phrase}"\nPASSWORD_HELP="use the shared vault"\nSECRET_HELP="ask the owner first"\n`);
	const text = new Redactor(new KnownSecrets({}).for(cwd)).text(`${phrase}; use the shared vault; ask the owner first`);
	expect(text).not.toContain(phrase);
	expect(text).toEndWith("; use the shared vault; ask the owner first");
});

type Handler = (event: unknown, ctx: unknown) => unknown;
function session(branch: unknown[] = []) {
	const cwd = temp();
	const handlers = new Map<string, Handler>();
	redactionModule({ on: (name: string, handler: Handler) => void handlers.set(name, handler) } as unknown as ExtensionAPI, undefined, new KnownSecrets({}));
	const fire = (name: string, event: unknown) => handlers.get(name)?.(event, { cwd, sessionManager: { getBranch: async () => branch } });
	const result = (text: string, extra = {}) => fire("message_end", { message: { role: "toolResult", toolName: "eval", toolCallId: "call-1", content: [{ type: "text", text }], isError: false, ...extra } }) as { message: Record<string, unknown> } | undefined;
	return { cwd, fire, handlers, result };
}
const key = `ghp_${random(36)}`;
const marker = "[REDACTED:github-token]";

test("a result and its record lose the secret together, also when the tool failed", () => {
	const s = session();
	const image = { type: "image", data: key, mimeType: "image/png" };
	const changed = s.result("", { content: [{ type: "text", text: `out ${key}` }, image], details: { cells: [{ output: key }] }, isError: true });
	expect(changed?.message).toEqual({
		role: "toolResult", toolName: "eval", toolCallId: "call-1", isError: true, details: { cells: [{ output: marker }] },
		content: [{ type: "text", text: `out ${marker}` }, image, { type: "text", text: expect.stringContaining("hid secret values above") }],
	});
	expect(s.result("short", { details: { full: key } })?.message).toMatchObject({ content: [{ type: "text", text: "short" }], details: { full: marker } });
	expect(s.result("nothing here")).toBeUndefined();
});

test("only messages are changed, so a script inside eval keeps the real value it read", () => {
	const s = session();
	expect([...s.handlers.keys()].sort()).toEqual(["context", "message_end", "session_start", "tool_call"]);
	expect(s.fire("message_end", { message: { role: "custom", customType: "bash", content: `done ${key}` } })).toEqual({ message: { role: "custom", customType: "bash", content: `done ${marker}` } });
	expect(s.fire("message_end", { message: { role: "user", content: key } })).toBeUndefined();
});

test("a saved background notice stays hidden from the model when a resumed session sends it as a user message", async () => {
	const s = session([{ type: "custom_message", customType: "bash", content: `finished: ${key}` }]);
	const typed = { role: "user", content: [{ type: "text", text: `use ${key}` }] };
	const notice = { role: "user", content: [{ type: "text", text: `finished: ${key}` }] };
	expect(await s.fire("context", { messages: [typed, notice, { role: "custom", content: key }] })).toEqual({ messages: [typed, { role: "user", content: [{ type: "text", text: `finished: ${marker}` }] }, { role: "custom", content: marker }] });
	expect(await s.fire("context", { messages: [typed] })).toBeUndefined();
	expect(s.fire("tool_call", { toolName: "write", input: { path: ".env", content: marker } })).toMatchObject({ block: true });
});

test("a marker cannot replace the real value, while a file that already holds it stays editable", () => {
	const s = session();
	const write = (path: string) => s.fire("tool_call", { toolName: "write", input: { path, content: `TOKEN=${marker}\n` } });
	expect(write(".env")).toBeUndefined();
	s.result(key);
	expect(write(".env")).toMatchObject({ block: true, reason: expect.stringContaining(marker) });
	expect(s.fire("tool_call", { toolName: "bash", input: { command: `echo '${marker}' > .env` } })).toMatchObject({ block: true });
	expect(s.fire("tool_call", { toolName: "apply_patch", input: { input: `*** Begin Patch\n*** Add File: a.txt\n+${marker}\n*** End Patch` } })).toMatchObject({ block: true });
	expect(s.fire("tool_call", { toolName: "grep", input: { pattern: marker } })).toBeUndefined();
	writeFileSync(join(s.cwd, "notes.md"), `about ${marker}`);
	expect(write("notes.md")).toBeUndefined();
	mkdirSync(join(s.cwd, "folder"));
	expect(write("folder")).toMatchObject({ block: true });
	s.fire("session_start", {});
	expect(write(".env")).toBeUndefined();
});

test("a marker handed to a subagent, or kept in a resumed session, cannot replace the real value either", async () => {
	const write = (s: ReturnType<typeof session>) => s.fire("tool_call", { toolName: "write", input: { path: ".env", content: `TOKEN=${marker}\n` } });
	const child = session();
	await child.fire("context", { messages: [{ role: "user", content: `Set TOKEN=${marker} in .env` }] });
	expect(write(child)).toMatchObject({ block: true });
	const hidden = session().result(key)?.message;
	const resumed = session();
	await resumed.fire("context", { messages: [hidden] });
	expect(write(resumed)).toMatchObject({ block: true });
	const reader = session();
	await reader.fire("context", { messages: [{ role: "toolResult", content: [{ type: "text", text: `docs mention ${marker}` }] }] });
	expect(write(reader)).toBeUndefined();
});
