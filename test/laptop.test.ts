import { describe, expect, test } from "bun:test";
import { isConnectionFailure, LaptopWatch, parsePmset, SLEEP_GAP_MS, waitForNetwork } from "../src/modules/control/laptop.ts";
import { pausedErrorMessage } from "../src/modules/usage/classify.ts";

const T0 = 1_000_000;
const battery = (percent: number) => ({ onBattery: true, percent });
const ac = { onBattery: false, percent: 50 };

describe("parsePmset", () => {
	test("reads battery and AC output", () => {
		expect(parsePmset("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t9%; discharging; 0:31 remaining present: true")).toEqual({ onBattery: true, percent: 9 });
		expect(parsePmset("Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged; 0:00 remaining present: true")).toEqual({ onBattery: false, percent: 100 });
		expect(parsePmset("No batteries available")).toBeUndefined();
	});
});

describe("LaptopWatch", () => {
	test("a late tick means the machine slept; the wake window then closes", () => {
		const watch = new LaptopWatch(T0, 10);
		expect(watch.tick(T0 + 5_000, undefined)).toEqual([]);
		const woke = T0 + 5_000 + SLEEP_GAP_MS + 1;
		expect(watch.tick(woke, undefined)).toEqual([{ kind: "woke", sleptMs: SLEEP_GAP_MS + 1 }]);
		expect(watch.recentlyWoke(woke + 1)).toBe(true);
		for (let t = woke + 5_000; t <= woke + 4 * 60_000; t += 5_000) expect(watch.tick(t, undefined)).toEqual([]);
		expect(watch.recentlyWoke(woke + 4 * 60_000)).toBe(false);
	});

	test("an error that arrives before the first post-sleep tick still counts as just woke", () => {
		const watch = new LaptopWatch(T0, 10);
		expect(watch.recentlyWoke(T0 + SLEEP_GAP_MS + 1)).toBe(true);
	});

	test("low battery pauses once; plugging in resumes once", () => {
		const watch = new LaptopWatch(T0, 10);
		expect(watch.tick(T0 + 1, battery(11))).toEqual([]);
		expect(watch.tick(T0 + 2, battery(10))).toEqual([{ kind: "battery-low", percent: 10 }]);
		expect(watch.tick(T0 + 3, battery(8))).toEqual([]);
		expect(watch.tick(T0 + 4, ac)).toEqual([{ kind: "power-restored" }]);
		expect(watch.tick(T0 + 5, ac)).toEqual([]);
	});

	test("a manual resume is not overridden by a later plug-in; threshold 0 disables battery pauses", () => {
		const watch = new LaptopWatch(T0, 10);
		watch.tick(T0 + 1, battery(5));
		watch.forgetBatteryPause();
		expect(watch.tick(T0 + 2, ac)).toEqual([]);
		expect(new LaptopWatch(T0, 0).tick(T0 + 1, battery(1))).toEqual([]);
	});
});

describe("wake recovery helpers", () => {
	test("connection failures include errors already rewritten into a pause", () => {
		expect(isConnectionFailure("fetch failed")).toBe(true);
		expect(isConnectionFailure(pausedErrorMessage("socket hang up"))).toBe(true);
		expect(isConnectionFailure("429 rate limit exceeded")).toBe(false);
		expect(isConnectionFailure("Provider stream start timed out after 90000ms")).toBe(true);
	});

	test("waitForNetwork retries until the probe succeeds", async () => {
		let calls = 0;
		const probe = async () => {
			if (++calls < 3) throw new Error("ENOTFOUND");
		};
		expect(await waitForNetwork(60_000, probe, async () => undefined)).toBe(true);
		expect(calls).toBe(3);
	});

	test("waitForNetwork gives up at the deadline", async () => {
		expect(await waitForNetwork(0, async () => Promise.reject(new Error("offline")), async () => undefined)).toBe(false);
	});
});
