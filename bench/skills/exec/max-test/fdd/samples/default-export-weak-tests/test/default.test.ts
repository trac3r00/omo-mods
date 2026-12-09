import { expect, test } from "bun:test";
import codec from "../src/codec.ts";
test("round trip through the default export", () => {
	expect(codec.decode(codec.encode({ a: "1", b: "x;y" }))).toEqual({ a: "1", b: "x;y" });
});
