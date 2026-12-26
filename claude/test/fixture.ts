import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import type { Json } from "../src/json.ts";

export const SESSION_ID = "01a2aa39-5703-7e33-a040-f792aa0e59e9";
export const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

export interface Sandbox {
	root: string;
	project: string;
	env: NodeJS.ProcessEnv;
	write(path: string, content: string): string;
}

/** A home with nothing of the real user's in it. */
export function sandbox(t: TestContext): Sandbox {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "claude-mods-test-")));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const project = join(root, "work", "교회 app.v2");
	mkdirSync(project, { recursive: true });
	const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: join(root, "home"), OMO_HOME: join(root, "omo"), CLAUDE_CONFIG_DIR: join(root, "claude"), CLAUDE_MODS_BIN_DIR: join(root, "bin") };
	mkdirSync(join(root, "home"));
	mkdirSync(join(root, "claude"));
	return {
		root,
		project,
		env,
		write(path, content) {
			const target = join(root, path);
			mkdirSync(dirname(target), { recursive: true });
			writeFileSync(target, content);
			return target;
		},
	};
}

/** Builds an OMO session file one entry at a time, linking parents the way OMO does. */
export class OmoLog {
	readonly entries: Json[] = [];
	private last: string | null = null;
	private next = 0;
	readonly cwd: string;
	readonly id: string;

	constructor(cwd: string, id = SESSION_ID) {
		this.cwd = cwd;
		this.id = id;
	}

	add(type: string, body: Json, id = `e${this.next}`): string {
		const timestamp = new Date(Date.now() - 3_600_000 + this.next * 1000).toISOString();
		this.next++;
		this.entries.push({ type, id, parentId: this.last, timestamp, ...body });
		this.last = id;
		return id;
	}

	from(id: string | null): this {
		this.last = id;
		return this;
	}

	user(content: unknown, extra: Json = {}): string {
		return this.add("message", { message: { role: "user", content, ...extra } });
	}

	claude(content: Json[], extra: Json = {}): string {
		return this.assistant("claude-opus-5-6", "anthropic-messages", content, extra);
	}

	gpt(content: Json[], extra: Json = {}): string {
		return this.assistant("gpt-6.3-astra", "openai-responses", content, extra);
	}

	private assistant(model: string, api: string, content: Json[], extra: Json): string {
		const stopReason = content.some((block) => block.type === "toolCall") ? "toolUse" : "stop";
		return this.add("message", { message: { role: "assistant", api, provider: "cpa", model, content, stopReason, usage: { input: 10, output: 5, cacheRead: 100, cacheWrite: 1 }, ...extra } });
	}

	result(toolCallId: string, content: unknown, extra: Json = {}): string {
		return this.add("message", { message: { role: "toolResult", toolCallId, toolName: "eval", content: typeof content === "string" ? [{ type: "text", text: content }] : content, isError: false, ...extra } });
	}

	compact(summary: string, firstKeptEntryId: string, extra: Json = {}): string {
		return this.add("compaction", { summary, firstKeptEntryId, tokensBefore: 1234, ...extra });
	}

	text(): string {
		const header = { type: "session", version: 3, id: this.id, timestamp: "2026-12-24T00:00:00.000Z", cwd: this.cwd };
		return [header, ...this.entries].map((entry) => `${JSON.stringify(entry)}\n`).join("");
	}

	save(box: Sandbox): string {
		const folder = `--${this.cwd.replace(/^\//, "").replace(/[/:]/g, "-")}--`;
		return box.write(join("omo", "agent", "sessions", folder, `2026-12-24T00-00-00-000Z_${this.id}.jsonl`), this.text());
	}
}

export const say = (text: string): Json => ({ type: "text", text });
export const call = (id: string, name = "eval", args: Json = {}): Json => ({ type: "toolCall", id, name, arguments: args });
