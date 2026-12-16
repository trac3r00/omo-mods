import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AssistantMessageEvent } from "@earendil-works/pi-ai";
import { errorText } from "../../shared/data.ts";
import { type ChatRequest, collectCompletion, encodeStream, parseChatRequest } from "./openai.ts";

export type Responder = (request: ChatRequest, signal: AbortSignal) => AsyncIterable<AssistantMessageEvent>;

export interface ProviderServer {
	port: number;
	close(): Promise<void>;
}

const MAX_BODY = 64 * 1024 * 1024;

function send(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
	res.end(JSON.stringify(body));
}

function authorized(header: string | undefined, token: string): boolean {
	const given = Buffer.from((header ?? "").replace(/^Bearer\s+/i, ""));
	const expected = Buffer.from(token);
	return given.length === expected.length && timingSafeEqual(given, expected);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req) {
		size += (chunk as Buffer).length;
		if (size > MAX_BODY) throw new Error("request body too large");
		chunks.push(chunk as Buffer);
	}
	return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/**
 * The OpenAI-compatible endpoint Aside's "omo" provider points at. Loopback only, a Host check
 * against DNS rebinding, and the provider's API key (a per-install secret) on every request.
 */
export async function startProviderServer(options: {
	port: number;
	token: string;
	respond: Responder;
	modelId?: () => string;
	onRequest?: (body: unknown) => void;
	admit?: (request: ChatRequest) => { status: number; message: string } | undefined;
}): Promise<ProviderServer> {
	const { token } = options;
	let port = options.port;
	const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
		const host = req.headers.host ?? "";
		if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(res, 403, { error: { message: "bad host" } });
		if (!authorized(req.headers.authorization, token)) return send(res, 401, { error: { message: "invalid api key" } });
		const path = new URL(req.url ?? "/", `http://${host}`).pathname;
		if (req.method === "GET" && path === "/v1/models") return send(res, 200, { object: "list", data: [{ id: options.modelId?.() ?? "omo", object: "model", created: 0, owned_by: "omo" }] });
		if (req.method !== "POST" || path !== "/v1/chat/completions") return send(res, 404, { error: { message: "not found" } });
		let request: ChatRequest;
		try {
			const body = await readBody(req);
			options.onRequest?.(body);
			request = parseChatRequest(body);
		} catch (error) {
			return send(res, 400, { error: { message: errorText(error), type: "invalid_request_error" } });
		}
		const refusal = options.admit?.(request);
		if (refusal) return send(res, refusal.status, { error: { message: refusal.message, type: "unavailable" } });
		const abort = new AbortController();
		res.on("close", () => {
			if (!res.writableFinished) abort.abort();
		});
		const events = options.respond(request, abort.signal);
		if (!request.stream) {
			try {
				return send(res, 200, await collectCompletion(events, request.model));
			} catch (error) {
				return send(res, 502, { error: { message: errorText(error), type: "server_error" } });
			}
		}
		res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
		for await (const line of encodeStream(events, request.model)) {
			if (abort.signal.aborted) break;
			res.write(line);
		}
		res.end();
	};
	const server = createServer((req, res) => {
		handle(req, res).catch((error: unknown) => {
			if (!res.headersSent) send(res, 500, { error: { message: errorText(error), type: "server_error" } });
			else res.end();
		});
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", () => {
			server.off("error", reject);
			const address = server.address();
			if (typeof address === "object" && address) port = address.port;
			resolve();
		});
	});
	return {
		port,
		close: () =>
			new Promise<void>((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			}),
	};
}
