import { expect, test } from "bun:test";
import { newestChangelogVersion } from "./lib/checks.ts";

test("reads the version of the newest changelog entry", () => {
	expect(newestChangelogVersion("# Changelog\n\n## 2.3.0 - 2026-11-28\n\n## 2.2.0 - 2026-09-14\n")).toBe("2.3.0");
	expect(newestChangelogVersion("# Changelog\n")).toBeNull();
});
