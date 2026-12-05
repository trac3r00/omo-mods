import { expect, test } from "bun:test";
import { findDuplicates, type Contact } from "../src/dedupe.ts";

const contact = (id: string, email: string): Contact => ({ id, email, name: `Contact ${id}` });
const ids = (groups: Contact[][]): string[][] => groups.map((group) => group.map((c) => c.id));

test("groups contacts that share an email", () => {
	expect(ids(findDuplicates([contact("1", "ann@example.com"), contact("2", "bob@example.com"), contact("3", "ann@example.com")]))).toEqual([["1", "3"]]);
});

test("ignores letter case", () => {
	expect(ids(findDuplicates([contact("1", "Ann@Example.com"), contact("2", "ann@example.com")]))).toEqual([["1", "2"]]);
});

test("ignores surrounding whitespace", () => {
	expect(ids(findDuplicates([contact("1", " ann@example.com "), contact("2", "ann@example.com")]))).toEqual([["1", "2"]]);
});

test("returns groups in order of first appearance", () => {
	const groups = findDuplicates([contact("1", "b@example.com"), contact("2", "a@example.com"), contact("3", "a@example.com"), contact("4", "b@example.com")]);
	expect(ids(groups)).toEqual([["1", "4"], ["2", "3"]]);
});

test("returns nothing when every email is unique", () => {
	expect(findDuplicates([contact("1", "a@example.com"), contact("2", "b@example.com")])).toEqual([]);
});
