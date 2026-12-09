import { expect, test } from "bun:test";
import { badSubjects } from "../scripts/commit-messages.ts";

test("commit subjects follow type(scope): summary", () => {
	expect(badSubjects(["feat(herdr): Web tab", "fix: restore the tree", "chore(release): 0.8.1", "build!: drop node 22", "Merge pull request #61 from x/y"])).toEqual([]);
	expect(badSubjects(["Feat: capital type", "fix(herdr) missing colon", "wip", "update stuff", "feat(): empty scope", "feat: "])).toEqual(["Feat: capital type", "fix(herdr) missing colon", "wip", "update stuff", "feat(): empty scope", "feat: "]);
});
