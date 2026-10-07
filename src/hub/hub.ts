import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { join } from "node:path";
import { isRecord, writeJsonAtomic } from "../modules/usage/util.ts";
import { safeInterval } from "../shared/timers.ts";
import { iconPng, MANIFEST } from "./icon.ts";

export interface HubSection {
	id: string;
	title: string;
	state(): Promise<unknown>;
	/** The hub always passes `context`; secret-bearing actions must treat a missing context like a remote request and refuse. */
	action?(name: string, body: Record<string, unknown>, context?: ActionContext): Promise<unknown>;
	/** Largest action body this section accepts (image attachments need more than the default). */
	maxBody?: number;
	stream?(params: URLSearchParams, emit: (event: string, data: unknown) => void, signal: AbortSignal): void | Promise<void>;
}

export interface ActionContext {
	remote: boolean;
}

export interface RemoteHub {
	url: string;
	close(): Promise<void>;
}

export interface RunningHub {
	url: string;
	port: number;
	close(): Promise<void>;
	/** `hosts` are the exact Host header values to accept; `url` is the address the phone opens. */
	remote(bind: string, port: number, hosts: readonly string[], url: string, login: RemoteAuth): Promise<RemoteHub>;
}

const MAX_BODY = 256 * 1024;
const PAGE_URL = new URL("./page.html", import.meta.url);
const TABS = ["chat", "usage", "skills", "activity", "setup"];

/** Read per request so page edits apply without restarting OmO; each tab ships as its own script file. */
export function renderPage(): string {
	const tabs = TABS.map((tab) => `<script>\n${readFileSync(new URL(`./tabs/${tab}.js`, import.meta.url), "utf8")}</script>`).join("\n");
	return readFileSync(PAGE_URL, "utf8").replace("<!-- omo:tabs -->", tabs);
}

function tokenMatches(expected: string, provided: string | undefined): boolean {
	if (!provided) return false;
	const a = Buffer.from(expected);
	const b = Buffer.from(provided);
	return a.length === b.length && timingSafeEqual(a, b);
}

function send(res: ServerResponse, status: number, body: string, type = "application/json; charset=utf-8"): void {
	res.writeHead(status, {
		"Content-Type": type,
		"Cache-Control": "no-store",
		"X-Content-Type-Options": "nosniff",
		"Referrer-Policy": "no-referrer",
		"Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'",
	});
	res.end(body);
}

async function readBody(req: IncomingMessage, limit = MAX_BODY): Promise<Record<string, unknown>> {
	let size = 0;
	const chunks: Buffer[] = [];
	for await (const chunk of req) {
		size += (chunk as Buffer).length;
		if (size > limit) throw new Error("body too large");
		chunks.push(chunk as Buffer);
	}
	if (chunks.length === 0) return {};
	const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
	return isRecord(parsed) ? parsed : {};
}

function openStream(req: IncomingMessage, res: ServerResponse, start: (emit: (event: string, data: unknown) => void, signal: AbortSignal) => unknown): void {
	res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive", "X-Content-Type-Options": "nosniff" });
	const controller = new AbortController();
	const emit = (event: string, data: unknown): void => {
		if (!controller.signal.aborted) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
	};
	const heartbeat = safeInterval("hub.stream.heartbeat", () => res.write(": keep-alive\n\n"), 15_000);
	const stop = (): void => {
		clearInterval(heartbeat);
		controller.abort();
	};
	req.on("close", stop);
	res.write("retry: 2000\n\n");
	Promise.resolve()
		.then(() => start(emit, controller.signal))
		.catch((error: unknown) => {
			emit("error", { message: error instanceof Error ? error.message : String(error) });
			stop();
			res.end();
		});
}

function listen(server: Server, port: number, host = "127.0.0.1"): Promise<number> {
	return new Promise((resolve, reject) => {
		const onError = (error: Error): void => {
			server.off("listening", onListening);
			reject(error);
		};
		const onListening = (): void => {
			server.off("error", onError);
			const address = server.address();
			resolve(typeof address === "object" && address ? address.port : port);
		};
		server.once("error", onError);
		server.once("listening", onListening);
		server.listen(port, host);
	});
}

function closeServer(server: Server, connections: ReadonlySet<Socket>): Promise<void> {
	return new Promise((resolve) => {
		server.close(() => resolve());
		server.closeAllConnections();
		for (const socket of connections) socket.destroy();
	});
}

export interface RemoteAuth {
	/** Exchanges a passphrase or one-time pairing code for a long-lived device key; undefined when the secret is wrong. */
	login(secret: string, deviceName: string): string | undefined;
	device(token: string): boolean;
}

const LOGIN_WINDOW_MS = 60_000;
const LOGIN_FAILURES = 5;

function createHandler(options: { token: string; sections: () => ReadonlyMap<string, HubSection>; hostAllowed: (host: string) => boolean; login?: RemoteAuth }) {
	const { token } = options;
	const failures = new Map<string, number[]>();
	return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
		try {
			const host = req.headers.host ?? "";
			if (!options.hostAllowed(host)) return send(res, 403, '{"error":"bad host"}');
			const url = new URL(req.url ?? "/", `http://${host}`);
			if (req.method === "GET" && url.pathname === "/") return send(res, 200, renderPage(), "text/html; charset=utf-8");
			if (req.method === "GET" && url.pathname === "/manifest.webmanifest") return send(res, 200, MANIFEST, "application/manifest+json");
			const icon = /^\/(?:icon-(192|512)|apple-touch-icon)\.png$/.exec(url.pathname);
			if (req.method === "GET" && icon) {
				res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" });
				res.end(iconPng(Number(icon[1] ?? 180)));
				return;
			}
			if (req.method === "POST" && url.pathname === "/api/login" && options.login) {
				const ip = req.socket.remoteAddress ?? "?";
				const now = Date.now();
				const recent = (failures.get(ip) ?? []).filter((t) => now - t < LOGIN_WINDOW_MS);
				if (recent.length >= LOGIN_FAILURES) return send(res, 429, '{"error":"too many attempts; wait a minute"}');
				const body = await readBody(req, 4_096);
				const device = typeof body.password === "string" ? options.login.login(body.password, typeof body.device === "string" ? body.device : "phone") : undefined;
				if (device) {
					failures.delete(ip);
					return send(res, 200, JSON.stringify({ token: device }));
				}
				failures.set(ip, [...recent, now]);
				return send(res, 401, '{"error":"wrong passphrase"}');
			}
			const headerToken = req.headers["x-omo-token"] as string | undefined;
			const provided = headerToken ?? url.searchParams.get("token") ?? undefined;
			if (!tokenMatches(token, provided) && !(options.login && provided && options.login.device(provided))) return send(res, 401, '{"error":"token required"}');
			const sections = options.sections();
			if (req.method === "GET" && url.pathname === "/api/sections") {
				return send(res, 200, JSON.stringify([...sections.values()].map((s) => ({ id: s.id, title: s.title }))));
			}
			const stateMatch = /^\/api\/state\/([a-z-]+)$/.exec(url.pathname);
			if (req.method === "GET" && stateMatch?.[1]) {
				const section = sections.get(stateMatch[1]);
				return section ? send(res, 200, JSON.stringify(await section.state())) : send(res, 404, '{"error":"no such section"}');
			}
			const actionMatch = /^\/api\/action\/([a-z-]+)\/([a-z-]+)$/.exec(url.pathname);
			if (req.method === "POST" && actionMatch?.[1] && actionMatch[2]) {
				if (headerToken === undefined) return send(res, 401, '{"error":"header token required for actions"}');
				const section = sections.get(actionMatch[1]);
				if (!section?.action) return send(res, 404, '{"error":"no such action"}');
				return send(res, 200, JSON.stringify(await section.action(actionMatch[2], await readBody(req, section.maxBody), { remote: options.login !== undefined })));
			}
			const streamMatch = /^\/api\/stream\/([a-z-]+)$/.exec(url.pathname);
			if (req.method === "GET" && streamMatch?.[1]) {
				const section = sections.get(streamMatch[1]);
				if (!section?.stream) return send(res, 404, '{"error":"no such stream"}');
				return openStream(req, res, (emit, signal) => section.stream?.(url.searchParams, emit, signal));
			}
			return send(res, 404, '{"error":"not found"}');
		} catch (error) {
			return send(res, 400, JSON.stringify({ error: error instanceof Error ? error.message : "request failed" }));
		}
	};
}

/**
 * Loopback only. The Host header check defeats DNS rebinding, and every data or
 * action route needs the per-launch token, which the page reads from the URL
 * fragment (never sent over the wire as part of a request line). Actions accept
 * the token only as a header, so a cross-site form post can never carry it.
 * The opt-in remote listener adds one route, a rate-limited passphrase login that
 * hands out the same token; everything else goes through the same checks.
 */
export async function startHubServer(options: { port: number; sections: () => ReadonlyMap<string, HubSection>; infoPath: string }): Promise<RunningHub> {
	const token = randomBytes(24).toString("hex");
	let boundPort = options.port;
	const server = createServer(createHandler({ token, sections: options.sections, hostAllowed: (host) => host === `127.0.0.1:${boundPort}` || host === `localhost:${boundPort}` }));
	const connections = new Set<Socket>();
	server.on("connection", (socket) => {
		connections.add(socket);
		socket.once("close", () => connections.delete(socket));
	});
	let lastError: unknown;
	for (let attempt = 0; attempt < 10; attempt++) {
		try {
			boundPort = await listen(server, options.port === 0 ? 0 : options.port + attempt);
			lastError = undefined;
			break;
		} catch (error) {
			lastError = error;
		}
	}
	if (lastError) throw lastError;
	server.unref();
	const url = `http://127.0.0.1:${boundPort}/#t=${token}`;
	writeJsonAtomic(options.infoPath, { port: boundPort, token, pid: process.pid, url });
	return {
		url,
		port: boundPort,
		close: () => closeServer(server, connections),
		async remote(bind: string, port: number, hosts: readonly string[], url: string, login: RemoteAuth): Promise<RemoteHub> {
			const allowed = new Set(hosts);
			const remote = createServer(createHandler({ token, sections: options.sections, hostAllowed: (h) => allowed.has(h), login }));
			const remoteConnections = new Set<Socket>();
			remote.on("connection", (socket) => {
				remoteConnections.add(socket);
				socket.once("close", () => remoteConnections.delete(socket));
			});
			await listen(remote, port, bind);
			remote.unref();
			return { url, close: () => closeServer(remote, remoteConnections) };
		},
	};
}

export class Hub {
	private readonly sections = new Map<string, HubSection>();
	private running: RunningHub | undefined;
	private remote: RemoteHub | undefined;
	private dataDir: string | undefined;
	private readonly port: number;

	constructor(port = Number(process.env.OMO_MODS_PORT ?? 47823)) {
		this.port = port;
	}

	configure(dataDir: string): void {
		this.dataDir ??= dataDir;
	}

	register(section: HubSection): void {
		this.sections.set(section.id, section);
	}

	async open(tab?: string): Promise<string> {
		if (!this.dataDir) throw new Error("hub not configured yet");
		this.running ??= await startHubServer({ port: this.port, sections: () => this.sections, infoPath: join(this.dataDir, "web.json") });
		return tab ? `${this.running.url}&tab=${tab}` : this.running.url;
	}

	async openRemote(bind: string, port: number, hosts: readonly string[], url: string, login: RemoteAuth): Promise<string> {
		await this.open();
		await this.remote?.close();
		this.remote = undefined;
		this.remote = await (this.running as RunningHub).remote(bind, port, hosts, url, login);
		return this.remote.url;
	}

	remoteUrl(): string | undefined {
		return this.remote?.url;
	}

	async closeRemote(): Promise<void> {
		await this.remote?.close();
		this.remote = undefined;
	}

	async close(): Promise<void> {
		await this.closeRemote();
		await this.running?.close();
		this.running = undefined;
	}
}
