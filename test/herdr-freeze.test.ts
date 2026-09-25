import { describe, expect, test } from "bun:test";
import { classifySample, clientSockets, type ClientProbe, FreezeDetector, freezeSummary, parseNetstat, recoverClient, stuckHelpers } from "../src/modules/herdr/freeze.ts";

const SOCK = "/Users/me/.config/herdr/herdr-client.sock";
const NETSTAT = [
	"Active LOCAL (UNIX) domain sockets",
	"Address          Type   Recv-Q Send-Q            Inode             Conn Refs Nextref rxbytes txbytes rhiwat shiwat pid state options gencnt flags flags1 usecnt rtncnt fltrs",
	`18f2609132060e91 stream      0      0                0  626bc5a91d96363                0                0      4463167   3647082919    8192    8192            herdr:4028   00002 00000000 0000000001b780ae 00048000 01000000      3      0 000000 ${SOCK}`,
	" 626bc5a91d96363 stream   2048      0                0 18f2609132060e91                0                0   3647082919      4463167    8192    8192            herdr:30310  00102 00000000 0000000001b780ad 00008000 00000000      2      0 000000",
	` 4aa7e2596d9441c stream      0      0 fa2e33eb3b9022ae                0                0                0            0            0    8192    8192            herdr:4028   00100 00000002 00000000018c7c04 00008000 00000000      1      0 000000 ${SOCK}`,
	"57a11f72164eb7d1 stream      0      0                0 3ab61df499a49a9c                0                0            0            0    8192    8192            herdr:30310  00102 00000000 0000000001b780b1 00008000 00000000      2      0 000000",
].join("\n");

function sampleReport(leaf: string[], total = 864, idle = 0): string {
	const stack = ["start  (in dyld) + 6992  [0x1]", "main  (in herdr) + 52  [0x2]", "herdr::client::run_client_with_mode  (in herdr) + 1  [0x3]", ...leaf];
	return [
		"Call graph:",
		`    ${total} Thread_55096892   DispatchQueue_1: com.apple.main-thread  (serial)`,
		...stack.map((frame, depth) => `    ${"  ".repeat(depth)}+ ${depth === stack.length - 1 && idle ? idle : total} ${frame}`),
		"    12 Thread_55096900",
		"    + 12 kevent  (in libsystem_kernel.dylib) + 8  [0x9]",
		"",
	].join("\n");
}

const HEALTHY = sampleReport(["mio::poll::Poll::poll  (in herdr) + 116  [0x4]", "kevent  (in libsystem_kernel.dylib) + 8  [0x5]"], 864, 860);
const RENAME = sampleReport(["herdr::client::EndpointCatalog::store_selection  (in herdr) + 9  [0x6]", "std::fs::rename  (in herdr) + 4  [0x7]", "__rename  (in libsystem_kernel.dylib) + 8  [0x8]"]);
const NOTIFY = sampleReport(["herdr::client::show_desktop_notification  (in herdr) + 9  [0x6]", "std::process::Command::status  (in herdr) + 4  [0x7]", "wait4  (in libsystem_kernel.dylib) + 8  [0x8]"]);

describe("socket parsing", () => {
	test("finds the client end of each accepted Herdr client connection with its unread bytes", () => {
		const clients = clientSockets(parseNetstat(NETSTAT), SOCK);
		expect(clients).toHaveLength(1);
		expect(clients[0]).toMatchObject({ pid: 30310, recvQ: 2048, rxBytes: 3647082919 });
	});
});

describe("sample classification", () => {
	test("a client parked in kevent is healthy", () => {
		expect(classifySample(HEALTHY)).toMatchObject({ blocked: false, mainSamples: 864, idleSamples: 860 });
	});

	test("the selection-save and notification freezes are recognised by their stacks", () => {
		expect(classifySample(RENAME)).toMatchObject({ blocked: true, cause: "selection-save" });
		expect(classifySample(NOTIFY)).toMatchObject({ blocked: true, cause: "notification" });
		expect(classifySample("no call graph here")).toMatchObject({ blocked: false, mainSamples: 0 });
	});
});

describe("FreezeDetector", () => {
	function detector(probes: ClientProbe[][], reports: string[]) {
		let clock = 0;
		const sampled: number[] = [];
		const d = new FreezeDetector({
			clients: async () => probes.shift() ?? [],
			sample: async (pid) => {
				sampled.push(pid);
				return reports.shift() ?? HEALTHY;
			},
			now: () => clock,
			spotCheckMs: 60_000,
		});
		return { d, sampled, tick: (ms: number) => (clock += ms) };
	}

	test("unread bytes that stop moving lead to samples, and two blocked samples report one freeze", async () => {
		const stuck = { pid: 7, stat: "S+", tty: "ttys000", recvQ: 4096, rxBytes: 100 };
		const { d, sampled, tick } = detector([[stuck], [stuck], [stuck], [stuck], [stuck]], [RENAME, RENAME, RENAME]);
		expect(await d.step()).toEqual([]);
		tick(10_000);
		expect(await d.step()).toEqual([]);
		expect(sampled).toEqual([]);
		tick(10_000);
		expect(await d.step()).toEqual([]);
		expect(sampled).toEqual([7]);
		tick(10_000);
		const events = await d.step();
		expect(events).toHaveLength(1);
		expect(events[0]).toMatchObject({ pid: 7, tty: "ttys000", cause: "selection-save", since: 20_000 });
		tick(10_000);
		expect(await d.step()).toEqual([]);
	});

	test("a client waiting on a notification helper is sampled on first sight, with no unread bytes needed", async () => {
		const waiting = { pid: 8, stat: "Ss+", recvQ: 0, rxBytes: 5, helpers: [80] };
		const { d, sampled, tick } = detector([[waiting], [waiting]], [NOTIFY, NOTIFY]);
		expect(await d.step()).toEqual([]);
		expect(sampled).toEqual([8]);
		tick(10_000);
		const events = await d.step();
		expect(events[0]).toMatchObject({ pid: 8, cause: "notification", helpers: [80] });
	});

	test("a busy client whose bytes keep moving is never sampled before the spot check", async () => {
		const probes = [1, 2, 3, 4].map((n) => [{ pid: 7, stat: "S+", recvQ: 512, rxBytes: n * 1_000 }]);
		const { d, sampled, tick } = detector(probes, []);
		for (let i = 0; i < 4; i++) {
			await d.step();
			tick(10_000);
		}
		expect(sampled).toEqual([]);
	});

	test("an idle-looking client is still spot-checked, and one healthy sample clears suspicion", async () => {
		const idle = { pid: 9, stat: "U+", recvQ: 0, rxBytes: 5 };
		const { d, sampled, tick } = detector([[idle], [idle], [idle]], [HEALTHY, HEALTHY]);
		await d.step();
		tick(1_000);
		expect(await d.step()).toEqual([]);
		expect(sampled).toEqual([9]);
		tick(1_000);
		expect(await d.step()).toEqual([]);
	});
});

describe("recovery", () => {
	test("ends the client, escalating to SIGKILL, then re-attaches in its terminal tab", async () => {
		const signals: string[] = [];
		let alive = true;
		const result = await recoverClient(
			{ pid: 7, tty: "ttys000", cause: "selection-save", since: 0, report: "", verdict: classifySample(RENAME) },
			{
				kill: (_pid, signal) => {
					signals.push(signal);
					if (signal === "SIGKILL") alive = false;
				},
				alive: () => alive,
				wait: async () => undefined,
				reattach: async (tty) => tty === "ttys000",
				responsive: async () => false,
			},
		);
		expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
		expect(result).toEqual({ freed: false, ended: true, reattached: true });
	});

	test("a client stuck on a notification helper is freed by ending only the helper; if that fails the client is ended", async () => {
		const event = { pid: 7, tty: "ttys000", helpers: [70], cause: "notification" as const, since: 0, report: "", verdict: classifySample(NOTIFY) };
		const killed: number[] = [];
		const live = new Set([7, 70]);
		const deps = (unblocks: boolean) => ({
			kill: (pid: number) => {
				killed.push(pid);
				live.delete(pid);
			},
			alive: (pid: number) => live.has(pid),
			wait: async () => undefined,
			reattach: async () => true,
			responsive: async () => unblocks,
		});
		expect(await recoverClient(event, deps(true))).toEqual({ freed: true, ended: false, reattached: false });
		expect(killed).toEqual([70]);

		killed.length = 0;
		live.add(70);
		expect(await recoverClient(event, deps(false))).toEqual({ freed: false, ended: true, reattached: true });
		expect(killed).toEqual([70, 7]);
	});

	test("notification helpers are found by parent, command and age", () => {
		const ps = ["  9866     1   01:02:03 herdr", " 10557  9866      00:05 /bin/sh /usr/local/bin/terminal-notifier -title x", " 10558  9866      00:01 /usr/bin/osascript -e display notification", " 10559  4000   1-00:00:09 terminal-notifier", " 10560  9866      00:40 /bin/zsh"].join("\n");
		expect(stuckHelpers(ps, [9866])).toEqual(new Map([[9866, [10557]]]));
	});

	test("the summary names the Herdr issue for a known cause", () => {
		expect(freezeSummary({ pid: 7, cause: "selection-save", since: 0, report: "", verdict: classifySample(RENAME) })).toContain("issues/4540");
	});
});
