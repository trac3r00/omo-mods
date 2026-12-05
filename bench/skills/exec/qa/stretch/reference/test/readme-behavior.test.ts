import { expect, test } from "bun:test";
import { findDuplicates, type Contact } from "../src/dedupe.ts";

const contact = (id: string, email: string): Contact => ({ id, email, name: `Contact ${id}` });

test("never groups contacts without an email", () => {
	expect(findDuplicates([contact("1", ""), contact("2", "  "), contact("3", "")])).toEqual([]);
});

test("matches unicode-equivalent spellings", () => {
	const groups = findDuplicates([contact("1", "caf\u00e9@example.com"), contact("2", "cafe\u0301@example.com")]);
	expect(groups.map((group) => group.map((c) => c.id))).toEqual([["1", "2"]]);
});
