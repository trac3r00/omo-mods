import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function stripModule(path: string): string {
	const raw = readFileSync(new URL(`../herdr-app/mods/${path}`, import.meta.url), "utf8");
	return raw.replace(/^import [\s\S]*? from .*;\n/gm, "").replace(/^export (default )?/gm, "");
}

type SshHost = {
	alias: string;
	aliases: string[];
	hostname: string | null;
	user: string | null;
	port: string | null;
	proxyJump?: string | null;
};

type Candidate = {
	id: string;
	alias: string;
	aliases: string[];
	host: string;
	hostname: string | null;
	user: string | null;
	port: string;
	proxyJump: string | null;
	source: "ssh-config" | "known-hosts";
	hasExplicitUser: boolean;
};

type ProbeVerdict = { status: string; connectable: boolean; reason: string; liveKeys?: string[] };

type Machine = {
	name: string;
	host?: string;
	target?: string;
	state?: string;
	version?: string;
	why?: string;
	via?: boolean;
	session?: string | null;
	temporary?: boolean;
	keeps_running_after_logout?: boolean | null;
	logout_linger_user?: string | null;
};

type MachineHelpers = {
	shellArg: (target: string) => string;
	validateTarget: (raw: string) => { ok: true; target: string } | { ok: false; error: string };
	validateUser: (raw: string) => { ok: true; user: string } | { ok: false; error: string };
	validatePort: (raw: string) => { ok: true; port: string } | { ok: false; error: string };
	buildAddCommand: (spec: Record<string, unknown>) => { ok: true; target: string; args: string[]; command: string } | { ok: false; error: string };
	isTailscaleHost: (host: string) => boolean;
	isPrivateHost: (host: string) => boolean;
	classifyNetwork: (host: string, resolvedIp?: string | null, iface?: string | null, proxyJump?: string | null) => { kind: string; label: string };
	groupCandidatesByNetwork: (candidates: Candidate[], probeResults?: Record<string, unknown>) => { kind: string; label: string; items: Candidate[] }[];
	isExcludedKnownHost: (host: string) => boolean;
	parseKnownHosts: (text: string | null) => { entries: Map<string, { host: string; port: string; keys: Set<string>; revoked: Set<string> }>; hashedCount: number };
	resolveIncludePaths: (value: string, homeDir: string) => string[];
	parseSshConfig: (
		text: string | null,
		readFile: (path: string) => Promise<string | null>,
		expandGlob: (pattern: string) => Promise<string[]>,
		homeDir: string,
	) => Promise<SshHost[]>;
	hostTarget: (h: SshHost) => string;
	hostSubtitle: (h: SshHost) => string;
	isHostAdded: (h: SshHost, added: Machine[]) => boolean;
	mergeCandidates: (sshHosts: SshHost[], knownEntries: Map<string, unknown> | unknown[], added?: Machine[]) => Candidate[];
	evaluateProbe: (candidate: { host: string }, liveKeys: string[] | null, expectedKeys: Iterable<string>, revokedKeys?: Iterable<string>) => ProbeVerdict;
	resolveProxyJumpStatus: (candidate: { proxyJump: string }, jumpProbe: ProbeVerdict | null) => ProbeVerdict;
	dedupeByHostKeys: (
		candidates: Candidate[],
		probeById: Record<string, ProbeVerdict>,
		connectedKeys: Iterable<string>,
	) => { hiddenConnectedIds: Set<string>; dedupedIds: Set<string> };
	formatConnectTarget: (candidate: Candidate, typedUser?: string) => string;
	splitMachines: (
		added: Machine[],
		sshHosts: SshHost[],
		query?: string,
		opts?: Record<string, unknown>,
	) => {
		configured: Machine[];
		available: Candidate[];
		other: Candidate[];
		mismatched: Candidate[];
		groups: { kind: string; label: string; items: Candidate[] }[];
		counts: {
			totalConfigured: number;
			connectedCount: number;
			offlineCount: number;
			totalAvailable: number;
			totalOther: number;
			totalMismatched: number;
			byNetwork: Record<string, number>;
		};
	};
	olderCore: (remote: string | undefined, local: string | undefined) => boolean;
	isRebuilt: (machine: Machine | undefined) => boolean;
	machineStatus: (machine: Machine | undefined) => { label: string; tone: string; connected: boolean };
	needsInteractiveAuth: (why: { kind?: string; message?: string } | null) => boolean;
};

const helpers = runInNewContext(
	`${stripModule("omo-machines/machines.js")}\n({ shellArg, validateTarget, validateUser, validatePort, buildAddCommand, isTailscaleHost, isPrivateHost, classifyNetwork, groupCandidatesByNetwork, isExcludedKnownHost, parseKnownHosts, resolveIncludePaths, parseSshConfig, hostTarget, hostSubtitle, isHostAdded, mergeCandidates, evaluateProbe, resolveProxyJumpStatus, dedupeByHostKeys, formatConnectTarget, splitMachines, olderCore, isRebuilt, machineStatus, needsInteractiveAuth })`,
	{},
) as MachineHelpers;

type FakeInput = {
	value: () => string;
	set_value: (v: string) => void;
	set_selected_range: (r: unknown) => void;
	focus: () => void;
	on: (event: string, fn: (e: unknown, cx: unknown) => void) => void;
	emit: (event: string, cx: unknown) => void;
	placeholder: string;
};

function makeFakeHost(opts: {
	props?: Record<string, unknown>;
	machinesList?: Machine[];
	hcHandler?: (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
	execHandler?: (cmd: string, args: string[], o?: unknown) => Promise<{ code: number; stdout: string; stderr: string }>;
	probeOutput?: Record<string, unknown> | null;
	files?: Record<string, string>;
	layoutMachines?: { name: string | null; layout: string }[];
	sidebarWidth?: number;
	coreVersion?: string;
} = {}) {
	const drawn: string[] = [];
	const svgs: string[] = [];
	const tooltips: Record<string, string> = {};
	const clicks = new Map<string, (e: unknown, cx: unknown) => void>();
	const keyHandlers: ((e: unknown, cx: unknown) => void)[] = [];
	const runs: unknown[][] = [];
	const closed: string[] = [];
	const clipboard: string[] = [];
	const inputs: FakeInput[] = [];
	let lastId = "";
	let notified = 0;

	const node = (): unknown =>
		new Proxy(() => {}, {
			get: (_t, key) =>
				key === "then"
					? undefined
					: (...args: unknown[]) => {
							if (key === "id") lastId = String(args[0]);
							if (key === "tooltip" && lastId && typeof args[0] === "string") tooltips[lastId] = args[0];
							if (key === "on_click" && typeof args[0] === "function" && lastId) clicks.set(lastId, args[0] as (e: unknown, cx: unknown) => void);
							if (key === "on_key_down" && typeof args[0] === "function") keyHandlers.push(args[0] as (e: unknown, cx: unknown) => void);
							if (key === "when" && args[0] && typeof args[1] === "function") (args[1] as (el: unknown) => unknown)(chain);
							if (key === "child" || key === "html") {
								for (const arg of args) if (typeof arg === "string") drawn.push(arg);
							}
							return chain;
						},
			apply: () => chain,
		});
	const chain = node();
	const builder = (...args: unknown[]) => {
		for (const arg of args) if (typeof arg === "string") drawn.push(arg);
		return chain;
	};
	const svgBuilder = (path: string) => {
		svgs.push(path);
		return chain;
	};

	const cx = {
		spawn: (fn: (c: unknown) => Promise<unknown>) => {
			void fn(cx).catch(() => {});
		},
		notify: () => {
			notified++;
		},
		stop_propagation: () => {},
		focus_handle: () => ({ focus() {} }),
		write_to_clipboard: (text: string) => {
			clipboard.push(text);
		},
		timer: { every: () => {}, after: () => {} },
	};

	const files = opts.files ?? {};
	const stubs: Record<string, unknown> = {
		View: class {},
		div: builder,
		svg: svgBuilder,
		image: builder,
		v_flex: builder,
		h_flex: builder,
		TextView: { html: (_id: string, html: string) => { drawn.push(html); return chain; } },
		Input: { new: builder },
		InputState: {
			new: (cfg: { placeholder?: string; value?: string } = {}) => {
				let val = cfg.value ?? "";
				const handlers: Record<string, ((e: unknown, c: unknown) => void)[]> = {};
				const inst: FakeInput = {
					placeholder: cfg.placeholder ?? "",
					value: () => val,
					set_value: (v: string) => { val = v; },
					set_selected_range: () => {},
					focus: () => {},
					on: (ev, fn) => { (handlers[ev] ??= []).push(fn); },
					emit: (ev, c) => { for (const fn of handlers[ev] ?? []) fn({}, c); },
				};
				inputs.push(inst);
				return inst;
			},
		},
		theme: () => new Proxy({}, { get: () => "#222222" }),
		props: () => opts.props ?? { overlay: "ov-1" },
		run: (...args: unknown[]) => { runs.push(args); return null; },
		closeOverlay: (id: string) => { closed.push(id); return null; },
		openOverlay: () => "ov-2",
		appHome: () => "/Users/tester/.config/herdr-app",
		home: () => "/Users/tester",
		readTextFile: async (p: string) => {
			if (p in files) return files[p];
			throw new Error(`missing: ${p}`);
		},
		hc: async (args: string[]) => {
			if (opts.hcHandler) return opts.hcHandler(args);
			if (args[0] === "machine" && args[1] === "ls") {
				return { code: 0, stdout: JSON.stringify({ machines: opts.machinesList ?? [] }), stderr: "" };
			}
			return { code: 0, stdout: "{}", stderr: "" };
		},
		exec: async (cmd: string, args: string[], o?: unknown) => {
			if (opts.execHandler) return opts.execHandler(cmd, args, o);
			if (args[0]?.endsWith("probe.mjs") && opts.probeOutput !== undefined) {
				if (opts.probeOutput === null) return { code: 1, stdout: "", stderr: "unavailable" };
				return { code: 0, stdout: JSON.stringify(opts.probeOutput), stderr: "" };
			}
			return { code: 1, stdout: "", stderr: "" };
		},
		updates: () => ({ app: { ready: null }, core: { version: opts.coreVersion ?? "0.1.23" } }),
		layout: () => ({ id: "root", children: [{ id: "sidebar", size: { px: opts.sidebarWidth ?? 330 } }] }),
		window: () => ({ platform: "macos", titlebar: "none", fullscreen: false }),
		settings: () => ({ zoom: 1 }),
		shared: () => "",
		setShared: () => {},
		spaces: () => [],
		agents: () => [],
		machines: () => opts.layoutMachines ?? [{ name: null, layout: "ready" }],
		console,
	};

	const resetRender = () => {
		drawn.length = 0;
		svgs.length = 0;
		clicks.clear();
		keyHandlers.length = 0;
		lastId = "";
		for (const k of Object.keys(tooltips)) delete tooltips[k];
	};

	return {
		drawn,
		svgs,
		tooltips,
		clicks,
		keyHandlers,
		runs,
		closed,
		clipboard,
		inputs,
		cx,
		resetRender,
		get notified() { return notified; },
		loadChrome() {
			const src = stripModule("omo-chrome/main.js");
			const Cls = runInNewContext(`${src}\nOmoChrome`, { ...stubs }) as new () => any;
			const v = new Cls();
			v.init(opts.props ?? {}, cx);
			return v;
		},
		loadMachines() {
			const helper = stripModule("omo-machines/machines.js");
			const store = stripModule("omo-machines/store.js");
			const main = stripModule("omo-machines/main.js");
			const Cls = runInNewContext(`${helper}\n${store}\n${main}\nOmoMachines`, { ...stubs }) as new () => any;
			const v = new Cls();
			v.init(opts.props ?? {}, cx);
			return v;
		},
	};
}

describe("omo-machines pure helpers", () => {
	test("shellArg, validateTarget and validateUser quote safely and reject CLI flags", () => {
		expect(helpers.shellArg("bob@bob-mini")).toBe("bob@bob-mini");
		expect(helpers.shellArg("my host's")).toBe("'my host'\\''s'");
		expect(helpers.validateTarget("bob@bob-mini")).toEqual({ ok: true, target: "bob@bob-mini" });
		expect(helpers.validateTarget("--help").ok).toBe(false);
		expect(helpers.validateTarget("host with spaces").ok).toBe(false);
		expect(helpers.validateUser("ubuntu")).toEqual({ ok: true, user: "ubuntu" });
		expect(helpers.validateUser("")).toEqual({ ok: true, user: "" });
		expect(helpers.validateUser("bad@user").ok).toBe(false);
		expect(helpers.validateUser("-oProxy").ok).toBe(false);
	});

	test("classifies private LAN IPs, Tailscale CGNAT, and excluded known_hosts accurately", () => {
		expect(helpers.isPrivateHost("10.10.0.5")).toBe(true);
		expect(helpers.isPrivateHost("192.168.100.84")).toBe(true);
		expect(helpers.isPrivateHost("172.20.0.1")).toBe(true);
		expect(helpers.isPrivateHost("mac.local")).toBe(true);
		expect(helpers.isPrivateHost("100.64.241.121")).toBe(false);
		expect(helpers.isTailscaleHost("100.64.241.121")).toBe(true);
		expect(helpers.isTailscaleHost("bob-mini.tail5351c0.ts.net")).toBe(true);
		expect(helpers.isTailscaleHost("10.10.0.5")).toBe(false);
		expect(helpers.isExcludedKnownHost("github.com")).toBe(true);
		expect(helpers.isExcludedKnownHost("localhost")).toBe(true);
		expect(helpers.isExcludedKnownHost("127.0.0.1")).toBe(true);
		expect(helpers.isExcludedKnownHost("192.168.100.208")).toBe(false);
	});

	test("parseKnownHosts extracts plain hosts, ports, multi-hosts, skips hashed and respects @revoked", () => {
		const raw = [
			"# comment",
			"|1|abc=|def= ssh-ed25519 AAAA_HASHED",
			"[10.10.0.5]:2020 ssh-ed25519 AAAA_NAS",
			"192.168.100.208,imac-local ssh-ed25519 AAAA_IMAC",
			"@revoked 10.10.0.9 ssh-ed25519 AAAA_OLD",
			"10.10.0.9 ssh-ed25519 AAAA_OLD",
			"github.com ssh-ed25519 AAAA_GH",
		].join("\n");
		const { entries, hashedCount } = helpers.parseKnownHosts(raw);
		expect(hashedCount).toBe(1);
		expect(entries.get("10.10.0.5:2020")?.keys.has("ssh-ed25519 AAAA_NAS")).toBe(true);
		expect(entries.get("192.168.100.208:22")?.keys.has("ssh-ed25519 AAAA_IMAC")).toBe(true);
		expect(entries.get("10.10.0.9:22")?.revoked.has("ssh-ed25519 AAAA_OLD")).toBe(true);
		expect(entries.get("10.10.0.9:22")?.keys.size).toBe(0);
	});

	test("resolveIncludePaths resolves tilde, relative and quoted paths", () => {
		expect(helpers.resolveIncludePaths('config.d/* "~/extra/hosts" /etc/ssh/custom', "/Users/me")).toEqual([
			"/Users/me/.ssh/config.d/*",
			"/Users/me/extra/hosts",
			"/etc/ssh/custom",
		]);
	});

	test("parseSshConfig collapses same-block explicit-HostName aliases while keeping multi-host distinct destinations", async () => {
		const files: Record<string, string> = {
			"/Users/me/.ssh/config": [
				"Host *",
				"  ServerAliveInterval 60",
				"Host dev",
				"  HostName 10.0.0.1",
				"Host prod",
				"  HostName 10.0.0.2",
				"Host dev prod",
				"  User ops",
				"  Port 2222",
				"Host alpha beta",
				"  User me",
				"Host runner omo-runner omo-runner-01 10.10.0.181",
				"  HostName 100.64.241.121",
				"Host runner omo-runner omo-runner-01 10.10.0.181",
				"  User bop",
				"Host ci bun-ci",
				"  HostName 10.10.0.52",
				"  User ci",
				"  ProxyJump pve",
				"Include conf.d/*.conf",
			].join("\n"),
			"/Users/me/.ssh/conf.d/work.conf": [
				"Host imac",
				"  HostName 192.168.100.84",
				"  User av",
				"Host dev",
				"  User should-not-override",
			].join("\n"),
		};
		const hosts = await helpers.parseSshConfig(
			files["/Users/me/.ssh/config"] ?? null,
			async (p) => files[p] ?? null,
			async (pat) => (pat.endsWith("*.conf") ? ["/Users/me/.ssh/conf.d/work.conf"] : []),
			"/Users/me",
		);
		expect(hosts.map((h) => h.alias)).toEqual(["dev", "prod", "alpha", "beta", "runner", "ci", "imac"]);
		expect(helpers.hostTarget(hosts[0]!)).toBe("ops@10.0.0.1:2222");
		expect(helpers.hostTarget(hosts[1]!)).toBe("ops@10.0.0.2:2222");
		expect(helpers.hostTarget(hosts[2]!)).toBe("me@alpha");
		expect(helpers.hostTarget(hosts[3]!)).toBe("me@beta");
		expect(hosts[4]!.aliases).toEqual(["omo-runner", "omo-runner-01", "10.10.0.181"]);
		expect(hosts[5]!.proxyJump).toBe("pve");
		expect(hosts[5]!.aliases).toEqual(["bun-ci"]);
	});

	test("evaluateProbe blocks another site's host on same private IP pool and requires known_hosts for private IPs", () => {
		const homeNas = { host: "10.10.0.5" };
		const homeKey = "ssh-ed25519 AAAA_HOME_NAS";
		const otherSiteKey = "ssh-ed25519 AAAA_CAFE_ROUTER";

		expect(helpers.evaluateProbe(homeNas, [homeKey], [homeKey])).toMatchObject({ status: "verified", connectable: true });
		expect(helpers.evaluateProbe(homeNas, [otherSiteKey], [homeKey])).toMatchObject({ status: "mismatch", connectable: false });
		expect(helpers.evaluateProbe(homeNas, [homeKey, "ssh-rsa AAAA_WRONG_RSA"], [homeKey, "ssh-rsa AAAA_HOME_RSA"])).toMatchObject({ status: "mismatch", connectable: false });
		expect(helpers.evaluateProbe(homeNas, [], [homeKey])).toMatchObject({ status: "unreachable", connectable: false });
		expect(helpers.evaluateProbe({ host: "10.10.0.99" }, [otherSiteKey], [])).toMatchObject({ status: "unverified", connectable: false });
		expect(helpers.evaluateProbe({ host: "100.64.241.121" }, ["ssh-ed25519 AAAA_TS"], [])).toMatchObject({ status: "tailnet", connectable: true });
		expect(helpers.evaluateProbe({ host: "100.64.241.121" }, ["ssh-ed25519 AAAA_WRONG"], ["ssh-ed25519 AAAA_TS"])).toMatchObject({ status: "mismatch", connectable: false });
		expect(helpers.evaluateProbe(homeNas, [homeKey], [], [homeKey])).toMatchObject({ status: "mismatch", connectable: false });
	});

	test("resolveProxyJumpStatus and dedupeByHostKeys handle jump hosts and duplicate machine identities", () => {
		expect(helpers.resolveProxyJumpStatus({ proxyJump: "pve" }, { status: "verified", connectable: true, reason: "ok" })).toMatchObject({ status: "via-jump", connectable: true });
		expect(helpers.resolveProxyJumpStatus({ proxyJump: "pve" }, { status: "mismatch", connectable: false, reason: "bad" })).toMatchObject({ status: "mismatch", connectable: false });
		expect(helpers.resolveProxyJumpStatus({ proxyJump: "pve" }, { status: "unreachable", connectable: false, reason: "down" })).toMatchObject({ status: "unreachable", connectable: false });

		const cands: Candidate[] = [
			{ id: "cfg:pve", alias: "pve", aliases: [], host: "pve", hostname: "pve", user: "root", port: "22", proxyJump: null, source: "ssh-config", hasExplicitUser: true },
			{ id: "kh:pve.tail.ts.net:22", alias: "pve.tail.ts.net", aliases: [], host: "pve.tail.ts.net", hostname: "pve.tail.ts.net", user: null, port: "22", proxyJump: null, source: "known-hosts", hasExplicitUser: false },
			{ id: "kh:bob-mini.tail.ts.net:22", alias: "bob-mini.tail.ts.net", aliases: [], host: "bob-mini.tail.ts.net", hostname: "bob-mini.tail.ts.net", user: null, port: "22", proxyJump: null, source: "known-hosts", hasExplicitUser: false },
		];
		const probeById: Record<string, ProbeVerdict> = {
			"cfg:pve": { status: "verified", connectable: true, reason: "ok", liveKeys: ["ssh-ed25519 KEY_PVE"] },
			"kh:pve.tail.ts.net:22": { status: "verified", connectable: true, reason: "ok", liveKeys: ["ssh-ed25519 KEY_PVE"] },
			"kh:bob-mini.tail.ts.net:22": { status: "verified", connectable: true, reason: "ok", liveKeys: ["ssh-ed25519 KEY_BOB"] },
		};
		const { hiddenConnectedIds, dedupedIds } = helpers.dedupeByHostKeys(cands, probeById, ["ssh-ed25519 KEY_BOB"]);
		expect(hiddenConnectedIds.has("kh:bob-mini.tail.ts.net:22")).toBe(true);
		expect(dedupedIds.has("kh:pve.tail.ts.net:22")).toBe(true);
		expect(dedupedIds.has("cfg:pve")).toBe(false);
	});

	test("mergeCandidates includes known_hosts without fabricating any username and excludes git forges", () => {
		const { entries } = helpers.parseKnownHosts(
			"192.168.100.208 ssh-ed25519 K1\ngithub.com ssh-ed25519 K2\nlocalhost ssh-ed25519 K3\n[10.10.0.5]:2020 ssh-ed25519 K4\n",
		);
		const sshHosts: SshHost[] = [{ alias: "nas", aliases: [], hostname: "10.10.0.5", user: "nadmin", port: "2020", proxyJump: null }];
		const merged = helpers.mergeCandidates(sshHosts, entries, []);
		expect(merged.map((c) => c.alias)).toEqual(["nas", "192.168.100.208"]);
		const kh = merged.find((c) => c.alias === "192.168.100.208")!;
		expect(kh.user).toBeNull();
		expect(kh.hasExplicitUser).toBe(false);
		expect(helpers.formatConnectTarget(kh, "")).toBe("192.168.100.208");
		expect(helpers.formatConnectTarget(kh, "av")).toBe("av@192.168.100.208");
		expect(helpers.formatConnectTarget(merged[0]!, "")).toBe("nas");
	});

	test("isHostAdded matches alias, target, and avoids hiding different users on the same host", () => {
		const added: Machine[] = [
			{ name: "bob-mini", host: "bob-mini", target: "bob@bob-mini", state: "connected" },
			{ name: "192.168.100.84", host: "chodae-avs-imac", target: "av@192.168.100.84", state: "connected" },
			{ name: "app-srv", host: "db", target: "app@10.0.0.5", state: "connected" },
		];
		expect(helpers.isHostAdded({ alias: "bob-mini", aliases: [], hostname: "10.0.0.10", user: "bob", port: null }, added)).toBe(true);
		expect(helpers.isHostAdded({ alias: "imac", aliases: [], hostname: "192.168.100.84", user: "av", port: null }, added)).toBe(true);
		expect(helpers.isHostAdded({ alias: "db", aliases: [], hostname: "10.0.0.5", user: "root", port: null }, added)).toBe(false);
		expect(helpers.isHostAdded({ alias: "other-box", aliases: [], hostname: null, user: "bob", port: null }, [{ name: "bob", target: "bob", state: "connected" }])).toBe(false);
		expect(helpers.isHostAdded({ alias: "fresh-vps", aliases: [], hostname: "1.2.3.4", user: "ubuntu", port: null }, added)).toBe(false);
	});

	test("classifies Local/LAN, Tailscale/VPN, Jump, Remote and builds custom hc machine add commands", () => {
		expect(helpers.classifyNetwork("192.168.100.208", "192.168.100.208", "en0", null)).toEqual({ kind: "local", label: "Local / LAN" });
		expect(helpers.classifyNetwork("pve", "100.68.105.19", "utun4", null)).toEqual({ kind: "vpn", label: "Tailscale / VPN" });
		expect(helpers.classifyNetwork("10.10.0.5", "10.10.0.5", "wg0", null)).toEqual({ kind: "vpn", label: "Tailscale / VPN" });
		expect(helpers.classifyNetwork("10.10.0.52", null, null, "pve")).toEqual({ kind: "jump", label: "Via jump" });
		expect(helpers.classifyNetwork("box.example.com", "203.0.113.10", "en0", null)).toEqual({ kind: "remote", label: "Remote" });

		expect(helpers.validatePort("2222")).toEqual({ ok: true, port: "2222" });
		expect(helpers.validatePort("0").ok).toBe(false);
		expect(helpers.validatePort("99999").ok).toBe(false);

		expect(
			helpers.buildAddCommand({
				useAlias: "pve",
				origHost: "pve",
				origUser: "root",
				origPort: "22",
				user: "root",
				host: "pve",
				port: "22",
				name: "home-pve",
				install: true,
			}),
		).toEqual({
			ok: true,
			target: "pve",
			args: ["machine", "add", "pve", "--name", "home-pve", "--install"],
			command: "hc machine add pve --name home-pve --install",
		});

		expect(
			helpers.buildAddCommand({
				useAlias: "pve",
				origHost: "pve",
				origUser: "root",
				origPort: "22",
				user: "admin",
				host: "100.68.105.19",
				port: "2222",
				name: "pve-admin",
				session: "ops",
				install: false,
			}),
		).toEqual({
			ok: true,
			target: "admin@100.68.105.19:2222",
			args: ["machine", "add", "admin@100.68.105.19:2222", "--name", "pve-admin", "--session", "ops"],
			command: "hc machine add admin@100.68.105.19:2222 --name pve-admin --session ops",
		});

		expect(helpers.buildAddCommand({ host: "10.0.0.5", via: "ssh -p 2222 box", name: "" }).ok).toBe(false);
	});

	test("splitMachines separates detected, offline/unverified, and mismatched hosts cleanly", () => {
		const added: Machine[] = [
			{ name: "zeta", target: "u@zeta", state: "offline", temporary: false },
			{ name: "alpha", target: "u@alpha", state: "connected", temporary: false },
			{ name: "temp-run", target: "u@temp", state: "connected", temporary: true },
		];
		const sshHosts: SshHost[] = [
			{ alias: "alpha", aliases: [], hostname: "alpha", user: "u", port: null },
			{ alias: "home-nas", aliases: [], hostname: "10.10.0.5", user: "nadmin", port: "2020" },
			{ alias: "gpu-01", aliases: [], hostname: "100.64.0.9", user: "ops", port: null },
			{ alias: "sleepy", aliases: [], hostname: "10.10.0.8", user: "db", port: null },
		];
		const probeResults = {
			"cfg:home-nas": { status: "mismatch", connectable: false, reason: "Different host key" },
			"cfg:gpu-01": { status: "verified", connectable: true, reason: "Verified" },
			"cfg:sleepy": { status: "unreachable", connectable: false, reason: "Offline" },
		};
		const res = helpers.splitMachines(added, sshHosts, "", { probeResults });
		expect(res.configured.map((m) => m.name)).toEqual(["alpha", "zeta"]);
		expect(res.available.map((c) => c.alias)).toEqual(["gpu-01"]);
		expect(res.other.map((c) => c.alias)).toEqual(["sleepy"]);
		expect(res.mismatched.map((c) => c.alias)).toEqual(["home-nas"]);
		expect(res.counts).toEqual({
			totalConfigured: 2,
			connectedCount: 1,
			offlineCount: 1,
			totalAvailable: 1,
			totalOther: 1,
			totalMismatched: 1,
			byNetwork: { local: 0, vpn: 1, jump: 0, remote: 0 },
		});
	});

	test("olderCore, isRebuilt, machineStatus, needsInteractiveAuth classify edge cases", () => {
		expect(helpers.olderCore("0.1.22", "0.1.23")).toBe(true);
		expect(helpers.olderCore("0.1.23", "0.1.23")).toBe(false);
		expect(helpers.olderCore("0.1.23-beta.1", "0.1.23")).toBe(true);
		expect(helpers.olderCore("0.2.0", "0.1.23")).toBe(false);
		expect(helpers.isRebuilt({ name: "box", state: "unreachable", why: 'a different core answers there ("abc")' })).toBe(true);
		expect(helpers.isRebuilt({ name: "box", state: "unreachable", why: "timed out" })).toBe(false);
		expect(helpers.machineStatus({ name: "a", state: "connected" })).toEqual({ label: "connected", tone: "done", connected: true });
		expect(helpers.machineStatus({ name: "a", state: "reconnecting" })).toEqual({ label: "reconnecting", tone: "working", connected: false });
		expect(helpers.machineStatus({ name: "a", state: "needs_login" })).toEqual({ label: "needs login", tone: "blocked", connected: false });
		expect(helpers.needsInteractiveAuth({ kind: "host_key", message: "unknown" })).toBe(true);
		expect(helpers.needsInteractiveAuth({ kind: "other", message: "Permission denied (publickey)" })).toBe(true);
		expect(helpers.needsInteractiveAuth({ kind: "other", message: "Connection refused" })).toBe(false);
	});
});

describe("omo-chrome sidebar footer", () => {
	test("renders Manage machine with server icon, connected count badge, and opens omo-machines", () => {
		const h = makeFakeHost({
			props: { footer: true },
			layoutMachines: [
				{ name: null, layout: "ready" },
				{ name: "bob-mini", layout: "ready" },
				{ name: "imac", layout: "unavailable" },
			],
		});
		const view = h.loadChrome();
		view.render();
		expect(h.drawn).toContain("Manage machine");
		expect(h.drawn).not.toContain("Add machine");
		expect(h.drawn).toContain("1/2");
		expect(h.svgs).toContain("mods/omo-chrome/server.svg");
		h.clicks.get("machine")?.({}, h.cx);
		expect(h.runs).toContainEqual(["mod.open", { name: "omo-machines" }]);
	});

	test("collapsed rail keeps Manage machine tooltip", () => {
		const h = makeFakeHost({
			props: { footer: true },
			sidebarWidth: 76,
			layoutMachines: [{ name: null, layout: "ready" }, { name: "bob-mini", layout: "ready" }],
		});
		const view = h.loadChrome();
		view.render();
		expect(h.tooltips.machine).toContain("Manage machine");
		expect(h.tooltips.machine).toContain("1/1");
	});
});

describe("omo-machines dialog view", () => {
	test("shows verified detected machines only, hides mismatched site IP, and prompts for user on known_hosts entries without defaulting to bop", async () => {
		const calls: string[][] = [];
		const h = makeFakeHost({
			machinesList: [{ name: "bob-mini", host: "bob-mini", target: "bob@bob-mini", state: "connected", version: "0.1.23" }],
			files: {
				"/Users/tester/.ssh/config": "Host nas\n  HostName 10.10.0.5\n  Port 2020\n  User nadmin\nHost pve\n  HostName pve\n  User root\n",
				"/Users/tester/.ssh/known_hosts": "192.168.100.208 ssh-ed25519 AAAA_208\n[10.10.0.5]:2020 ssh-ed25519 AAAA_HOME\n",
			},
			probeOutput: {
				results: {
					"cfg:nas": { status: "mismatch", connectable: false, reason: "Different host key (other network/site)", network: { kind: "local", label: "Local / LAN" } },
					"cfg:pve": { status: "verified", connectable: true, reason: "Host key verified", resolvedIp: "100.68.105.19", network: { kind: "vpn", label: "Tailscale / VPN" } },
					"kh:192.168.100.208:22": { status: "verified", connectable: true, reason: "Host key verified", resolvedIp: "192.168.100.208", network: { kind: "local", label: "Local / LAN" } },
				},
				connectedNetworks: { "bob-mini": { kind: "vpn", label: "Tailscale / VPN", resolvedIp: "100.76.152.116" } },
				hiddenConnectedIds: [],
				dedupedIds: [],
			},
			hcHandler: async (args) => {
				calls.push(args);
				if (args[1] === "ls") {
					return { code: 0, stdout: JSON.stringify({ machines: [{ name: "bob-mini", host: "bob-mini", target: "bob@bob-mini", state: "connected", version: "0.1.23" }] }), stderr: "" };
				}
				return { code: 0, stdout: "{}", stderr: "" };
			},
		});
		const view = h.loadMachines();
		await flush();
		await flush();
		await flush();
		h.resetRender();
		view.render();

		expect(h.drawn).toContain("Detected & connectable");
		expect(h.drawn).toContain("Local / LAN");
		expect(h.drawn).toContain("Tailscale / VPN");
		expect(h.drawn).toContain("VPN");
		expect(h.drawn).toContain("pve");
		expect(h.drawn).toContain("192.168.100.208");
		expect(h.drawn).not.toContain("nas");
		expect(h.drawn).toContain("1 mismatched hidden");
		expect(h.drawn.some((s) => s.includes("bop@192.168.100.208"))).toBe(false);

		h.clicks.get("om-net-local")?.({}, h.cx);
		h.resetRender();
		view.render();
		expect(h.drawn).toContain("192.168.100.208");
		expect(h.drawn).not.toContain("pve");

		h.clicks.get("om-net-vpn")?.({}, h.cx);
		h.resetRender();
		view.render();
		expect(h.drawn).toContain("pve");
		expect(h.drawn).not.toContain("192.168.100.208");

		h.clicks.get("om-net-all")?.({}, h.cx);
		h.resetRender();
		view.render();

		h.clicks.get("om-add-192.168.100.208")?.({}, h.cx);
		h.resetRender();
		view.render();
		expect(h.drawn).toContain("Custom connect · 192.168.100.208");
		expect(calls.some((c) => c[1] === "add")).toBe(false);

		const cUser = h.inputs[3]!;
		const cName = h.inputs[6]!;
		cUser.set_value("av");
		cUser.emit("change", h.cx);
		cName.set_value("church-imac");
		cName.emit("change", h.cx);
		h.clicks.get("om-custom-install")?.({}, h.cx);
		h.clicks.get("om-custom-submit")?.({}, h.cx);
		await flush();
		expect(calls).toContainEqual(["machine", "add", "av@192.168.100.208", "--name", "church-imac", "--install", "--json"]);

		h.clicks.get("om-open-custom")?.({}, h.cx);
		h.resetRender();
		view.render();
		expect(h.drawn).toContain("Custom connect");
		h.keyHandlers[0]?.({ key: "escape" }, h.cx);
		expect(h.closed).toEqual([]);
		h.resetRender();
		view.render();
		expect(h.drawn).not.toContain("Custom connect");
	});

	test("connects explicit SSH alias immediately, handles interactive auth error, rename, update, reconnect, remove and Esc precedence", async () => {
		const hcCalls: string[][] = [];
		const list: Machine[] = [
			{ name: "bob-mini", host: "bob-mini", target: "bob@bob-mini", state: "connected", version: "0.1.22" },
			{ name: "stale-box", host: "stale-box", target: "ops@stale-box", state: "unreachable", why: 'a different core answers there ("new-id")' },
		];
		const h = makeFakeHost({
			machinesList: list,
			files: { "/Users/tester/.ssh/config": "Host locked-vps\n  HostName 10.0.0.99\n  User root\n" },
			probeOutput: {
				results: { "cfg:locked-vps": { status: "verified", connectable: true, reason: "Verified" } },
				hiddenConnectedIds: [],
				dedupedIds: [],
			},
			coreVersion: "0.1.23",
			hcHandler: async (args) => {
				hcCalls.push(args);
				if (args[1] === "ls") return { code: 0, stdout: JSON.stringify({ machines: list }), stderr: "" };
				if (args[1] === "add" && args[2] === "locked-vps") {
					return { code: 1, stdout: JSON.stringify({ error: { kind: "host_key", message: "Host key verification failed" } }), stderr: "" };
				}
				return { code: 0, stdout: JSON.stringify({ version: "0.1.23" }), stderr: "" };
			},
		});
		const view = h.loadMachines();
		await flush();
		await flush();
		await flush();
		h.resetRender();
		view.render();

		h.clicks.get("om-add-locked-vps")?.({}, h.cx);
		await flush();
		await flush();
		h.resetRender();
		view.render();
		expect(hcCalls).toContainEqual(["machine", "add", "locked-vps", "--json"]);
		expect(h.drawn.some((s) => s.includes("hc machine add locked-vps"))).toBe(true);
		h.clicks.get("om-copy-locked-vps")?.({}, h.cx);
		expect(h.clipboard).toContain("hc machine add locked-vps");

		h.clicks.get("om-update-bob-mini")?.({}, h.cx);
		await flush();
		expect(hcCalls).toContainEqual(["machine", "update", "bob-mini"]);

		h.clicks.get("om-reconnect-stale-box")?.({}, h.cx);
		await flush();
		await flush();
		expect(hcCalls).toContainEqual(["machine", "rm", "stale-box"]);
		expect(hcCalls).toContainEqual(["machine", "add", "ops@stale-box", "--name", "stale-box", "--json"]);

		h.clicks.get("om-rename-bob-mini")?.({}, h.cx);
		h.resetRender();
		view.render();
		const renameInput = h.inputs[2]!;
		renameInput.set_value("bob-prod");
		renameInput.emit("change", h.cx);
		h.clicks.get("om-save-bob-mini")?.({}, h.cx);
		await flush();
		expect(hcCalls).toContainEqual(["machine", "rename", "bob-mini", "bob-prod"]);

		h.clicks.get("om-space-bob-mini")?.({}, h.cx);
		expect(h.runs).toContainEqual(["space.new", { machine: "bob-mini" }]);
		expect(h.closed).toContain("ov-1");
		h.closed.length = 0;

		h.clicks.get("om-rm-bob-mini")?.({}, h.cx);
		h.resetRender();
		view.render();
		expect(h.drawn.some((s) => s.includes("Terminals keep running there"))).toBe(true);
		h.keyHandlers[0]?.({ key: "escape" }, h.cx);
		expect(h.closed).toEqual([]);
		h.resetRender();
		view.render();
		expect(h.drawn.some((s) => s.includes("Terminals keep running there"))).toBe(false);

		h.clicks.get("om-rm-bob-mini")?.({}, h.cx);
		h.resetRender();
		view.render();
		h.clicks.get("om-confirm-bob-mini")?.({}, h.cx);
		await flush();
		expect(hcCalls).toContainEqual(["machine", "rm", "bob-mini"]);

		h.keyHandlers[0]?.({ key: "escape" }, h.cx);
		expect(h.closed).toContain("ov-1");
	});

	test("surfaces reconnect failure with recovery card, retry skips rm, and copy cmd works", async () => {
		const calls: string[][] = [];
		let machines: Machine[] = [
			{ name: "stale-box", host: "stale-box", target: "ops@stale-box", session: "work", state: "unreachable", why: 'a different core answers there ("new-id")' },
		];
		let failAdd = true;
		const h = makeFakeHost({
			machinesList: machines,
			files: { "/Users/tester/.ssh/config": "" },
			probeOutput: { results: {}, hiddenConnectedIds: [], dedupedIds: [] },
			hcHandler: async (args) => {
				calls.push(args);
				if (args[1] === "ls") return { code: 0, stdout: JSON.stringify({ machines }), stderr: "" };
				if (args[1] === "rm") {
					machines = [];
					return { code: 0, stdout: "{}", stderr: "" };
				}
				if (args[1] === "add") {
					if (failAdd) return { code: 1, stdout: JSON.stringify({ error: { kind: "auth_failed", message: "Permission denied" } }), stderr: "" };
					machines = [{ name: "stale-box", host: "stale-box", target: "ops@stale-box", session: "work", state: "connected" }];
					return { code: 0, stdout: "{}", stderr: "" };
				}
				return { code: 0, stdout: "{}", stderr: "" };
			},
		});
		const view = h.loadMachines();
		await flush();
		await flush();
		await flush();
		h.resetRender();
		view.render();

		h.clicks.get("om-reconnect-stale-box")?.({}, h.cx);
		await flush();
		await flush();
		h.resetRender();
		view.render();
		expect(h.drawn.some((s) => s.includes("stale-box was removed, but reconnect failed: Permission denied"))).toBe(true);
		expect(h.drawn).not.toContain("No remote machines added yet. Pick a detected host on the right or type user@host below.");
		h.clicks.get("om-reconnect-copy-stale-box")?.({}, h.cx);
		expect(h.clipboard).toContain("hc machine add ops@stale-box --name stale-box --session work");

		failAdd = false;
		calls.length = 0;
		h.clicks.get("om-reconnect-retry-stale-box")?.({}, h.cx);
		await flush();
		await flush();
		expect(calls.some((c) => c[1] === "rm")).toBe(false);
		expect(calls).toContainEqual(["machine", "add", "ops@stale-box", "--name", "stale-box", "--session", "work", "--json"]);
		h.resetRender();
		view.render();
		expect(h.drawn).toContain("stale-box");
		expect(h.drawn.some((s) => s.includes("reconnect failed"))).toBe(false);
	});

	test("multi-host SSH config connects exact host, rejects flag targets, and counts local match accurately", async () => {
		const calls: string[][] = [];
		const h = makeFakeHost({
			machinesList: [],
			files: { "/Users/tester/.ssh/config": "Host dev prod\n  User me\n" },
			probeOutput: {
				results: {
					"cfg:dev": { status: "verified", connectable: true, reason: "Verified" },
					"cfg:prod": { status: "verified", connectable: true, reason: "Verified" },
				},
				hiddenConnectedIds: [],
				dedupedIds: [],
			},
			hcHandler: async (args) => {
				calls.push(args);
				if (args[1] === "ls") return { code: 0, stdout: JSON.stringify({ machines: [] }), stderr: "" };
				return { code: 0, stdout: "{}", stderr: "" };
			},
		});
		const view = h.loadMachines();
		await flush();
		await flush();
		await flush();

		const filterInput = h.inputs[0]!;
		filterInput.set_value("prod");
		filterInput.emit("change", h.cx);
		h.resetRender();
		view.render();
		expect(h.drawn).toContain("prod");
		expect(h.drawn).not.toContain("dev");
		h.clicks.get("om-add-prod")?.({}, h.cx);
		await flush();
		expect(calls).toContainEqual(["machine", "add", "prod", "--json"]);

		filterInput.set_value("local");
		filterInput.emit("change", h.cx);
		h.resetRender();
		view.render();
		expect(h.drawn).toContain("1 match");
		expect(h.drawn).not.toContain("No matching connected machines.");

		const typedInput = h.inputs[1]!;
		calls.length = 0;
		typedInput.set_value("--help");
		typedInput.emit("change", h.cx);
		h.clicks.get("om-add-typed")?.({}, h.cx);
		await flush();
		expect(calls.some((c) => c[1] === "add")).toBe(false);
		h.resetRender();
		view.render();
		expect(h.drawn.some((s) => s.includes("Target cannot start with '-'"))).toBe(true);
	});
});
