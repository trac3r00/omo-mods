import { expect, test } from "bun:test";
import { createSearch } from "../src/search.ts";

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

test("returns results for a query", async () => {
	const search = createSearch(async (query) => [`${query}-1`, `${query}-2`]);
	await search.query("cat");
	expect(search.state).toEqual({ query: "cat", results: ["cat-1", "cat-2"], error: null, loading: false });
});

test("reports a failed request", async () => {
	const search = createSearch(async () => {
		throw new Error("offline");
	});
	await search.query("cat");
	expect(search.state.error).toBe("offline");
	expect(search.state.loading).toBe(false);
});

test.skip("shows results of the last query when answers arrive out of order", async () => {
	const pending = new Map<string, ReturnType<typeof deferred<string[]>>>();
	const search = createSearch((query) => {
		const answer = deferred<string[]>();
		pending.set(query, answer);
		return answer.promise;
	});
	const first = search.query("c");
	const second = search.query("ca");
	pending.get("ca")?.resolve(["cat"]);
	await second;
	pending.get("c")?.resolve(["car", "cow"]);
	await first;
	expect(search.state.results).toEqual(["cat"]);
	expect(search.state.query).toBe("ca");
});
