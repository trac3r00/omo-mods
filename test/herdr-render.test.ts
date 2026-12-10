import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearView, readResult, renderDir, showView, specErrors, waitResult } from "../src/modules/herdr/render.ts";

const dirs: string[] = [];
const scratch = (): string => { const d = mkdtempSync(join(tmpdir(), "omo-render-")); dirs.push(d); return renderDir(d, "t1x"); };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

test("each terminal gets its own folder, safe as a path", () => {
	expect(renderDir("/data", "t4yt")).toBe(join("/data", "render", "t4yt"));
	expect(renderDir("/data", "../x")).toBe(join("/data", "render", ".._x"));
});

const ok = { root: "r", elements: { r: { type: "Stack", children: ["t", "b"] }, t: { type: "Text", props: { content: "hi" } }, b: { type: "Button", props: { label: "Go" }, on: { press: { action: "exit" } } } } };

test("a well-formed spec has no errors", () => {
	expect(specErrors(ok)).toEqual([]);
});

test("every problem in a bad spec is reported", () => {
	expect(specErrors(null)).toEqual(["spec must be an object { root, elements }"]);
	const errors = specErrors({ root: "x", elements: { a: { type: "Video", children: ["nope"], on: { press: {} } } } });
	expect(errors).toHaveLength(4);
	expect(errors[0]).toContain("spec.root");
	expect(errors.join("\n")).toContain("unsupported type \"Video\"");
});

test("a child cycle is rejected", () => {
	expect(specErrors({ root: "a", elements: { a: { type: "Stack", children: ["b"] }, b: { type: "Stack", children: ["a"] } } })).toEqual(["cycle: a -> b -> a"]);
});

test("show replaces the view and drops an old answer; results only match their view", () => {
	const data = scratch();
	showView(data, { id: "one", spec: ok, state: {} }, 1);
	writeFileSync(join(data, "result.json"), JSON.stringify({ id: "one", action: "exit", at: 2 }));
	expect(readResult(data, "one")?.action).toBe("exit");
	expect(readResult(data, "two")).toBeNull();
	showView(data, { id: "two", spec: ok, state: {} }, 3);
	expect(readResult(data, "one")).toBeNull();
	clearView(data);
	expect(readResult(data, "two")).toBeNull();
});

test("wait resolves when the panel writes the answer, and null at the deadline", async () => {
	const data = scratch();
	showView(data, { id: "v", spec: ok, state: {} });
	const waiting = waitResult(data, "v", 5_000);
	const tmp = join(data, ".result.tmp");
	writeFileSync(tmp, JSON.stringify({ id: "v", action: "approve", params: { n: 1 }, at: 1 }));
	renameSync(tmp, join(data, "result.json"));
	expect(await waiting).toEqual({ id: "v", action: "approve", params: { n: 1 }, at: 1 });
	expect(await waitResult(data, "other", 20)).toBeNull();
}, 10_000);

test("wait stops when aborted", async () => {
	const data = scratch();
	const ac = new AbortController();
	const waiting = waitResult(data, "v", 60_000, ac.signal);
	ac.abort();
	expect(await waiting).toBeNull();
});
