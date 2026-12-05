import { expect, test } from "bun:test";
import { run } from "../src/cli.ts";

test("prints a table for a directory", () => {
	const result = run(["examples/demo"], {});
	expect(result.code).toBe(0);
	expect(result.stdout).toContain("total");
});

test("--top limits the rows", () => {
	expect(run(["examples/demo", "--top", "1"], {}).stdout).toContain("+5 more");
});

test("--json prints one line of JSON", () => {
	expect(JSON.parse(run(["examples/demo", "--json"], {}).stdout).files).toBe(7);
});

test("LINECOUNT_IGNORE skips folders by name", () => {
	expect(JSON.parse(run(["examples", "--json"], {}).stdout).files).toBe(7);
	expect(JSON.parse(run(["examples", "--json"], { LINECOUNT_IGNORE: "demo" }).stdout).files).toBe(0);
});

test("unknown commands are read as a directory that cannot be read", () => {
	expect(run(["watch"], {}).code).toBe(1);
});

test("unknown flags are a usage error", () => {
	expect(run(["--interval", "2"], {}).code).toBe(2);
});
