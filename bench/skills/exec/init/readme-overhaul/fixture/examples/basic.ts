// Runs offline: a stand-in fetch fails twice with 503, then answers.
import { fetchWithRetry } from "../src/index.ts";

let calls = 0;
const flaky = async (): Promise<Response> => (++calls < 3 ? new Response("busy", { status: 503 }) : Response.json({ items: [1, 2, 3] }));

const response = await fetchWithRetry("https://api.example.com/items", undefined, { fetch: flaky, baseMs: 10 });
console.log(`status ${response.status} after ${calls} attempts:`, await response.json());
