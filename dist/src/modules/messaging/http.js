import { MessagingError } from "./types.js";
import { json } from "./parse.js";
export class Http {
    base;
    authorization;
    fetcher;
    constructor(base, authorization, fetcher = fetch) {
        this.base = base;
        this.authorization = authorization;
        this.fetcher = fetcher;
    }
    async request(request) {
        const url = new URL(request.path, this.base);
        for (const [key, value] of Object.entries(request.query ?? {}))
            url.searchParams.set(key, value);
        let response;
        try {
            // Match the repo's native HTTP seam, with a deadline and no automatic POST retries.
            response = await this.fetcher(url.href, {
                method: request.body ? "POST" : "GET",
                headers: { Authorization: this.authorization, "Content-Type": "application/json", "User-Agent": "omo-extension messaging" },
                ...(request.body ? { body: JSON.stringify(request.body) } : {}),
                signal: AbortSignal.timeout(15_000),
                redirect: "error",
            });
            if (!response.ok) {
                throw new MessagingError(`http_${response.status}`, `Messaging API returned HTTP ${response.status}. Check token scopes, channel access, or rate limits; no retry was made.`);
            }
            return json(await response.text());
        }
        catch (error) {
            if (error instanceof MessagingError)
                throw error;
            // Never surface a fetch implementation's error: it may contain Authorization.
            throw new MessagingError("transport", "Messaging request failed or timed out. If sending, check the chat before drafting again; delivery may have occurred.");
        }
    }
}
