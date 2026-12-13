import { expect, it } from "bun:test";
import { formatDuration as f, parseDuration as p } from "../src/duration.ts";

it("대문자 단위", () => expect(p("1H30M")).toBe(5_400_000));
it("파트 사이 공백", () => expect(p("2d 4h")).toBe(187_200_000));
it("잘못된 입력은 RangeError", () => {
	for (const x of ["", "abc", "5", "-5s"]) expect(() => p(x)).toThrow(RangeError);
});
it("0은 0s", () => expect(f(0)).toBe("0s"));
it("일 단위", () => expect(f(90_000_000)).toBe("1d1h"));
it("밀리초 나머지 유지", () => expect(f(1500)).toBe("1s500ms"));
