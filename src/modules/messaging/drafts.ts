import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { json, record, text } from "./parse.ts";
import { MessagingError, type Chat, type Service } from "./types.ts";

type Draft = {
	readonly scope: string;
	readonly chat: string;
	readonly text: string;
	readonly state: "staged" | "attempted";
};
function isMissing(error: unknown): boolean {
	return error instanceof Error && "code" in error && error.code === "ENOENT";
}
export function credentialScope(service: Service, token: string): string {
	return `${service}:api:${createHash("sha256").update(token).digest("hex")}`;
}
export class Drafts {
	private readonly root: string;
	constructor(dataDir: string) {
		this.root = join(dataDir, "messaging", "drafts");
	}
	private path(scope: string, chat: string): string {
		return join(this.root, `${createHash("sha256").update(JSON.stringify([scope, chat])).digest("hex")}.json`);
	}
	async lock(): Promise<AsyncDisposable> {
		await mkdir(this.root, { recursive: true, mode: 0o700 });
		const path = join(this.root, ".lock");
		try {
			const handle = await open(path, "wx", 0o600);
			await handle.close();
		} catch (error) {
			if (error instanceof Error && "code" in error && error.code === "EEXIST") {
				throw new MessagingError("busy", `Another messaging command holds ${path}. If its process died, remove that lock manually before retrying.`);
			}
			throw error;
		}
		return { [Symbol.asyncDispose]: () => unlink(path) };
	}
	private async load(scope: string, chat: string): Promise<Draft | undefined> {
		try {
			const handle = await open(this.path(scope, chat), constants.O_RDONLY | constants.O_NOFOLLOW);
			let source: string;
			try {
				const stat = await handle.stat();
				if (process.platform !== "win32" && (stat.mode & 0o077) !== 0) throw new MessagingError("draft_permissions", "Draft file permissions must be 0600. Clear and draft again.");
				source = await readFile(handle, "utf8");
			} finally { await handle.close(); }
			const value = record(json(source));
			const state = value["state"];
			if (state !== "staged" && state !== "attempted") throw new MessagingError("draft", "Invalid draft state. Clear and draft again.");
			return { scope: text(value["scope"]), chat: text(value["chat"]), text: text(value["text"]), state };
		} catch (error) {
			if (isMissing(error)) return undefined;
			throw error;
		}
	}
	private async save(draft: Draft): Promise<void> {
		const path = this.path(draft.scope, draft.chat);
		const temp = `${path}.${randomUUID()}`;
		await using handle = await open(temp, "wx", 0o600);
		await handle.writeFile(JSON.stringify(draft), "utf8");
		await rename(temp, path);
	}
	async stage(scope: string, chat: Chat, content: string): Promise<void> {
		const existing = await this.load(scope, chat.id);
		if (existing && (existing.text !== content || existing.state !== "staged")) {
			throw new MessagingError("draft_exists", "A different draft or an uncertain send exists. Check delivery, then clear before drafting again.");
		}
		await this.save({ scope, chat: chat.id, text: content, state: "staged" });
	}
	async approved(scope: string, chat: string, content: string): Promise<void> {
		const draft = await this.load(scope, chat);
		if (!draft || draft.state !== "staged" || draft.scope !== scope || draft.chat !== chat || draft.text !== content) {
			throw new MessagingError("approval", "Not sent. Use the exact chat ID and exact staged text printed by draft, after explicit user approval.");
		}
	}
	async attempt(scope: string, chat: string, content: string): Promise<void> {
		await this.save({ scope, chat, text: content, state: "attempted" });
	}
	async clear(scope: string, chat: string): Promise<void> {
		try { await unlink(this.path(scope, chat)); }
		catch (error) { if (!isMissing(error)) throw error; }
	}
}
