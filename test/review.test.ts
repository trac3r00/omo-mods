import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../src/hub/hub.ts";
import { assertReviewDocumentUnchanged, loadReviewDocument, ReviewDocumentError } from "../src/modules/review/document.ts";
import reviewModule, { type ReviewCommandContext, type ReviewExtensionApi } from "../src/modules/review/index.ts";
import { startReviewServer, type ReviewComment, type RunningReview } from "../src/modules/review/server.ts";

const directories: string[] = [];
const servers: RunningReview[] = [];
const shutdownHandlers: Array<() => Promise<void>> = [];

afterEach(async () => {
	for (const handler of shutdownHandlers.splice(0)) await handler();
	for (const server of servers.splice(0)) await server.close();
	for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function tempDir(): string {
	const directory = mkdtempSync(join(tmpdir(), "omo-ext-review-"));
	directories.push(directory);
	return directory;
}

function markdownFile(root: string, file = "notes.md", content = "# Review\n\nSelect **exact text** here.\n"): string {
	const path = join(root, file);
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, content);
	return path;
}

function startServer(document: ReturnType<typeof loadReviewDocument>, options: {
	readonly sessionIsCurrent?: () => boolean;
	readonly submit?: (comments: readonly ReviewComment[]) => void | Promise<void>;
} = {}): Promise<RunningReview> {
	const server = startReviewServer({
		document,
		sessionIsCurrent: options.sessionIsCurrent ?? (() => true),
		submit: options.submit ?? (() => undefined),
	});
	return server.then((running) => {
		servers.push(running);
		return running;
	});
}

function tokenFrom(review: RunningReview): string {
	const token = new URLSearchParams(new URL(review.url).hash.slice(1)).get("t");
	if (!token) throw new Error("review link omitted its fragment token");
	return token;
}

function apiUrl(review: RunningReview, path: string): URL {
	return new URL(path, review.url);
}

async function sendComments(review: RunningReview, comments: readonly ReviewComment[], token = tokenFrom(review)): Promise<Response> {
	return fetch(apiUrl(review, "/api/send"), {
		method: "POST",
		headers: { "content-type": "application/json", "x-review-token": token },
		body: JSON.stringify({ comments }),
	});
}

function errorCode(action: () => unknown): string | undefined {
	try {
		action();
		return undefined;
	} catch (error) {
		if (error instanceof ReviewDocumentError) return error.code;
		throw error;
	}
}

describe("review document boundary", () => {
	test("renders Markdown while retaining the exact source snapshot", () => {
		const root = tempDir();
		markdownFile(root);

		const document = loadReviewDocument(root, "notes.md");

		expect(document.path).toBe("notes.md");
		expect(document.kind).toBe("markdown");
		expect(document.source).toBe("# Review\n\nSelect **exact text** here.\n");
		expect(document.rendered).toContain("<strong>exact text</strong>");
		expect(document.sha256).toMatch(/^[a-f0-9]{64}$/);
	});

	test("keeps HTML source unchanged for an isolated preview", () => {
		const root = tempDir();
		const html = "<!doctype html><html><head><title>Page</title></head><body><h1>Review</h1></body></html>";
		markdownFile(root, "page.html", html);

		const document = loadReviewDocument(root, "page.html");

		expect(document.kind).toBe("html");
		expect(document.rendered).toBe(html);
	});

	test("rejects a symlink whose canonical target leaves the project", () => {
		const root = tempDir();
		const outside = tempDir();
		const outsideFile = markdownFile(outside);
		symlinkSync(outsideFile, join(root, "linked.md"));

		expect(errorCode(() => loadReviewDocument(root, "linked.md"))).toBe("outside-project");
	});

	test("rejects non-documents, missing paths, and oversized files", () => {
		const root = tempDir();
		markdownFile(root, "code.ts", "export const value = 1;");
		markdownFile(root, "large.md", "x".repeat(1_048_577));

		expect(errorCode(() => loadReviewDocument(root, ""))).toBe("missing-path");
		expect(errorCode(() => loadReviewDocument(root, "missing.md"))).toBe("not-found");
		expect(errorCode(() => loadReviewDocument(root, "code.ts"))).toBe("unsupported-file");
		expect(errorCode(() => loadReviewDocument(root, "large.md"))).toBe("too-large");
	});

	test("detects a changed file before delivery", () => {
		const root = tempDir();
		const path = markdownFile(root);
		const document = loadReviewDocument(root, "notes.md");
		writeFileSync(path, "# Changed\n");

		expect(errorCode(() => assertReviewDocumentUnchanged(document))).toBe("changed");
	});
});

describe("authenticated local review server", () => {
	test("serves the document only with the fragment token and applies script isolation", async () => {
		const root = tempDir();
		markdownFile(root);
		const review = await startServer(loadReviewDocument(root, "notes.md"));

		const page = await fetch(review.url);
		const html = await page.text();
		expect(page.status).toBe(200);
		expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
		expect(html).toContain('sandbox="allow-same-origin"');
		expect(html).not.toContain("sandbox=\"allow-scripts");

		const denied = await fetch(apiUrl(review, "/api/document"));
		expect(denied.status).toBe(401);
		const document = await fetch(apiUrl(review, "/api/document"), { headers: { "x-review-token": tokenFrom(review) } });
		expect(document.status).toBe(200);
		expect(await document.json()).toMatchObject({ path: "notes.md", kind: "markdown" });
	});

	test("delivers multiple exact comments once and refuses a repeat", async () => {
		const root = tempDir();
		markdownFile(root);
		const sent: ReviewComment[][] = [];
		const review = await startServer(loadReviewDocument(root, "notes.md"), {
			submit: (comments) => { sent.push([...comments]); },
		});
		const comments = [
			{ quote: " exact\nselection ", comment: "Keep the trailing space and newline." },
			{ quote: "second selection", comment: "Check this separately." },
		] as const;

		const first = await sendComments(review, comments);
		const duplicate = await sendComments(review, comments);

		expect(first.status).toBe(200);
		expect(await first.json()).toEqual({ delivered: true, comments: 2 });
		expect(duplicate.status).toBe(409);
		expect(sent).toEqual([[...comments]]);
	});

	test("rejects changed document and inactive session without delivering", async () => {
		const root = tempDir();
		const path = markdownFile(root);
		let sessionCurrent = true;
		const sent: ReviewComment[][] = [];
		const review = await startServer(loadReviewDocument(root, "notes.md"), {
			sessionIsCurrent: () => sessionCurrent,
			submit: (comments) => { sent.push([...comments]); },
		});
		const comments = [{ quote: "exact text", comment: "A note." }];

		sessionCurrent = false;
		expect((await sendComments(review, comments)).status).toBe(409);
		sessionCurrent = true;
		writeFileSync(path, "# Replaced\n");
		expect((await sendComments(review, comments)).status).toBe(409);
		expect(sent).toEqual([]);
	});

	test("locks the send after a failed host call", async () => {
		const root = tempDir();
		markdownFile(root);
		let attempts = 0;
		const review = await startServer(loadReviewDocument(root, "notes.md"), {
			submit: () => {
				attempts++;
				throw new Error("host unavailable");
			},
		});
		const comments = [{ quote: "exact text", comment: "A note." }];

		expect((await sendComments(review, comments)).status).toBe(500);
		expect((await sendComments(review, comments)).status).toBe(409);
		expect(attempts).toBe(1);
	});

	test("rejects malformed comment batches without attempting delivery", async () => {
		const root = tempDir();
		markdownFile(root);
		let attempts = 0;
		const review = await startServer(loadReviewDocument(root, "notes.md"), {
			submit: () => { attempts++; },
		});

		const response = await fetch(apiUrl(review, "/api/send"), {
			method: "POST",
			headers: { "content-type": "application/json", "x-review-token": tokenFrom(review) },
			body: JSON.stringify({ comments: [{ quote: " ", comment: "No anchor" }] }),
		});

		expect(response.status).toBe(400);
		expect(attempts).toBe(0);
	});
});

describe("review command", () => {
	test("opens an authenticated page and sends one batch through the captured session", async () => {
		const root = tempDir();
		markdownFile(root);
		const commands = new Map<string, Parameters<ReviewExtensionApi["registerCommand"]>[1]>();
		const sent: Array<{ readonly text: string; readonly deliverAs?: "followUp" }> = [];
		const notices: string[] = [];
		let shutdown: (() => Promise<void>) | undefined;
		const originalOpenSetting = process.env.OMO_EXTENSION_NO_OPEN;
		process.env.OMO_EXTENSION_NO_OPEN = "1";
		const pi: ReviewExtensionApi = {
			registerCommand: (name, options) => commands.set(name, options),
			on: (_event, handler) => { shutdown = handler; },
			sendUserMessage: (text, options) => sent.push({ text, ...(options?.deliverAs ? { deliverAs: options.deliverAs } : {}) }),
		};
		const hub = new Hub(0);
		reviewModule(pi, hub);
		let sessionId = "session-a";
		const context: ReviewCommandContext = {
			cwd: root,
			sessionManager: {
				getSessionId: () => sessionId,
				getSessionFile: () => join(root, "session-a.jsonl"),
				getCwd: () => root,
			},
			ui: { notify: (message) => notices.push(message) },
			isIdle: () => false,
		};

		try {
			const command = commands.get("review");
			if (!command) throw new Error("review command was not registered");
			await command.handler("notes.md", context);
			const notice = notices.find((message) => message.startsWith("Review opened for "));
			const url = notice?.slice(notice.lastIndexOf(": ") + 2);
			if (!url) throw new Error("review command did not report its local URL");
			const review = { url, close: async () => undefined };
			const deniedState = await fetch(apiUrl(review, "/api/document"));
			const authenticatedState = await fetch(apiUrl(review, "/api/document"), { headers: { "x-review-token": tokenFrom(review) } });
			expect(deniedState.status).toBe(401);
			expect(authenticatedState.status).toBe(200);
			expect(await authenticatedState.json()).toMatchObject({ path: "notes.md", kind: "markdown" });
			const comments = [{ quote: "exact\nselection", comment: "Please keep the newline." }];

			expect((await sendComments(review, comments)).status).toBe(200);
			expect(sent).toHaveLength(1);
			expect(sent[0]?.deliverAs).toBe("followUp");
			expect(sent[0]?.text.endsWith(JSON.stringify({ comments }, null, 2))).toBe(true);
		} finally {
			await shutdown?.();
			if (originalOpenSetting === undefined) delete process.env.OMO_EXTENSION_NO_OPEN;
			else process.env.OMO_EXTENSION_NO_OPEN = originalOpenSetting;
		}
	});

	test("refuses delivery after the originating session changes", async () => {
		const root = tempDir();
		markdownFile(root);
		const commands = new Map<string, Parameters<ReviewExtensionApi["registerCommand"]>[1]>();
		const notices: string[] = [];
		const sent: string[] = [];
		let shutdown: (() => Promise<void>) | undefined;
		const originalOpenSetting = process.env.OMO_EXTENSION_NO_OPEN;
		process.env.OMO_EXTENSION_NO_OPEN = "1";
		const pi: ReviewExtensionApi = {
			registerCommand: (name, options) => commands.set(name, options),
			on: (_event, handler) => { shutdown = handler; },
			sendUserMessage: (text) => sent.push(text),
		};
		reviewModule(pi, new Hub(0));
		let sessionId = "session-a";
		const context: ReviewCommandContext = {
			cwd: root,
			sessionManager: {
				getSessionId: () => sessionId,
				getSessionFile: () => join(root, `${sessionId}.jsonl`),
				getCwd: () => root,
			},
			ui: { notify: (message) => notices.push(message) },
			isIdle: () => true,
		};

		try {
			const command = commands.get("review");
			if (!command) throw new Error("review command was not registered");
			await command.handler("notes.md", context);
			const notice = notices.find((message) => message.startsWith("Review opened for "));
			const url = notice?.slice(notice.lastIndexOf(": ") + 2);
			if (!url) throw new Error("review command did not report its local URL");
			const review = { url, close: async () => undefined };
			sessionId = "session-b";

			expect((await sendComments(review, [{ quote: "exact text", comment: "A note." }])).status).toBe(409);
			expect(sent).toEqual([]);
		} finally {
			await shutdown?.();
			if (originalOpenSetting === undefined) delete process.env.OMO_EXTENSION_NO_OPEN;
			else process.env.OMO_EXTENSION_NO_OPEN = originalOpenSetting;
		}
	});
});
