import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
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

type NearbyRecord = {
	version: number;
	target: string;
	args: string[];
	command: string;
	name: string;
	hostname: string;
	host: string;
	ip: string;
	user: string;
	port: string;
	session: string;
	install: boolean;
	useAlias: string | null;
	networkKind: "local";
	hostKeys: string[];
	connectedAt: number;
};

type NearbyVerdict = {
	eligible: boolean;
	status: string;
	reason: string;
	record?: NearbyRecord;
	existing?: Machine | null;
	mode?: "add" | "reconnect";
	displayName?: string;
	network?: { kind: string; label: string; resolvedIp?: string | null };
	target?: string;
	args?: string[];
	command?: string;
};

type MachineHelpers = {
	shellArg: (target: string) => string;
	validateTarget: (raw: string) => { ok: true; target: string } | { ok: false; error: string };
	validateUser: (raw: string) => { ok: true; user: string } | { ok: false; error: string };
	validatePort: (raw: string) => { ok: true; port: string } | { ok: false; error: string };
	buildAddCommand: (spec: Record<string, unknown>) => { ok: true; target: string; args: string[]; command: string } | { ok: false; error: string };
	isIpAddress: (value: string | null | undefined) => boolean;
	formatHostIp: (hostname: string | null | undefined, ip: string | null | undefined) => string;
	parseTargetParts: (rawTarget: string, defaultPort?: string) => { user: string; host: string; port: string };
	machineDisplayName: (machine: Machine | undefined, net?: { resolvedIp?: string | null; resolvedHostname?: string | null } | null) => string;
	candidateDisplayName: (candidate: Partial<Candidate>, probe?: Record<string, unknown> | null) => string;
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
	buildNearbyRecord: (input: Record<string, unknown>) => NearbyRecord | null;
	parseLastNearby: (raw: unknown) => NearbyRecord | null;
	findMatchingMachine: (record: NearbyRecord | null, added: Machine[]) => Machine | null;
	evaluateLastNearby: (record: NearbyRecord | null, probe: Record<string, unknown> | null, opts?: Record<string, unknown>) => NearbyVerdict;
};

const helpers = runInNewContext(
	`${stripModule("omo-machines/machines.js")}\n({ shellArg, validateTarget, validateUser, validatePort, buildAddCommand, isIpAddress, formatHostIp, parseTargetParts, machineDisplayName, candidateDisplayName, isTailscaleHost, isPrivateHost, classifyNetwork, groupCandidatesByNetwork, isExcludedKnownHost, parseKnownHosts, resolveIncludePaths, parseSshConfig, hostTarget, hostSubtitle, isHostAdded, mergeCandidates, evaluateProbe, resolveProxyJumpStatus, dedupeByHostKeys, formatConnectTarget, splitMachines, olderCore, isRebuilt, machineStatus, needsInteractiveAuth, buildNearbyRecord, parseLastNearby, findMatchingMachine, evaluateLastNearby })`,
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
	storage?: Record<string, string>;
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
	const storage = opts.storage ?? {};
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

	const pendingSpawns = new Set<Promise<unknown>>();
	const cx = {
		spawn: (fn: (c: unknown) => Promise<unknown>) => {
			const p = Promise.resolve()
				.then(() => fn(cx))
				.finally(() => {
					pendingSpawns.delete(p);
				});
			pendingSpawns.add(p);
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
	const waitIdle = async () => {
		while (pendingSpawns.size > 0) {
			await Promise.all([...pendingSpawns]);
		}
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
		localStorage: {
			getItem: (k: string) => (k in storage ? storage[k] : null),
			setItem: (k: string, v: string) => { storage[k] = String(v); },
			removeItem: (k: string) => { delete storage[k]; },
		},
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
		storage,
		cx,
		waitIdle,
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

describe("machine history", () => {
	test("key login hides setup only for the exact verified account, without checking again on each poll", async () => {
		const checked: string[] = [];
		const machinesList: Machine[] = [
			{ name: "ready", target: "user@desktop", state: "connected" },
			{ name: "password", target: "other@desktop", state: "connected" },
			{ name: "custom", target: "custom", via: true, state: "connected" },
		];
		const h = makeFakeHost({
			machinesList,
			storage: { "omo-machines.recent": JSON.stringify([{ name: "saved", target: "user@studio" }]) },
			execHandler: async (_bin, args) => {
				if (args[1] !== "--check" || !args[2]) return { code: 1, stdout: "", stderr: "" };
				checked.push(args[2]);
				return { code: 0, stdout: args[2] === "other@desktop" ? "required" : "verified", stderr: "" };
			},
		});
		const view = h.loadMachines();
		await h.waitIdle();
		machinesList.push({ name: "new", target: "user@new", state: "connected" });
		view.store.poll(h.cx);
		await h.waitIdle();
		view.render();
		expect(h.clicks.has("om-ssh-ready")).toBe(false);
		expect(h.clicks.has("om-ssh-saved")).toBe(false);
		expect(h.clicks.has("om-ssh-password")).toBe(true);
		expect(h.clicks.has("om-ssh-new")).toBe(false);
		expect(checked.sort()).toEqual(["other@desktop", "user@desktop", "user@new", "user@studio"]);
	});

	test("SSH setup opens locally for registered and remembered SSH targets only", async () => {
		const h = makeFakeHost({
			machinesList: [
				{ name: "desk", target: "Admin@desktop:2222", state: "needs_login" },
				{ name: "custom", target: "private", via: true, state: "connected" },
			],
			storage: { "omo-machines.recent": JSON.stringify([{ name: "studio", target: "user@studio" }]) },
		});
		const view = h.loadMachines();
		await h.waitIdle();
		view.render();
		expect(h.clicks.has("om-ssh-custom")).toBe(false);
		for (const [name, target] of [["desk", "Admin@desktop:2222"], ["studio", "user@studio"]]) {
			h.clicks.get(`om-ssh-${name}`)?.({}, h.cx);
			expect(h.runs.at(-1)).toEqual(["space.new", {
				machine: "", folder: "/Users/tester", name: `SSH setup: ${name}`,
				argv: ["/Users/tester/.bun/bin/bun", "/Users/tester/.config/herdr-app/mods/omo-machines/ssh-setup.mjs", target],
			}]);
		}
	});

	test("does not replay a saved target after a conflicting registration or a host-key warning", async () => {
		const target = "admin@studio";
		const storage = { "omo-machines.recent": JSON.stringify([{ name: "desk", target }]) };
		const list: Machine[] = [];
		const calls: string[][] = [];
		const h = makeFakeHost({
			storage,
			files: { "/Users/tester/.ssh/config": "Host studio\n  HostName studio.lan\n" },
			probeOutput: { results: { "cfg:studio": { status: "mismatch", connectable: false } } },
			hcHandler: async (args) => {
				calls.push(args);
				return { code: 0, stdout: JSON.stringify({ machines: list }), stderr: "" };
			},
		});
		const view = h.loadMachines();
		await h.waitIdle();
		view.render();
		const connect = h.clicks.get("om-history-connect-desk")!;
		connect({}, h.cx);
		await h.waitIdle();
		expect(view.store.addState["history:desk"]).toMatch(/mismatch/);
		view.store.probeResults = {};
		list.push({ name: "desk", target: "different", state: "connected" });
		connect({}, h.cx);
		await h.waitIdle();
		expect(view.store.notice.ok).toBe(false);
		expect(calls.every((args) => args[1] === "ls")).toBe(true);
	});

	test("remembers terminal-completed connections without SSH aliases and restores named sessions after reopening", async () => {
		const storage: Record<string, string> = {};
		const list: Machine[] = [];
		const calls: string[][] = [];
		const target = "Administrator@192.168.100.224";
		const h = makeFakeHost({
			storage,
			hcHandler: async (args) => {
				calls.push(args);
				if (args[1] === "ls") return { code: 0, stdout: JSON.stringify({ machines: list }), stderr: "" };
				return { code: 1, stdout: JSON.stringify({ error: { kind: "needs_login", message: "Interactive required" } }), stderr: "" };
			},
		});
		const view = h.loadMachines();
		await h.waitIdle();
		view.store.add(target, h.cx);
		await h.waitIdle();
		expect(JSON.stringify(storage)).not.toContain(target);
		list.push({ name: "presentation", target, session: "work", state: "connected" },
			{ name: "broadcast", target: "admin@studio:2222", state: "connected" },
			{ name: "temp", target: "temporary", state: "connected", temporary: true },
			{ name: "via", target: "private command", state: "connected", via: true });
		await view.store.refreshMachines();
		expect(JSON.stringify(storage)).not.toMatch(/private command|temporary/);
		list.length = 0;
		const reopened = h.loadMachines();
		await h.waitIdle();
		h.resetRender();
		reopened.render();
		expect(h.drawn).toContain(target);
		expect(h.drawn).toContain("admin@studio:2222");
		h.clicks.get("om-history-connect-presentation")?.({}, h.cx);
		await h.waitIdle();
		const expected = ["machine", "add", target, "--name", "presentation", "--session", "work"];
		expect(calls.at(-2)).toEqual([...expected, "--json"]);
		h.resetRender();
		reopened.render();
		h.clicks.get("om-auth-history:presentation")?.({}, h.cx);
		expect(h.runs).toContainEqual(["tab.new", { argv: ["hc", ...expected], name: "Connect presentation" }]);
		h.clicks.get("om-history-forget-presentation")?.({}, h.cx);
		const after = h.loadMachines();
		await h.waitIdle();
		h.resetRender();
		after.render();
		expect(h.drawn).not.toContain(target);
		expect(h.drawn).toContain("admin@studio:2222");
		expect(calls.some((a) => a[1] === "rm")).toBe(false);
	});
});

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

	test("formats hostname (IP) cleanly for configured machines and detected candidates without trusting mismatched IP hostnames", () => {
		expect(helpers.isIpAddress("192.168.100.84")).toBe(true);
		expect(helpers.isIpAddress("256.1.1.1")).toBe(false);
		expect(helpers.isIpAddress("fe80::1")).toBe(true);
		expect(helpers.isIpAddress("[fe80::1]")).toBe(true);
		expect(helpers.isIpAddress("imac.local")).toBe(false);
		expect(helpers.isIpAddress("dead:22")).toBe(false);

		expect(helpers.formatHostIp("chodae-avs-imac", "192.168.100.84")).toBe("chodae-avs-imac (192.168.100.84)");
		expect(helpers.formatHostIp("192.168.100.84", "192.168.100.84")).toBe("192.168.100.84");
		expect(helpers.formatHostIp("bob-mini", null)).toBe("bob-mini");
		expect(helpers.formatHostIp("mac.local", "[fe80::1]")).toBe("mac.local (fe80::1)");

		expect(
			helpers.machineDisplayName(
				{ name: "192.168.100.84", host: "chodae-avs-imac", target: "av@192.168.100.84" },
				{ resolvedIp: "192.168.100.84" },
			),
		).toBe("chodae-avs-imac (192.168.100.84)");
		expect(
			helpers.machineDisplayName(
				{ name: "bob-mini", host: "bob-mini", target: "bob@bob-mini" },
				{ resolvedIp: "100.76.152.116" },
			),
		).toBe("bob-mini (100.76.152.116)");
		expect(
			helpers.machineDisplayName(
				{ name: "192.168.100.84", target: "av@192.168.100.84" },
				{ resolvedIp: "192.168.100.84", resolvedHostname: "studio-imac.local" },
			),
		).toBe("studio-imac.local (192.168.100.84)");
		expect(helpers.machineDisplayName({ name: "192.168.100.84", target: "av@192.168.100.84" }, null)).toBe("192.168.100.84");
		expect(helpers.machineDisplayName({ name: "stale-box", host: "stale-box", target: "ops@stale-box" }, null)).toBe("stale-box");

		expect(
			helpers.candidateDisplayName(
				{ alias: "pve", host: "pve", hostname: "pve", source: "ssh-config" },
				{ status: "verified", connectable: true, resolvedIp: "100.68.105.19" },
			),
		).toBe("pve (100.68.105.19)");
		expect(
			helpers.candidateDisplayName(
				{ alias: "imac", host: "192.168.100.84", hostname: "192.168.100.84", source: "ssh-config" },
				null,
			),
		).toBe("imac (192.168.100.84)");
		expect(
			helpers.candidateDisplayName(
				{ alias: "192.168.100.208", host: "192.168.100.208", hostname: "192.168.100.208", source: "known-hosts" },
				{ status: "verified", connectable: true, resolvedIp: "192.168.100.208", resolvedHostname: "studio-imac.local" },
			),
		).toBe("studio-imac.local (192.168.100.208)");
		expect(
			helpers.candidateDisplayName(
				{ alias: "192.168.100.208", host: "192.168.100.208", hostname: "192.168.100.208", source: "known-hosts" },
				{ status: "mismatch", connectable: false, resolvedIp: "192.168.100.208", resolvedHostname: "studio-imac.local" },
			),
		).toBe("192.168.100.208");
		expect(
			helpers.candidateDisplayName(
				{ alias: "192.168.100.208", host: "192.168.100.208", hostname: "192.168.100.208", source: "known-hosts" },
				{ status: "unverified", connectable: false, resolvedIp: "192.168.100.208", resolvedHostname: "studio-imac.local" },
			),
		).toBe("192.168.100.208");
	});

	test("buildNearbyRecord and evaluateLastNearby enforce local network, verified host key identity, and reject IP reuse", () => {
		const homeKey = "ssh-ed25519 AAAA_HOME_IMAC";
		const cafeKey = "ssh-ed25519 AAAA_CAFE_PRINTER";

		expect(
			helpers.buildNearbyRecord({
				target: "bob@bob-mini",
				host: "100.76.152.116",
				ip: "100.76.152.116",
				network: { kind: "vpn", label: "Tailscale / VPN" },
				hostKeys: [homeKey],
			}),
		).toBeNull();
		expect(
			helpers.buildNearbyRecord({
				target: "av@192.168.100.84",
				host: "192.168.100.84",
				ip: "192.168.100.84",
				network: { kind: "local", label: "Local / LAN" },
				hostKeys: [],
			}),
		).toBeNull();
		expect(
			helpers.buildNearbyRecord({
				target: "ssh -p 2222 box",
				name: "box",
				host: "192.168.100.84",
				via: "ssh -p 2222 box",
				network: { kind: "local", label: "Local / LAN" },
				hostKeys: [homeKey],
			}),
		).toBeNull();

		const saved = helpers.buildNearbyRecord({
			target: "av@192.168.100.84",
			name: "church-imac",
			hostname: "chodae-avs-imac",
			host: "192.168.100.84",
			ip: "192.168.100.84",
			user: "av",
			port: "22",
			session: "work",
			network: { kind: "local", label: "Local / LAN" },
			hostKeys: [homeKey],
			connectedAt: 1766188800000,
		})!;
		expect(saved).not.toBeNull();
		expect(saved.command).toBe("hc machine add av@192.168.100.84 --name church-imac --session work");
		expect(helpers.parseLastNearby(JSON.stringify(saved))).toEqual(saved);
		expect(helpers.parseLastNearby("{bad json")).toBeNull();

		const ok = helpers.evaluateLastNearby(saved, {
			liveKeys: [homeKey],
			resolvedIp: "192.168.100.84",
			iface: "en0",
			network: { kind: "local", label: "Local / LAN" },
		});
		expect(ok).toMatchObject({
			eligible: true,
			status: "verified",
			mode: "add",
			displayName: "church-imac (192.168.100.84)",
			target: "av@192.168.100.84",
			command: "hc machine add av@192.168.100.84 --name church-imac --session work",
		});

		const reconnectMode = helpers.evaluateLastNearby(
			saved,
			{ liveKeys: [homeKey], resolvedIp: "192.168.100.84", network: { kind: "local", label: "Local / LAN" } },
			{ added: [{ name: "church-imac", target: "av@192.168.100.84", state: "unreachable" }] },
		);
		expect(reconnectMode).toMatchObject({ eligible: true, mode: "reconnect" });

		expect(
			helpers.evaluateLastNearby(
				saved,
				{ liveKeys: [homeKey], resolvedIp: "192.168.100.84", network: { kind: "local", label: "Local / LAN" } },
				{ added: [{ name: "church-imac", target: "av@192.168.100.84", state: "connected" }] },
			),
		).toMatchObject({ eligible: false, status: "already-connected" });

		const knownWithCafe = helpers.parseKnownHosts(`192.168.100.84 ${cafeKey}\n`).entries;
		expect(
			helpers.evaluateLastNearby(
				saved,
				{ liveKeys: [cafeKey], resolvedIp: "192.168.100.84", network: { kind: "local", label: "Local / LAN" } },
				{ knownEntries: knownWithCafe },
			),
		).toMatchObject({ eligible: false, status: "mismatch" });

		const knownRevoked = helpers.parseKnownHosts(`@revoked 192.168.100.84 ${homeKey}\n`).entries;
		expect(
			helpers.evaluateLastNearby(
				saved,
				{ liveKeys: [homeKey], resolvedIp: "192.168.100.84", network: { kind: "local", label: "Local / LAN" } },
				{ knownEntries: knownRevoked },
			),
		).toMatchObject({ eligible: false, status: "mismatch" });

		expect(
			helpers.evaluateLastNearby(saved, {
				liveKeys: [homeKey],
				resolvedIp: "192.168.100.84",
				iface: "wg0",
				network: { kind: "vpn", label: "Tailscale / VPN" },
			}),
		).toMatchObject({ eligible: false, status: "wrong-network" });

		expect(helpers.evaluateLastNearby(saved, null)).toMatchObject({ eligible: false, status: "pending" });
		expect(
			helpers.evaluateLastNearby(saved, { liveKeys: [], resolvedIp: "192.168.100.84", network: { kind: "local", label: "Local / LAN" } }),
		).toMatchObject({ eligible: false, status: "unreachable" });
		expect(
			helpers.evaluateLastNearby(
				{ ...saved, hostKeys: [] },
				{ liveKeys: [homeKey], resolvedIp: "192.168.100.84", network: { kind: "local", label: "Local / LAN" } },
			),
		).toMatchObject({ eligible: false, status: "unverified" });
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
	const target = "ops@10.0.0.1";
	const key = "ssh-ed25519 HOME";
	const saved = helpers.buildNearbyRecord({ target, name: "desk", hostKeys: [key], session: "work" });
	const nearby = { liveKeys: [key], resolvedIp: "10.0.0.1", iface: "en0" };

	test("quick reconnect refuses conflicting labels, accounts, sessions and routes", () => {
		for (const conflict of [
			{ target: "ops@10.0.0.2" }, { target: "OPS@10.0.0.1" }, { target: "10.0.0.1" },
			{ target, via: true }, { target, session: "other" }, { target: "ops@10.0.0.1:2222" },
		]) {
			const added = [{ name: "desk", state: "unreachable", ...conflict }];
			expect(helpers.evaluateLastNearby(saved, nearby, { added }).eligible).toBe(false);
		}
	});

	test("saved route must agree with the target and verification must include live keys", () => {
		expect(helpers.parseLastNearby({ ...saved, target: "old-alias" })).toBeNull();
		expect(helpers.evaluateLastNearby(saved, { status: "verified", verifiedSavedKey: true }).eligible).toBe(false);
	});

	test("custom IPv6 targets retain their final hextet and explicit port", () => {
		expect(helpers.buildAddCommand({ user: "ops", host: "fd00::123", port: "2222" })).toMatchObject({ target: "ops@[fd00::123]:2222" });
	});

	test.each(["device", "inventory", "scan"])("rechecks a changed %s before removing a configured machine", async (change) => {
		let changed = false;
		const actions: string[][] = [];
		const h = makeFakeHost({
			storage: { "omo-machines.lastNearby": JSON.stringify(saved) },
			hcHandler: async (args) => {
				if (args[1] !== "ls") actions.push(args);
				const machines = [{ name: "desk", target, session: "work", state: "unreachable" }];
				return { code: changed && change === "inventory" ? 1 : 0, stdout: JSON.stringify({ machines }), stderr: "" };
			},
			execHandler: async () => ({
				code: changed && change === "scan" ? 1 : 0, stderr: "",
				stdout: JSON.stringify({ lastNearbyProbe: changed && change === "device" ? { ...nearby, liveKeys: ["ssh-ed25519 OTHER"] } : nearby }),
			}),
		});
		const dialog = h.loadMachines();
		await h.waitIdle();
		dialog.render();
		const click = h.clicks.get("om-quick-reconnect");
		expect(click).toBeDefined();
		changed = true;
		click?.({}, h.cx);
		await h.waitIdle();
		expect(actions).toEqual([]);
		h.resetRender();
		dialog.render();
		expect(h.clicks.has("om-quick-reconnect")).toBe(false);
	});

	test("a failed scan does not advertise history as detected or offer one-click connection", async () => {
		const h = makeFakeHost({
			files: { "/Users/tester/.ssh/known_hosts": `10.0.0.2 ${key}` },
			machinesList: [{ name: "10.0.0.1", target, state: "unreachable" }],
			probeOutput: null,
		});
		const dialog = h.loadMachines();
		await h.waitIdle();
		dialog.render();
		expect(h.clicks.has("om-add-10.0.0.2")).toBe(false);
		expect(h.drawn).not.toContain("10.0.0.2");
		h.clicks.get("om-toggle-other")?.({}, h.cx);
		h.resetRender();
		dialog.render();
		expect(h.clicks.has("om-custom-10.0.0.2")).toBe(true);
		expect(h.clicks.has("om-add-10.0.0.2")).toBe(false);
	});

	test("a mismatched-only list can reveal the blocked row without enabling connection", async () => {
		const h = makeFakeHost({
			files: { "/Users/tester/.ssh/known_hosts": `10.0.0.2 ${key}` },
			probeOutput: { results: { "kh:10.0.0.2:22": { status: "mismatch", connectable: false } } },
		});
		const dialog = h.loadMachines();
		await h.waitIdle();
		dialog.render();
		h.clicks.get("om-toggle-other")?.({}, h.cx);
		h.resetRender();
		dialog.render();
		expect(h.drawn).toContain("key mismatch");
		expect(h.clicks.has("om-add-10.0.0.2")).toBe(false);
		expect(h.clicks.has("om-custom-10.0.0.2")).toBe(false);
	});

	test("opening the dialog does not seed a remembered identity from a passive scan", async () => {
		const h = makeFakeHost({
			machinesList: [{ name: "desk", target, state: "connected" }],
			probeOutput: { connectedNetworks: { desk: { kind: "local", resolvedIp: "10.0.0.1", hostKeys: [key] } } },
		});
		h.loadMachines();
		await h.waitIdle();
		expect(h.storage["omo-machines.lastNearby"]).toBeUndefined();
	});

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
		expect(h.drawn).toContain("bob-mini (100.76.152.116)");
		expect(h.drawn).toContain("pve (100.68.105.19)");
		expect(h.drawn).toContain("192.168.100.208");
		expect(h.drawn).not.toContain("nas");
		expect(h.drawn).toContain("1 mismatched hidden");
		expect(h.drawn.some((s) => s.includes("bop@192.168.100.208"))).toBe(false);

		h.clicks.get("om-net-local")?.({}, h.cx);
		h.resetRender();
		view.render();
		expect(h.drawn).toContain("192.168.100.208");
		expect(h.drawn).not.toContain("pve (100.68.105.19)");

		h.clicks.get("om-net-vpn")?.({}, h.cx);
		h.resetRender();
		view.render();
		expect(h.drawn).toContain("pve (100.68.105.19)");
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

	test("displays hostname (IP) for connected IP-named and detected reverse-resolved hosts, and filters by hostname or IP", async () => {
		const h = makeFakeHost({
			machinesList: [
				{ name: "192.168.100.84", host: "chodae-avs-imac", target: "av@192.168.100.84", state: "connected", version: "0.1.23" },
				{ name: "bob-mini", host: "bob-mini", target: "bob@bob-mini", state: "connected", version: "0.1.23" },
			],
			files: {
				"/Users/tester/.ssh/config": "Host pve\n  HostName pve\n  User root\n",
				"/Users/tester/.ssh/known_hosts": "192.168.100.208 ssh-ed25519 AAAA_208\n",
			},
			probeOutput: {
				results: {
					"cfg:pve": { status: "verified", connectable: true, reason: "Host key verified", resolvedIp: "100.68.105.19", network: { kind: "vpn", label: "Tailscale / VPN" } },
					"kh:192.168.100.208:22": {
						status: "verified",
						connectable: true,
						reason: "Host key verified",
						resolvedIp: "192.168.100.208",
						resolvedHostname: "studio-imac.local",
						network: { kind: "local", label: "Local / LAN" },
					},
				},
				connectedNetworks: {
					"192.168.100.84": { kind: "local", label: "Local / LAN", resolvedIp: "192.168.100.84", hostKeys: ["ssh-ed25519 AAAA_84"] },
					"bob-mini": { kind: "vpn", label: "Tailscale / VPN", resolvedIp: "100.76.152.116", hostKeys: ["ssh-ed25519 AAAA_BOB"] },
				},
				hiddenConnectedIds: [],
				dedupedIds: [],
			},
		});
		const view = h.loadMachines();
		await flush();
		await flush();
		await flush();
		h.resetRender();
		view.render();

		expect(h.drawn).toContain("chodae-avs-imac (192.168.100.84)");
		expect(h.drawn).toContain("bob-mini (100.76.152.116)");
		expect(h.drawn).toContain("pve (100.68.105.19)");
		expect(h.drawn).toContain("studio-imac.local (192.168.100.208)");

		const filterInput = h.inputs[0]!;
		filterInput.set_value("100.76.152.116");
		filterInput.emit("change", h.cx);
		h.resetRender();
		view.render();
		expect(h.drawn).toContain("bob-mini (100.76.152.116)");
		expect(h.drawn).not.toContain("chodae-avs-imac (192.168.100.84)");

		filterInput.set_value("studio-imac");
		filterInput.emit("change", h.cx);
		h.resetRender();
		view.render();
		expect(h.drawn).toContain("studio-imac.local (192.168.100.208)");
		expect(h.drawn).not.toContain("pve (100.68.105.19)");
	});

	test("records last successful nearby machine, never auto-connects on reopen, and allows explicit quick reconnect when verified on LAN", async () => {
		const storage: Record<string, string> = {};
		const homeKey = "ssh-ed25519 AAAA_HOME_IMAC";
		const vpnKey = "ssh-ed25519 AAAA_VPN_PVE";
		let machines: Machine[] = [];
		const calls1: string[][] = [];

		const h1 = makeFakeHost({
			storage,
			files: {
				"/Users/tester/.ssh/config": "Host pve\n  HostName pve\n  User root\n",
				"/Users/tester/.ssh/known_hosts": `192.168.100.84 ${homeKey}\npve ${vpnKey}\n`,
			},
			hcHandler: async (args) => {
				calls1.push(args);
				if (args[1] === "ls") return { code: 0, stdout: JSON.stringify({ machines }), stderr: "" };
				if (args[1] === "add" && args[2] === "av@192.168.100.84") {
					machines = [...machines, { name: "church-imac", host: "chodae-avs-imac", target: "av@192.168.100.84", session: "work", state: "connected" }];
				}
				if (args[1] === "add" && args[2] === "pve") {
					machines = [...machines, { name: "pve", host: "pve", target: "pve", state: "connected" }];
				}
				return { code: 0, stdout: "{}", stderr: "" };
			},
			execHandler: async (_cmd, args) => {
				if (args[0]?.endsWith("probe.mjs")) {
					return {
						code: 0,
						stdout: JSON.stringify({
							results: {
								"cfg:pve": { status: "verified", connectable: true, reason: "Verified", resolvedIp: "100.68.105.19", network: { kind: "vpn", label: "Tailscale / VPN" } },
								"kh:192.168.100.84:22": { status: "verified", connectable: true, reason: "Verified", resolvedIp: "192.168.100.84", network: { kind: "local", label: "Local / LAN" } },
							},
							connectedNetworks: {
								"church-imac": { kind: "local", label: "Local / LAN", resolvedIp: "192.168.100.84", hostKeys: [homeKey] },
								pve: { kind: "vpn", label: "Tailscale / VPN", resolvedIp: "100.68.105.19", hostKeys: [vpnKey] },
							},
							hiddenConnectedIds: [],
							dedupedIds: [],
						}),
						stderr: "",
					};
				}
				return { code: 1, stdout: "", stderr: "" };
			},
		});
		const v1 = h1.loadMachines();
		await h1.waitIdle();
		h1.resetRender();
		v1.render();

		h1.clicks.get("om-add-192.168.100.84")?.({}, h1.cx);
		h1.resetRender();
		v1.render();
		h1.inputs[3]!.set_value("av");
		h1.inputs[3]!.emit("change", h1.cx);
		h1.inputs[6]!.set_value("church-imac");
		h1.inputs[6]!.emit("change", h1.cx);
		h1.inputs[7]!.set_value("work");
		h1.inputs[7]!.emit("change", h1.cx);
		h1.clicks.get("om-custom-submit")?.({}, h1.cx);
		await h1.waitIdle();

		const savedAfterLan = helpers.parseLastNearby(storage["omo-machines.lastNearby"]);
		expect(savedAfterLan).toMatchObject({
			target: "av@192.168.100.84",
			name: "church-imac",
			hostname: "chodae-avs-imac",
			host: "192.168.100.84",
			ip: "192.168.100.84",
			user: "av",
			session: "work",
			networkKind: "local",
			hostKeys: [homeKey],
		});

		h1.resetRender();
		v1.render();
		h1.clicks.get("om-add-pve")?.({}, h1.cx);
		await h1.waitIdle();
		expect(helpers.parseLastNearby(storage["omo-machines.lastNearby"])?.target).toBe("av@192.168.100.84");

		const calls2: string[][] = [];
		const probePayloads: Record<string, unknown>[] = [];
		let machines2: Machine[] = [];
		const h2 = makeFakeHost({
			storage,
			files: {
				"/Users/tester/.ssh/config": "",
				"/Users/tester/.ssh/known_hosts": `192.168.100.84 ${homeKey}\n`,
			},
			hcHandler: async (args) => {
				calls2.push(args);
				if (args[1] === "ls") return { code: 0, stdout: JSON.stringify({ machines: machines2 }), stderr: "" };
				if (args[1] === "add") {
					machines2 = [{ name: "church-imac", host: "chodae-avs-imac", target: "av@192.168.100.84", session: "work", state: "connected" }];
				}
				return { code: 0, stdout: "{}", stderr: "" };
			},
			execHandler: async (_cmd, args) => {
				if (args[0]?.endsWith("probe.mjs")) {
					probePayloads.push(JSON.parse(args[1] ?? "{}"));
					return {
						code: 0,
						stdout: JSON.stringify({
							results: {
								"kh:192.168.100.84:22": {
									status: "verified",
									connectable: true,
									reason: "Host key verified",
									resolvedIp: "192.168.100.84",
									network: { kind: "local", label: "Local / LAN" },
								},
							},
							connectedNetworks: {},
							lastNearbyProbe: {
								status: "verified",
								connectable: true,
								reason: "Host key verified",
								verifiedSavedKey: true,
								liveKeys: [homeKey],
								revokedKeys: [],
								knownExpectedKeys: [homeKey],
								resolvedIp: "192.168.100.84",
								resolvedHostname: "chodae-avs-imac.local",
								iface: "en0",
								network: { kind: "local", label: "Local / LAN" },
							},
							hiddenConnectedIds: [],
							dedupedIds: [],
						}),
						stderr: "",
					};
				}
				return { code: 1, stdout: "", stderr: "" };
			},
		});
		const v2 = h2.loadMachines();
		await h2.waitIdle();
		h2.resetRender();
		v2.render();

		expect(calls2.some((c) => c[1] === "add")).toBe(false);
		expect(probePayloads[0]?.lastNearby).toMatchObject({ host: "192.168.100.84", port: "22", hostKeys: [homeKey] });
		expect(h2.drawn).toContain("Last nearby");
		expect(h2.drawn).toContain("church-imac (192.168.100.84)");
		expect(h2.drawn).toContain("Quick reconnect");
		expect(h2.tooltips["om-quick-reconnect"]).toBe("hc machine add av@192.168.100.84 --name church-imac --session work");

		h2.clicks.get("om-quick-reconnect-custom")?.({}, h2.cx);
		h2.resetRender();
		v2.render();
		expect(h2.inputs[3]!.value()).toBe("av");
		expect(h2.inputs[4]!.value()).toBe("192.168.100.84");
		expect(h2.inputs[6]!.value()).toBe("church-imac");
		expect(h2.inputs[7]!.value()).toBe("work");
		h2.clicks.get("om-custom-close")?.({}, h2.cx);

		h2.resetRender();
		v2.render();
		h2.clicks.get("om-quick-reconnect")?.({}, h2.cx);
		await h2.waitIdle();
		expect(calls2).toContainEqual(["machine", "add", "av@192.168.100.84", "--name", "church-imac", "--session", "work", "--json"]);
		h2.resetRender();
		v2.render();
		expect(h2.drawn).not.toContain("Quick reconnect");

		const calls3: string[][] = [];
		const h3 = makeFakeHost({
			storage,
			files: { "/Users/tester/.ssh/config": "", "/Users/tester/.ssh/known_hosts": `192.168.100.84 ${homeKey}\n` },
			hcHandler: async (args) => {
				calls3.push(args);
				if (args[1] === "ls") return { code: 0, stdout: JSON.stringify({ machines: [] }), stderr: "" };
				return { code: 0, stdout: "{}", stderr: "" };
			},
			probeOutput: {
				results: {},
				connectedNetworks: {},
				lastNearbyProbe: {
					status: "verified",
					connectable: true,
					reason: "Host key verified",
					verifiedSavedKey: true,
					liveKeys: [homeKey],
					revokedKeys: [],
					knownExpectedKeys: [homeKey],
					resolvedIp: "192.168.100.84",
					resolvedHostname: null,
					iface: "en0",
					network: { kind: "local", label: "Local / LAN" },
				},
				hiddenConnectedIds: [],
				dedupedIds: [],
			},
		});
		const v3 = h3.loadMachines();
		await h3.waitIdle();
		h3.resetRender();
		v3.render();
		expect(h3.drawn).toContain("Quick reconnect");
		h3.clicks.get("om-quick-reconnect-dismiss")?.({}, h3.cx);
		h3.resetRender();
		v3.render();
		expect(h3.drawn).not.toContain("Quick reconnect");
		expect(calls3.some((c) => c[1] === "add")).toBe(false);
	});

	test("blocks quick reconnect and refuses trust on IP reuse, wrong network, or probe failure", async () => {
		const homeKey = "ssh-ed25519 AAAA_HOME_IMAC";
		const cafeKey = "ssh-ed25519 AAAA_CAFE_HOST";
		const saved = helpers.buildNearbyRecord({
			target: "av@192.168.100.84",
			name: "church-imac",
			hostname: "chodae-avs-imac",
			host: "192.168.100.84",
			ip: "192.168.100.84",
			user: "av",
			port: "22",
			network: { kind: "local", label: "Local / LAN" },
			hostKeys: [homeKey],
		})!;
		const baseStorage = () => ({ "omo-machines.lastNearby": JSON.stringify(saved) });

		const callsMismatch: string[][] = [];
		const hMismatch = makeFakeHost({
			storage: baseStorage(),
			files: { "/Users/tester/.ssh/config": "", "/Users/tester/.ssh/known_hosts": `192.168.100.84 ${homeKey}\n` },
			hcHandler: async (args) => {
				callsMismatch.push(args);
				if (args[1] === "ls") return { code: 0, stdout: JSON.stringify({ machines: [] }), stderr: "" };
				return { code: 0, stdout: "{}", stderr: "" };
			},
			probeOutput: {
				results: {
					"kh:192.168.100.84:22": {
						status: "mismatch",
						connectable: false,
						reason: "Different host key (other network/site)",
						resolvedIp: "192.168.100.84",
						network: { kind: "local", label: "Local / LAN" },
					},
				},
				connectedNetworks: {},
				lastNearbyProbe: {
					status: "mismatch",
					connectable: false,
					reason: "Different host key (other network/site)",
					verifiedSavedKey: false,
					liveKeys: [cafeKey],
					revokedKeys: [],
					knownExpectedKeys: [homeKey],
					resolvedIp: "192.168.100.84",
					resolvedHostname: null,
					iface: "en0",
					network: { kind: "local", label: "Local / LAN" },
				},
				hiddenConnectedIds: [],
				dedupedIds: [],
			},
		});
		const vMismatch = hMismatch.loadMachines();
		await flush();
		await flush();
		await flush();
		hMismatch.resetRender();
		vMismatch.render();
		expect(hMismatch.drawn).not.toContain("Quick reconnect");
		expect(hMismatch.drawn).not.toContain("church-imac (192.168.100.84)");
		expect(hMismatch.drawn).not.toContain("chodae-avs-imac (192.168.100.84)");
		expect(hMismatch.drawn).toContain("1 mismatched hidden");
		expect(callsMismatch.some((c) => c[1] === "add")).toBe(false);
		vMismatch.store.quickReconnect(hMismatch.cx);
		await flush();
		expect(callsMismatch.some((c) => c[1] === "add")).toBe(false);
		expect(vMismatch.store.notice).toMatchObject({ ok: false });

		const hVpn = makeFakeHost({
			storage: baseStorage(),
			files: { "/Users/tester/.ssh/config": "", "/Users/tester/.ssh/known_hosts": `192.168.100.84 ${homeKey}\n` },
			probeOutput: {
				results: {},
				connectedNetworks: {},
				lastNearbyProbe: {
					status: "verified",
					connectable: false,
					reason: "Host key verified",
					verifiedSavedKey: true,
					liveKeys: [homeKey],
					revokedKeys: [],
					knownExpectedKeys: [homeKey],
					resolvedIp: "192.168.100.84",
					resolvedHostname: null,
					iface: "wg0",
					network: { kind: "vpn", label: "Tailscale / VPN" },
				},
				hiddenConnectedIds: [],
				dedupedIds: [],
			},
		});
		const vVpn = hVpn.loadMachines();
		await flush();
		await flush();
		await flush();
		hVpn.resetRender();
		vVpn.render();
		expect(hVpn.drawn).not.toContain("Quick reconnect");

		const hFail = makeFakeHost({
			storage: baseStorage(),
			files: { "/Users/tester/.ssh/config": "", "/Users/tester/.ssh/known_hosts": `192.168.100.84 ${homeKey}\n` },
			probeOutput: null,
		});
		const vFail = hFail.loadMachines();
		await flush();
		await flush();
		await flush();
		hFail.resetRender();
		vFail.render();
		expect(hFail.drawn).not.toContain("Quick reconnect");
	});

	test("probe.mjs fails closed on unreachable lastNearby and emits structured lastNearbyProbe contract", async () => {
		const payload = {
			home: "/fixture",
			connected: [{ name: "10.0.0.2", host: "10.0.0.3", target: "user@10.0.0.1" }],
			lastNearby: { host: "10.0.0.1", port: "22", hostKeys: ["ssh-ed25519 HOME"] },
		};
		const destinations: string[] = [];
		let stdout = "", stderr = "";
		const proc = {
			argv: ["bun", "fixture", JSON.stringify(payload)],
			stdout: { write(text: string) { stdout += text; } },
			stderr: { write(text: string) { stderr += text; } },
			exit(code: number) { throw new Error(`Probe exited ${code}: ${stderr}`); },
		};
		const net = {
			isIP,
			createConnection({ host }: { host: string }) {
				destinations.push(host);
				return {
					setTimeout() {},
					once(event: string, fn: () => void) { if (event === "error") fn(); },
					destroy() {},
				};
			},
		};
		await runInNewContext(`${stripModule("omo-machines/machines.js")}\n${stripModule("omo-machines/probe.mjs")}`, {
			net, process: proc, readFileSync: () => "",
		});
		expect(stderr).toBe("");
		expect(JSON.parse(stdout).lastNearbyProbe).toMatchObject({
			status: "unreachable",
			connectable: false,
			verifiedSavedKey: false,
			liveKeys: [],
			resolvedHostname: null,
		});
		expect(destinations).toEqual(["10.0.0.1"]);
	});
});
