import { readFileSync } from "node:fs";
import dns from "node:dns/promises";
import net from "node:net";
import { spawn } from "node:child_process";
import { createSocket } from "node:dgram";
import { networkInterfaces } from "node:os";
import {
  classifyNetwork,
  dedupeByHostKeys,
  evaluateProbe,
  isIpAddress,
  isPrivateHost,
  mergeCandidates,
  parseKnownHosts,
  parseSshConfig,
  parseTargetParts,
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

async function resolveHostname(ip) {
  if (!ip || !net.isIP(ip)) return null;
  try {
    const names = await Promise.race([
      dns.reverse(ip),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 400)),
    ]);
    const first = Array.isArray(names)
      ? names
          .map((n) => String(n ?? "").trim().replace(/\.$/, ""))
          .find((n) => n && !net.isIP(n) && !/\.in-addr\.arpa$|\.ip6\.arpa$/i.test(n))
      : null;
    return first || null;
  } catch {
    return null;
  }
}

/** The adapter whose address the system picks to reach `ip`; connecting a UDP socket sends nothing. */
function sourceInterface(ip) {
  return new Promise((resolve) => {
    const socket = createSocket(net.isIPv6(ip) ? "udp6" : "udp4");
    const done = (name) => {
      socket.close();
      resolve(name);
    };
    socket.once("error", () => done(null));
    socket.connect(9, ip, () => {
      const local = socket.address().address;
      const found = Object.entries(networkInterfaces()).find(([, addresses]) => addresses?.some((a) => a.address === local));
      done(found?.[0] ?? null);
    });
  });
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
  if (process.platform === "win32") return sourceInterface(ip);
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

function resolveJumpSpec(proxyJump, sshByAlias) {
  const first = String(proxyJump ?? "").split(",")[0].trim();
  const parsed = parseTargetParts(first);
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
  if (process.platform === "win32") {
    const parts = pattern.replace(/\\/g, "/").split("/");
    const first = parts.findIndex((part) => /[*?[]/.test(part));
    const cwd = `${parts.slice(0, first).join("/")}/`;
    try {
      return [...new Bun.Glob(parts.slice(first).join("/")).scanSync({ cwd, absolute: true })].sort();
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }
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
  const knownHostnameByKey = new Map();
  for (const rec of knownEntries.values()) {
    if (!rec.host || isIpAddress(rec.host)) continue;
    for (const k of rec.keys) {
      if (!knownHostnameByKey.has(k)) knownHostnameByKey.set(k, rec.host);
    }
  }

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
    if (m.via || !m.target) continue;
    const parsed = parseTargetParts(m.target);
    const aliasEntry = sshByAlias.get(parsed.host.toLowerCase());
    if (aliasEntry?.proxyJump) continue;
    const resolvedHost = aliasEntry?.hostname || parsed.host;
    const resolvedPort = parsed.port !== "22" ? parsed.port : String(aliasEntry?.port || "22");
    connectedTargets.push({ name: m.name, host: resolvedHost, port: resolvedPort, alias: parsed.host });
    addTarget(resolvedHost, resolvedPort);
  }

  const lastNearby = payload.lastNearby && typeof payload.lastNearby === "object" && payload.lastNearby.host ? payload.lastNearby : null;
  let lastNearbyTarget = null;
  if (lastNearby) {
    const aliasName = lastNearby.useAlias ? String(lastNearby.useAlias).toLowerCase() : null;
    const aliasEntry = sshByAlias.get(aliasName || String(lastNearby.host).toLowerCase());
    const probeHost = String(aliasEntry?.hostname || lastNearby.host).trim();
    const probePort = String(lastNearby.port || aliasEntry?.port || "22");
    if (probeHost && !aliasEntry?.proxyJump && (!aliasName || (aliasEntry &&
      String(aliasEntry.port || "22") === probePort && (aliasEntry.user || "") === lastNearby.user))) {
      lastNearbyTarget = { host: probeHost, port: probePort };
      addTarget(probeHost, probePort);
    }
  }

  const targetList = [...probeTargets.entries()];
  const liveByTarget = new Map();
  const ipByHost = new Map();
  const ifaceByIp = new Map();
  const hostnameByIp = new Map();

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
    if (ip && keys.length > 0 && !hostnameByIp.has(ip)) {
      hostnameByIp.set(ip, await resolveHostname(ip));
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

  const verifiedHostnameFor = (liveKeys, ip) => {
    for (const k of liveKeys ?? []) {
      const khName = knownHostnameByKey.get(k);
      if (khName) return khName;
    }
    return ip ? (hostnameByIp.get(ip) ?? null) : null;
  };

  const connectedKeys = new Set();
  const connectedNetworks = Object.create(null);
  for (const ct of connectedTargets) {
    const key = `${ct.host.toLowerCase()}:${ct.port}`;
    /** @type {string[]} */
    const liveKeys = liveByTarget.get(key) ?? [];
    const ip = ipByHost.get(ct.host.toLowerCase()) ?? null;
    const iface = ip ? (ifaceByIp.get(ip) ?? null) : null;
    const { expected, revoked } = await collectExpectedForNames([ct.host, ct.alias], ct.port);
    const verified = evaluateProbe(ct, liveKeys, expected, revoked, ip).status === "verified";
    const hostKeys = verified ? liveKeys.filter((k) => expected.has(k)) : [];
    for (const k of hostKeys) connectedKeys.add(k);
    connectedNetworks[ct.name] = {
      ...classifyNetwork(ct.host, ip, iface, null),
      resolvedIp: ip,
      resolvedHostname: verified ? verifiedHostnameFor(hostKeys, ip) : null,
      hostKeys,
    };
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
    const resolvedHostname = verdict.connectable ? verifiedHostnameFor(liveKeys, ip) : null;
    const result = { ...verdict, liveKeys, resolvedIp: ip, resolvedHostname, iface, network };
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
    probeById[c.id] = { ...verdict, liveKeys: [], resolvedIp: null, resolvedHostname: null, iface: null, network };
  });

  let lastNearbyProbe = null;
  if (lastNearby && lastNearbyTarget) {
    const key = `${lastNearbyTarget.host.toLowerCase()}:${lastNearbyTarget.port}`;
    const liveKeys = liveByTarget.get(key) ?? [];
    const ip = ipByHost.get(lastNearbyTarget.host.toLowerCase()) ?? null;
    const iface = ip ? (ifaceByIp.get(ip) ?? null) : null;
    const network = classifyNetwork(lastNearbyTarget.host, ip, iface, null);
    const lookupNames = [...new Set([lastNearbyTarget.host, lastNearby.host, lastNearby.ip, ip, lastNearby.useAlias].filter(Boolean))];
    const { expected, revoked } = await collectExpectedForNames(lookupNames, lastNearbyTarget.port);
    const savedKeys = Array.isArray(lastNearby.hostKeys) ? lastNearby.hostKeys.filter(Boolean) : [];
    const savedVerdict = evaluateProbe({ host: lastNearbyTarget.host }, liveKeys, savedKeys, revoked, ip);
    const verifiedSavedKey = savedKeys.length > 0 && savedVerdict.status === "verified";
    lastNearbyProbe = {
      status: savedVerdict.status,
      connectable: verifiedSavedKey && network.kind === "local",
      reason: savedVerdict.reason,
      verifiedSavedKey,
      liveKeys,
      revokedKeys: [...revoked],
      knownExpectedKeys: [...expected],
      resolvedIp: ip,
      resolvedHostname: verifiedSavedKey ? verifiedHostnameFor(liveKeys, ip) : null,
      iface,
      network,
    };
  }

  const { hiddenConnectedIds, dedupedIds } = dedupeByHostKeys(candidates, probeById, connectedKeys);

  const results = {};
  for (const [id, r] of Object.entries(probeById)) {
    results[id] = {
      status: r.status,
      connectable: r.connectable,
      reason: r.reason,
      keyCount: r.liveKeys?.length ?? 0,
      resolvedIp: r.resolvedIp ?? null,
      resolvedHostname: r.resolvedHostname ?? null,
      iface: r.iface ?? null,
      network: r.network,
    };
  }

  process.stdout.write(
    JSON.stringify({
      scannedAt: Date.now(),
      results,
      connectedNetworks,
      lastNearbyProbe,
      hiddenConnectedIds: [...hiddenConnectedIds],
      dedupedIds: [...dedupedIds],
    }),
  );
}

main().catch((err) => {
  process.stderr.write(String(err?.message ?? err));
  process.exit(1);
});
