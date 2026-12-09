import { describe, expect, it } from "bun:test";
import { 레코드코덱, type Fields } from "./codec.ts";
import { 언이스케이프, 이스케이프 } from "./escaping.ts";

describe("이스케이프 규칙 (README 표)", () => {
	it("제어 문자는 \\x 와 16진수 두 자리, 양방향", () => {
		for (let 코드 = 0; 코드 < 32; 코드++) {
			const 글자 = String.fromCharCode(코드);
			const 기대 = { 9: "\\t", 10: "\\n", 13: "\\r" }[코드] ?? `\\x${코드.toString(16).padStart(2, "0")}`;
			expect(이스케이프(글자)).toBe(기대);
			expect(언이스케이프(기대)).toBe(글자);
		}
		expect(언이스케이프("\\x1B")).toBe("\u001b");
	});
	it("탭은 \\t", () => {
		expect(이스케이프("col1\tcol2")).toBe("col1\\tcol2");
		expect(언이스케이프("col1\\tcol2")).toBe("col1\tcol2");
	});
	it.each(["\\q", "b\\", "\\x4", "\\xzz"])("잘못된 이스케이프 %p 는 거부", (글) => {
		expect(() => 언이스케이프(글)).toThrow(SyntaxError);
	});
});

const 코덱 = new 레코드코덱();

describe("필드 구조", () => {
	it.each(["abc", "a=b=c", "a=1;", "a=1;;b=2", "a=1;a=2"])("%p 는 거부", (줄) => {
		expect(() => 코덱.디코딩(줄)).toThrow(SyntaxError);
	});
	it("빈 문자열은 빈 레코드", () => {
		expect(코덱.디코딩("")).toEqual({});
		expect(코덱.인코딩({})).toBe("");
	});
	it("값이 백슬래시로 끝나고 다음 필드가 이어져도 필드가 나뉜다 (퍼징에서 줄인 회귀 입력)", () => {
		expect(코덱.디코딩("a=x\\\\;b=1")).toEqual({ a: "x\\", b: "1" });
		expect(코덱.디코딩("k\\\\=v")).toEqual({ "k\\": "v" });
	});
});

it("무작위 레코드 왕복 (시드 7, 1500개, 빈 레코드 포함)", () => {
	let 상태 = 7;
	const 난수 = (): number => (상태 = (상태 * 48271) % 2147483647) / 2147483647;
	const 글자들 = "kv\\;=\n\r\t\u0001\u001b é";
	const 문자열 = (): string => Array.from({ length: Math.floor(난수() * 5) }, () => 글자들.charAt(Math.floor(난수() * 글자들.length))).join("");
	for (let n = 0; n < 1500; n++) {
		const 레코드: Fields = Object.fromEntries(Array.from({ length: Math.floor(난수() * 5) }, () => [문자열(), 문자열()]));
		expect(코덱.디코딩(코덱.인코딩(레코드))).toEqual(레코드);
	}
});
