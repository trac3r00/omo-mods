import { readFileSync } from "node:fs";
import dns from "node:dns/promises";
import net from "node:net";
import { spawn } from "node:child_process";
import {
  classifyNetwork,
  dedupeByHostKeys,
  evaluateProbe,
  isPrivateHost,
  mergeCandidates,
  parseKnownHosts,
  parseSshConfig,
  resolveProxyJumpStatus,
} from "./machines.js";

const TCP_TIMEOUT_MS = 650;
const KEYSCAN_TIMEOUT_SEC = 1;
const CONCURRENCY = 24;

function tcpReachable(host, port) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    const socket = net.createConnection({ host, port: Number(port) });
    socket.setTimeout(TCP_TIMEOUT_MS);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function runCmd(cmd, args, timeoutMs = 2500) {
  return new Promise((resolve) => {
    let stdout = "";
    let settled = false;
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"] });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill("SIGKILL");
        resolve("");
      }
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => { stdout += chunk; });
    child.once("error", () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve("");
      }
    });
    child.once("close", () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(stdout);
      }
    });
  });
}

async function resolveIp(host) {
  if (net.isIP(host)) return host;
  try {
    const res = await dns.lookup(host, { family: 4 });
    return res?.address ?? null;
  } catch {
    try {
      const res = await dns.lookup(host);
      return res?.address ?? null;
    } catch {
      return null;
    }
  }
}

async function routeInterface(ip) {
  if (!ip || !net.isIP(ip)) return null;
  if (process.platform === "darwin") {
    const out = await runCmd("route", ["-n", "get", ip], 800);
    const m = out.match(/interface:\s*(\S+)/);
    return m ? m[1] : null;
  }
  if (process.platform === "linux") {
    const out = await runCmd("ip", ["route", "get", ip], 800);
    const m = out.match(/\bdev\s+(\S+)/);
    return m ? m[1] : null;
  }
  return null;
}

async function keyscan(host, port) {
  const out = await runCmd("ssh-keyscan", ["-T", String(KEYSCAN_TIMEOUT_SEC), "-p", String(port), host], 2500);
  const keys = [];
  for (const raw of out.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);
    if (parts.length >= 3) keys.push(`${parts[1]} ${parts[2]}`);
  }
  return [...new Set(keys)];
}

async function lookupHashedKnownHosts(knownHostsPath, host, port) {
  const lookup = String(port) === "22" ? host : `[${host}]:${port}`;
  const out = await runCmd("ssh-keygen", ["-F", lookup, "-f", knownHostsPath], 1500);
  const keys = [];
  for (const raw of out.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);
    if (parts.length >= 3 && !parts[0].startsWith("@")) keys.push(`${parts[1]} ${parts[2]}`);
  }
  return keys;
}

async function mapPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

function parseHostPort(raw, defaultPort = "22") {
  const s = String(raw ?? "").trim();
  const at = s.lastIndexOf("@");
  const rest = at >= 0 ? s.slice(at + 1) : s;
  const bracketed = rest.match(/^\[(.+)\]:(\d+)$/);
  if (bracketed) return { host: bracketed[1], port: bracketed[2] };
  if (rest.startsWith("[") && rest.endsWith("]")) return { host: rest.slice(1, -1), port: defaultPort };
  const singleColon = rest.indexOf(":") === rest.lastIndexOf(":") ? rest.match(/^([^:]+):(\d+)$/) : null;
  return singleColon ? { host: singleColon[1], port: singleColon[2] } : { host: rest, port: defaultPort };
}

function resolveJumpSpec(proxyJump, sshByAlias) {
  const first = String(proxyJump ?? "").split(",")[0].trim();
  const parsed = parseHostPort(first, "22");
  const entry = sshByAlias.get(parsed.host.toLowerCase());
  return {
    alias: parsed.host,
    host: entry?.hostname || parsed.host,
    port: parsed.port !== "22" ? parsed.port : String(entry?.port || "22"),
  };
}

function safeRead(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

async function expandGlobPosix(pattern) {
  const glob = /^[a-z]:/i.test(pattern) ? pattern.replace(/\\/g, "/") : pattern;
  const out = await runCmd("sh", ["-c", 'IFS=; for p in "$@"; do for f in $p; do [ -f "$f" ] && printf "%s\\n" "$f"; done; done', "sh", glob], 1500);
  return out.split("\n").filter(Boolean);
}

async function main() {
  const rawArg = process.argv[2] ?? "{}";
  const payload = rawArg.trim() ? JSON.parse(rawArg) : {};
  const homeDir = payload.home || process.env.HOME || process.env.USERPROFILE || "";
  const connected = Array.isArray(payload.connected) ? payload.connected : [];
  const knownHostsPath = payload.knownHostsPath || (homeDir ? `${homeDir}/.ssh/known_hosts` : "");
  const sshConfigPath = payload.sshConfigPath || (homeDir ? `${homeDir}/.ssh/config` : "");

  const knownText = knownHostsPath ? (safeRead(knownHostsPath) ?? "") : "";
  const { entries: knownEntries, hashedCount } = parseKnownHosts(knownText);

  const cfgText = sshConfigPath ? safeRead(sshConfigPath) : null;
  const sshHosts = await parseSshConfig(cfgText, async (p) => safeRead(p), expandGlobPosix, homeDir);
  const sshByAlias = new Map();
  for (const h of sshHosts) {
    sshByAlias.set(h.alias.toLowerCase(), h);
    for (const a of h.aliases ?? []) sshByAlias.set(a.toLowerCase(), h);
  }

  let candidates = Array.isArray(payload.candidates) ? payload.candidates : null;
  if (!candidates) {
    candidates = mergeCandidates(sshHosts, knownEntries, connected);
  }

  const probeTargets = new Map();
  const addTarget = (host, port) => {
    const h = String(host ?? "").trim();
    const p = String(port || "22");
    if (!h) return;
    const key = `${h.toLowerCase()}:${p}`;
    if (!probeTargets.has(key)) probeTargets.set(key, { host: h, port: p });
  };

  for (const c of candidates) {
    if (c.proxyJump) {
      const jump = resolveJumpSpec(c.proxyJump, sshByAlias);
      addTarget(jump.host, jump.port);
    } else {
      addTarget(c.host, c.port);
    }
  }

  const connectedTargets = [];
  for (const m of connected) {
    const parsed = parseHostPort(m.target, "22");
    const hostsToCheck = [...new Set([parsed.host, m.name, m.host].filter(Boolean))];
    for (const h of hostsToCheck) {
      connectedTargets.push({ name: m.name, host: h, port: parsed.port });
      addTarget(h, parsed.port);
    }
  }

  const targetList = [...probeTargets.entries()];
  const liveByTarget = new Map();
  const ipByHost = new Map();
  const ifaceByIp = new Map();

  await mapPool(targetList, CONCURRENCY, async ([key, t]) => {
    const hostKey = t.host.toLowerCase();
    const ip = ipByHost.has(hostKey) ? ipByHost.get(hostKey) : await resolveIp(t.host);
    ipByHost.set(hostKey, ip);
    const up = await tcpReachable(ip || t.host, t.port);
    if (!up) {
      liveByTarget.set(key, []);
      return;
    }
    const keys = await keyscan(t.host, t.port);
    liveByTarget.set(key, keys);
    if (ip && isPrivateHost(ip) && !ifaceByIp.has(ip)) {
      ifaceByIp.set(ip, await routeInterface(ip));
    }
  });

  const collectExpectedForNames = async (names, port) => {
    const expected = new Set();
    const revoked = new Set();
    for (const name of names) {
      if (!name) continue;
      const rec = knownEntries.get(`${name.toLowerCase()}:${port}`);
      if (rec) {
        for (const k of rec.keys) expected.add(k);
        for (const k of rec.revoked) revoked.add(k);
      }
    }
    if (expected.size === 0 && hashedCount > 0 && knownHostsPath) {
      for (const name of names) {
        if (!name) continue;
        const found = await lookupHashedKnownHosts(knownHostsPath, name, port);
        for (const k of found) expected.add(k);
        if (expected.size > 0) break;
      }
    }
    return { expected, revoked };
  };

  const connectedKeys = new Set();
  const connectedNetworks = {};
  for (const ct of connectedTargets) {
    const key = `${ct.host.toLowerCase()}:${ct.port}`;
    for (const k of liveByTarget.get(key) ?? []) connectedKeys.add(k);
    const rec = knownEntries.get(key);
    if (rec) for (const k of rec.keys) connectedKeys.add(k);
    if (!connectedNetworks[ct.name]) {
      const ip = ipByHost.get(ct.host.toLowerCase()) ?? null;
      const iface = ip ? (ifaceByIp.get(ip) ?? null) : null;
      connectedNetworks[ct.name] = { ...classifyNetwork(ct.host, ip, iface, null), resolvedIp: ip };
    }
  }

  const probeById = {};
  const probeByAlias = {};
  const directCandidates = candidates.filter((c) => !c.proxyJump);
  await mapPool(directCandidates, CONCURRENCY, async (c) => {
    const targetKey = `${c.host.toLowerCase()}:${c.port}`;
    const liveKeys = liveByTarget.get(targetKey) ?? [];
    const ip = ipByHost.get(c.host.toLowerCase()) ?? null;
    const iface = ip ? (ifaceByIp.get(ip) ?? null) : null;
    const lookupNames = [...new Set([c.host, c.alias, ...(c.aliases ?? [])].filter(Boolean))];
    const { expected, revoked } = await collectExpectedForNames(lookupNames, c.port);
    const verdict = evaluateProbe(c, liveKeys, expected, revoked, ip);
    const network = classifyNetwork(c.host, ip, iface, null);
    const result = { ...verdict, liveKeys, resolvedIp: ip, iface, network };
    probeById[c.id] = result;
    for (const n of lookupNames) probeByAlias[n.toLowerCase()] = result;
  });

  const jumpCandidates = candidates.filter((c) => Boolean(c.proxyJump));
  await mapPool(jumpCandidates, CONCURRENCY, async (c) => {
    const jump = resolveJumpSpec(c.proxyJump, sshByAlias);
    let jumpProbe = probeByAlias[jump.alias.toLowerCase()] ?? probeByAlias[jump.host.toLowerCase()] ?? null;
    if (!jumpProbe) {
      const liveKeys = liveByTarget.get(`${jump.host.toLowerCase()}:${jump.port}`) ?? [];
      const ip = ipByHost.get(jump.host.toLowerCase()) ?? null;
      const { expected, revoked } = await collectExpectedForNames([jump.host, jump.alias], jump.port);
      jumpProbe = evaluateProbe({ host: jump.host, port: jump.port }, liveKeys, expected, revoked, ip);
    }
    const verdict = resolveProxyJumpStatus(c, jumpProbe);
    const network = classifyNetwork(c.host, null, null, c.proxyJump);
    probeById[c.id] = { ...verdict, liveKeys: [], resolvedIp: null, iface: null, network };
  });

  const { hiddenConnectedIds, dedupedIds } = dedupeByHostKeys(candidates, probeById, connectedKeys);

  const results = {};
  for (const [id, r] of Object.entries(probeById)) {
    results[id] = {
      status: r.status,
      connectable: r.connectable,
      reason: r.reason,
      keyCount: r.liveKeys?.length ?? 0,
      resolvedIp: r.resolvedIp ?? null,
      iface: r.iface ?? null,
      network: r.network,
    };
  }

  process.stdout.write(
    JSON.stringify({
      scannedAt: Date.now(),
      results,
      connectedNetworks,
      hiddenConnectedIds: [...hiddenConnectedIds],
      dedupedIds: [...dedupedIds],
    }),
  );
}

main().catch((err) => {
  process.stderr.write(String(err?.message ?? err));
  process.exit(1);
});
