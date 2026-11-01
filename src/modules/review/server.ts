import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { assertReviewDocumentUnchanged, type ReviewDocument, ReviewDocumentError } from "./document.ts";
import { renderReviewPage } from "./page.ts";

const MAX_BODY_BYTES = 128 * 1024;
const MAX_COMMENTS = 50;
const MAX_QUOTE_LENGTH = 10_000;
const MAX_COMMENT_LENGTH = 20_000;
const REVIEW_TTL_MS = 20 * 60_000;

export interface ReviewComment {
	readonly quote: string;
	readonly comment: string;
}

export interface ReviewServerOptions {
	readonly document: ReviewDocument;
	readonly sessionIsCurrent: () => boolean;
	readonly submit: (comments: readonly ReviewComment[]) => void | Promise<void>;
}

export interface RunningReview {
	readonly url: string;
	close(): Promise<void>;
}

class ReviewHttpError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = "ReviewHttpError";
		this.status = status;
	}
}

function tokenMatches(expected: string, provided: string | undefined): boolean {
	if (!provided) return false;
	const expectedBytes = Buffer.from(expected);
	const providedBytes = Buffer.from(provided);
	return expectedBytes.length === providedBytes.length && timingSafeEqual(expectedBytes, providedBytes);
}

function securityHeaders(type: string, nonce?: string): Record<string, string> {
	const policy = nonce
		? `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src data:; frame-src 'self'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'`
		: "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'";
	return {
		"Content-Type": type,
		"Cache-Control": "no-store",
		"Content-Security-Policy": policy,
		"Cross-Origin-Resource-Policy": "same-origin",
		"Referrer-Policy": "no-referrer",
		"X-Content-Type-Options": "nosniff",
		"X-Frame-Options": "DENY",
	};
}

function send(res: ServerResponse, status: number, body: string, type: string, nonce?: string): void {
	res.writeHead(status, securityHeaders(type, nonce));
	res.end(body);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
	send(res, status, JSON.stringify(body), "application/json; charset=utf-8");
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
	let size = 0;
	const chunks: Buffer[] = [];
	for await (const part of req) {
		const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
		size += chunk.length;
		if (size > MAX_BODY_BYTES) throw new ReviewHttpError(413, "Review comments exceed the request limit.");
		chunks.push(chunk);
	}
	try {
		const payload: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
		return payload;
	} catch (error) {
		if (error instanceof SyntaxError) throw new ReviewHttpError(400, "The review request must contain valid JSON.");
		throw error;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
	return Array.isArray(value);
}

function parseComments(input: unknown): readonly ReviewComment[] {
	if (!isRecord(input) || !isUnknownArray(input.comments)) {
		throw new ReviewHttpError(400, "The review request must contain a comments array.");
	}
	if (input.comments.length === 0 || input.comments.length > MAX_COMMENTS) {
		throw new ReviewHttpError(400, `A review must contain between 1 and ${MAX_COMMENTS} comments.`);
	}
	return input.comments.map((item): ReviewComment => {
		if (
			typeof item !== "object" ||
			item === null ||
			!("quote" in item) ||
			!("comment" in item) ||
			typeof item.quote !== "string" ||
			typeof item.comment !== "string" ||
			!item.quote.trim() ||
			!item.comment.trim() ||
			item.quote.length > MAX_QUOTE_LENGTH ||
			item.comment.length > MAX_COMMENT_LENGTH
		) {
			throw new ReviewHttpError(400, "Each comment needs a selected quote and comment within the size limits.");
		}
		return { quote: item.quote, comment: item.comment };
	});
}

function responseError(error: unknown): { status: number; message: string } {
	if (error instanceof ReviewHttpError) return { status: error.status, message: error.message };
	if (error instanceof ReviewDocumentError) {
		return { status: error.code === "changed" ? 409 : 400, message: error.message };
	}
	if (error instanceof Error) return { status: 500, message: error.message };
	return { status: 500, message: "The review request failed." };
}

function requestToken(req: IncomingMessage): string | undefined {
	const value = req.headers["x-review-token"];
	return typeof value === "string" ? value : undefined;
}

function listen(server: Server): Promise<number> {
	return new Promise((resolve, reject) => {
		const onError = (error: Error): void => {
			server.off("listening", onListening);
			reject(error);
		};
		const onListening = (): void => {
			server.off("error", onError);
			const address = server.address();
			if (typeof address !== "object" || address === null) {
				reject(new Error("The local review server did not report its listening address."));
				return;
			}
			resolve(address.port);
		};
		server.once("error", onError);
		server.once("listening", onListening);
		server.listen(0, "127.0.0.1");
	});
}

export async function startReviewServer(options: ReviewServerOptions): Promise<RunningReview> {
	const token = randomBytes(32).toString("hex");
	let delivery: "open" | "sending" | "sent" | "failed" = "open";
	let closePromise: Promise<void> | undefined;
	let expiry: ReturnType<typeof setTimeout> | undefined;
	let port = 0;
	let running: RunningReview;

	const server = createServer((req, res) => {
		void (async () => {
			const host = req.headers.host ?? "";
			if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
				sendJson(res, 403, { error: "The review server only accepts its local address." });
				return;
			}
			const url = new URL(req.url ?? "/", `http://${host}`);
			if (req.method === "GET" && url.pathname === "/") {
				const nonce = randomBytes(16).toString("hex");
				send(res, 200, renderReviewPage(nonce), "text/html; charset=utf-8", nonce);
				return;
			}
			if (url.pathname !== "/api/document" && url.pathname !== "/api/send") {
				sendJson(res, 404, { error: "No such review route." });
				return;
			}
			if (!tokenMatches(token, requestToken(req))) {
				sendJson(res, 401, { error: "A review token is required." });
				return;
			}
			if (req.method === "GET" && url.pathname === "/api/document") {
				assertReviewDocumentUnchanged(options.document);
				sendJson(res, 200, {
					path: options.document.path,
					kind: options.document.kind,
					rendered: options.document.rendered,
					sha256: options.document.sha256,
				});
				return;
			}
			if (req.method !== "POST" || url.pathname !== "/api/send") {
				sendJson(res, 405, { error: "Method not allowed." });
				return;
			}
			const comments = parseComments(await readJsonBody(req));
			if (delivery !== "open") throw new ReviewHttpError(409, "A send was already attempted for this review.");
			assertReviewDocumentUnchanged(options.document);
			if (!options.sessionIsCurrent()) throw new ReviewHttpError(409, "The originating OmO session is no longer active.");
			delivery = "sending";
			try {
				await options.submit(comments);
				delivery = "sent";
				sendJson(res, 200, { delivered: true, comments: comments.length });
			} catch (error) {
				delivery = "failed";
				if (error instanceof Error) throw new ReviewHttpError(500, `The single send attempt failed: ${error.message}`);
				throw new ReviewHttpError(500, "The single send attempt failed; this review cannot be sent again.");
			}
		})().catch((error: unknown) => {
			if (res.headersSent) {
				res.destroy(error instanceof Error ? error : undefined);
				return;
			}
			const response = responseError(error);
			sendJson(res, response.status, { error: response.message });
		});
	});

	port = await listen(server);
	server.unref();
	running = {
		url: `http://127.0.0.1:${port}/#t=${token}`,
		close: () => {
			if (closePromise) return closePromise;
			if (expiry) clearTimeout(expiry);
			closePromise = new Promise<void>((resolve) => server.close(() => resolve()));
			return closePromise;
		},
	};
	expiry = setTimeout(() => void running.close(), REVIEW_TTL_MS);
	expiry.unref?.();
	return running;
}
