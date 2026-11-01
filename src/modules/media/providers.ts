import { decodeImage, MediaError, record, type MediaImage } from "./core.ts";

export type MediaProvider = "codex" | "grok" | "openai";
export type MediaFetch = (url: string, init: RequestInit) => Promise<Response>;
export type GenerationRequest = {
	readonly provider: MediaProvider;
	readonly prompt: string;
	readonly model: string;
	readonly responsesModel: string;
	readonly apiKey: string;
	readonly headers?: Readonly<Record<string, string | null>>;
	readonly signal: AbortSignal;
};

const MAX_RESPONSE = 48 * 1024 * 1024;

function accountId(token: string): string | undefined {
	const payload = token.split(".")[1];
	if (!payload) return undefined;
	try {
		const value: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
		const claim = record(value) ? value["https://api.openai.com/auth"] : undefined;
		return record(claim) && typeof claim.chatgpt_account_id === "string" ? claim.chatgpt_account_id : undefined;
	} catch (error) {
		if (error instanceof SyntaxError) return undefined;
		throw error;
	}
}

async function responseText(response: Response, signal: AbortSignal): Promise<string> {
	if (!response.body) throw new MediaError("provider", "Provider returned an empty response.");
	const reader = response.body.getReader();
	const parts: Uint8Array[] = [];
	let size = 0;
	const abort = (): void => { void reader.cancel(signal.reason); };
	signal.addEventListener("abort", abort, { once: true });
	try {
		for (;;) {
			signal.throwIfAborted();
			const chunk = await reader.read();
			signal.throwIfAborted();
			if (chunk.done) break;
			size += chunk.value.byteLength;
			if (size > MAX_RESPONSE) throw new MediaError("limit", "Image response exceeded 48 MiB.");
			parts.push(chunk.value);
		}
		return Buffer.concat(parts).toString("utf8");
	} finally {
		signal.removeEventListener("abort", abort);
		await reader.cancel();
		reader.releaseLock();
	}
}

function json(body: string): unknown {
	try {
		return JSON.parse(body);
	} catch (error) {
		if (error instanceof SyntaxError) throw new MediaError("provider", "Provider returned malformed JSON.");
		throw error;
	}
}

function imageItems(items: unknown): readonly MediaImage[] {
	if (!Array.isArray(items)) return [];
	const results: MediaImage[] = [];
	for (const item of items) {
		if (!record(item) || item.type !== "image_generation_call") continue;
		if (item.status !== undefined && item.status !== "completed") throw new MediaError("provider", "Codex image generation call did not complete.");
		results.push(decodeImage(item.result));
	}
	if (results.length > 4) throw new MediaError("limit", "Codex returned more than four images.");
	return results;
}

/** Terminal snapshots take precedence over output_item.done; partial images are never final. */
export function parseCodexImages(body: string): readonly MediaImage[] {
	const streamed: unknown[] = [];
	let count = 0;
	for (const frame of body.replace(/\r\n?/g, "\n").split("\n\n")) {
		const data = frame.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).replace(/^ /, "")).join("\n").trim();
		if (!data || data === "[DONE]") continue;
		if (++count > 512) throw new MediaError("limit", "Codex image stream exceeded 512 events.");
		const event = json(data);
		if (!record(event) || typeof event.type !== "string") throw new MediaError("provider", "Malformed Codex stream event.");
		switch (event.type) {
			case "error":
			case "response.failed":
			case "response.incomplete":
				throw new MediaError("provider", `Codex image generation failed (${event.type}); check account entitlement, quota, and selected model. No paid fallback was attempted.`);
			case "response.output_item.done":
				streamed.push(event.item);
				break;
			case "response.completed": {
				if (!record(event.response)) throw new MediaError("provider", "Missing terminal Codex response.");
				if (event.response.status !== undefined && event.response.status !== "completed") throw new MediaError("provider", "Codex terminal response was not completed.");
				const final = Array.isArray(event.response.output) ? event.response.output : [];
				const source = final.some((item) => record(item) && item.type === "image_generation_call") ? final : streamed;
				const results = imageItems(source);
				if (!results.length) throw new MediaError("provider", "Codex completed without an image (possibly a refusal or unavailable image tool). Try a supported responses_model; no paid fallback was attempted.");
				return results;
			}
			default:
				break;
		}
	}
	throw new MediaError("provider", "Codex stream closed before response.completed; no image was saved.");
}

export function parseApiImages(body: string): readonly MediaImage[] {
	const value = json(body);
	if (!record(value) || !Array.isArray(value.data) || value.data.length !== 1) throw new MediaError("provider", "Expected exactly one image in provider data.");
	return value.data.map((item: unknown) => {
		if (!record(item)) throw new MediaError("provider", "Malformed provider image entry.");
		// Request base64 explicitly: never fetch arbitrary provider-returned URLs.
		return decodeImage(item.b64_json);
	});
}

export async function generateImages(request: GenerationRequest, fetcher: MediaFetch = fetch): Promise<readonly MediaImage[]> {
	request.signal.throwIfAborted();
	const headers = new Headers();
	for (const [key, value] of Object.entries(request.headers ?? {})) if (value !== null) headers.set(key, value);
	headers.set("Authorization", `Bearer ${request.apiKey}`);
	headers.set("Content-Type", "application/json");
	let url: string;
	let body: Record<string, unknown>;
	switch (request.provider) {
		case "codex":
			url = "https://chatgpt.com/backend-api/codex/responses";
			{
				const account = accountId(request.apiKey);
				if (account) headers.set("chatgpt-account-id", account);
			}
			headers.set("originator", "codex_cli_rs");
			headers.set("Accept", "text/event-stream");
			headers.set("OpenAI-Beta", "responses=experimental");
			body = {
				model: request.responsesModel,
				instructions: "You are an image generation assistant.",
				input: [{ role: "user", content: [{ type: "input_text", text: request.prompt }] }],
				tools: [{ type: "image_generation", model: request.model, size: "1024x1024", output_format: "png" }],
				tool_choice: { type: "image_generation" }, store: false, stream: true,
			};
			break;
		case "grok":
			url = "https://api.x.ai/v1/images/generations";
			body = { model: request.model, prompt: request.prompt, n: 1, response_format: "b64_json" };
			break;
		case "openai":
			url = "https://api.openai.com/v1/images/generations";
			body = { model: request.model, prompt: request.prompt, n: 1, size: "1024x1024", output_format: "png" };
			break;
	}
	const response = await fetcher(url, { method: "POST", headers, body: JSON.stringify(body), signal: request.signal, redirect: "error" });
	if (!response.ok) {
		await response.body?.cancel();
		throw new MediaError("provider", `${request.provider} image generation returned HTTP ${response.status}. ${response.status === 401 || response.status === 403 ? "Sign in again and verify image-generation entitlement." : "Check quota and model availability."} No provider fallback was attempted.`);
	}
	const output = await responseText(response, request.signal);
	return request.provider === "codex" ? parseCodexImages(output) : parseApiImages(output);
}
