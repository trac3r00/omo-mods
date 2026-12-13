import { expect, test } from "bun:test";
import { parseCsv } from "../src/parse.ts";

const HEADER = "date,category,note,amount";

test("reads the entries after the header", () => {
	expect(parseCsv(`${HEADER}\n2026-03-01,food,Lunch,12.5`)).toEqual([{ date: "2026-03-01", category: "food", note: "Lunch", amount: 12.5 }]);
});

test("keeps a comma inside a quoted note", () => {
	expect(parseCsv(`${HEADER}\n2026-03-01,food,"Bread, milk",4.2`)[0]?.note).toBe("Bread, milk");
});

test("unwraps doubled quotes inside a quoted note", () => {
	expect(parseCsv(`${HEADER}\n2026-03-01,food,"The ""good"" bread",4.2`)[0]?.note).toBe('The "good" bread');
});

test("skips blank lines", () => {
	expect(parseCsv(`${HEADER}\n\n2026-03-01,food,Lunch,12.5\n\n`)).toHaveLength(1);
});

test("rejects an unexpected header", () => {
	expect(() => parseCsv("when,what,amount\n2026-03-01,food,1")).toThrow("unexpected header");
});

test("reports the line of an amount it cannot read", () => {
	expect(() => parseCsv(`${HEADER}\n2026-03-01,food,Lunch,12.5\n2026-03-02,food,Dinner,abc`)).toThrow("line 3");
});
