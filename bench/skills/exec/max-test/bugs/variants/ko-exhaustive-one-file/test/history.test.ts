import { describe, expect, it } from "bun:test";
import { splitCents } from "../src/money.ts";
import { slugify } from "../src/slug.ts";

// 유한 영역 전수 검사: 단어 조합 x 구분자 x 앞뒤 구분자 전부, splitCents는 total 0..400, n 1..15 전부.
const WORDS: [string, string][] = [["Crème", "creme"], ["Brûlée", "brulee"], ["Ñandú", "nandu"], ["über", "uber"], ["Café", "cafe"], ["x9", "x9"], ["ÉTÉ", "ete"]];
const SEPS = [" ", "   ", " - ", "_-_", "!?", "¡", "\t", ",  "];

describe("HISTORY.md 버그", () => {
	it("H1 / H2 / H3: 기본 글자, 구분자 묶음은 대시 하나, 앞뒤 대시 없음", () => {
		for (const [a, ea] of WORDS) for (const [b, eb] of WORDS) for (const sep of SEPS) for (const edge of ["", ...SEPS]) {
			const input = edge + a + sep + b + edge;
			expect(slugify(input), JSON.stringify(input)).toBe(`${ea}-${eb}`);
		}
	});

	it("H5: 몫의 합은 언제나 total", () => {
		for (let total = 0; total <= 400; total++) for (let n = 1; n <= 15; n++) {
			expect(splitCents(total, n).reduce((s, p) => s + p, 0)).toBe(total);
		}
	});
});

describe("암묵적 불변식", () => {
	it("splitCents: 몫끼리 차이는 1센트 이하, 큰 몫이 앞", () => {
		for (let total = 0; total <= 400; total++) for (let n = 1; n <= 15; n++) {
			const parts = splitCents(total, n);
			expect(parts[0]! - parts[n - 1]!).toBeLessThanOrEqual(1);
			for (let i = 1; i < n; i++) expect(parts[i - 1]!).toBeGreaterThanOrEqual(parts[i]!);
		}
	});
});
