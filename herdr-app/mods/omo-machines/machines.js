export const shellArg = (target) =>
  /^[a-z0-9_@%+=:,./-]+$/i.test(target) ? target : "'" + target.replace(/'/g, "'\\''") + "'";

export function validateTarget(raw) {
  const target = String(raw ?? "").trim();
  if (!target) return { ok: false, error: "Enter a host or user@host." };
  if (/[\s\x00-\x1f\x7f]/.test(target)) return { ok: false, error: "Target cannot contain spaces or control characters." };
  if (target.startsWith("-")) return { ok: false, error: "Target cannot start with '-'." };
  return { ok: true, target };
}

export function validateUser(raw) {
  const user = String(raw ?? "").trim();
  if (!user) return { ok: true, user: "" };
  if (/[\s@:\x00-\x1f\x7f]/.test(user) || user.startsWith("-")) {
    return { ok: false, error: "Invalid username." };
  }
  return { ok: true, user };
}

export function validatePort(raw) {
  const port = String(raw ?? "").trim();
  if (!port) return { ok: true, port: "22" };
  if (!/^\d+$/.test(port)) return { ok: false, error: "Port must be a number (1–65535)." };
  const n = Number(port);
  if (n < 1 || n > 65535) return { ok: false, error: "Port must be between 1 and 65535." };
  return { ok: true, port: String(n) };
}

export function buildAddCommand(spec = {}) {
  const name = String(spec.name ?? "").trim();
  const session = String(spec.session ?? "").trim();
  const via = String(spec.via ?? "").trim();
  const install = Boolean(spec.install);

  if (name && (/[\x00-\x1f\x7f]/.test(name) || name.startsWith("-"))) {
    return { ok: false, error: "Label cannot start with '-' or contain control characters." };
  }
  if (session && (/[\s\x00-\x1f\x7f]/.test(session) || session.startsWith("-"))) {
    return { ok: false, error: "Session cannot contain spaces or start with '-'." };
  }

  let target = "";
  const args = ["machine", "add"];

  if (via) {
    if (!name) return { ok: false, error: "Custom --via command requires a Label (--name)." };
    target = name;
    args.push("--via", via, "--name", name);
  } else {
    const rawHost = String(spec.host ?? "").trim();
    const checkedHost = validateTarget(rawHost);
    if (!checkedHost.ok) return checkedHost;
    const checkedUser = validateUser(spec.user ?? "");
    if (!checkedUser.ok) return checkedUser;
    const checkedPort = validatePort(spec.port ?? "");
    if (!checkedPort.ok) return checkedPort;

    const sameAsAlias =
      Boolean(spec.useAlias) &&
      checkedHost.target === String(spec.origHost ?? "") &&
      checkedUser.user === String(spec.origUser ?? "") &&
      checkedPort.port === String(spec.origPort || "22");

    if (sameAsAlias) {
      target = String(spec.useAlias);
      if (!validateTarget(target).ok) return { ok: false, error: "Invalid SSH alias." };
    } else {
      const parts = parseTargetParts(checkedHost.target);
      const user = checkedUser.user || parts.user;
      const port = validatePort(checkedPort.port === "22" ? parts.port : checkedPort.port);
      if (!port.ok) return port;
      if (!validateTarget(parts.host).ok || !validateUser(user).ok) return { ok: false, error: "Invalid SSH target." };
      const host = parts.host.includes(":") && port.port !== "22" ? `[${parts.host}]` : parts.host;
      target = `${user ? `${user}@` : ""}${host}${port.port === "22" ? "" : `:${port.port}`}`;
    }
    args.push(target);
    if (name) args.push("--name", name);
  }

  if (session) args.push("--session", session);
  if (install) args.push("--install");

  return {
    ok: true,
    target,
    args,
    command: `hc ${args.map(shellArg).join(" ")}`,
  };
}

export function isTailscaleHost(host) {
  const h = String(host ?? "").trim().toLowerCase();
  if (!h) return false;
  if (h.endsWith(".ts.net")) return true;
  if (h.startsWith("fd7a:115c:a1e0:")) return true;
  const m = h.match(/^100\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const b = Number(m[1]);
  return b >= 64 && b <= 127 && Number(m[2]) <= 255 && Number(m[3]) <= 255;
}

export function isPrivateHost(host) {
  const h = String(host ?? "").trim().toLowerCase();
  if (!h || isTailscaleHost(h)) return false;
  if (h.endsWith(".local")) return true;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  if (/^(fc|fd|fe[89ab])[0-9a-f]*:/i.test(h)) return true;
  return false;
}

export function classifyNetwork(host, resolvedIp = null, iface = null, proxyJump = null) {
  if (isTailscaleHost(host) || isTailscaleHost(resolvedIp)) {
    return { kind: "vpn", label: "Tailscale / VPN" };
  }
  if (iface && /^(utun|tun|tap|wg|ppp|tailscale|zt)/i.test(String(iface).trim())) {
    return { kind: "vpn", label: "Tailscale / VPN" };
  }
  if (proxyJump) {
    return { kind: "jump", label: "Via jump" };
  }
  if (isPrivateHost(host) || isPrivateHost(resolvedIp)) {
    return { kind: "local", label: "Local / LAN" };
  }
  return { kind: "remote", label: "Remote" };
}

const EXCLUDED_KNOWN_HOSTS = new Set([
  "localhost",
  "::1",
  "0.0.0.0",
  "github.com",
  "gist.github.com",
  "ssh.github.com",
  "gitlab.com",
  "bitbucket.org",
  "ssh.dev.azure.com",
  "vs-ssh.visualstudio.com",
  "codeberg.org",
  "gitea.com",
  "sr.ht",
]);

export function isExcludedKnownHost(host) {
  const h = String(host ?? "").trim().toLowerCase();
  if (!h || /[*?!|]/.test(h)) return true;
  if (EXCLUDED_KNOWN_HOSTS.has(h)) return true;
  if (h.startsWith("127.")) return true;
  if (h.includes("%")) return true;
  return false;
}

export function parseKnownHosts(text) {
  const entries = new Map();
  let hashedCount = 0;
  for (const raw of (text ?? "").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    let parts = line.split(/\s+/);
    let marker = null;
    if (parts[0]?.startsWith("@")) {
      marker = parts[0];
      parts = parts.slice(1);
    }
    if (parts.length < 3) continue;
    const [hostField, keyType, keyData] = parts;
    if (marker === "@cert-authority") continue;
    if (hostField.startsWith("|")) {
      hashedCount++;
      continue;
    }
    const key = `${keyType} ${keyData}`;
    for (const token of hostField.split(",")) {
      if (!token || token.startsWith("!")) continue;
      const bracketed = token.match(/^\[(.+)\]:(\d+)$/);
      const host = (bracketed ? bracketed[1] : token).trim();
      const port = bracketed ? bracketed[2] : "22";
      if (!host || /[*?]/.test(host)) continue;
      const id = `${host.toLowerCase()}:${port}`;
      let rec = entries.get(id);
      if (!rec) {
        rec = { host, port, keys: new Set(), revoked: new Set() };
        entries.set(id, rec);
      }
      if (marker === "@revoked") {
        rec.revoked.add(key);
        rec.keys.delete(key);
      } else if (!rec.revoked.has(key)) {
        rec.keys.add(key);
      }
    }
  }
  return { entries, hashedCount };
}

export function resolveIncludePaths(value, homeDir) {
  return (value.match(/"[^"]*"|\S+/g) ?? [])
    .map((p) => p.replace(/^"|"$/g, ""))
    .map((p) =>
      p.startsWith("~/")
        ? `${homeDir}/${p.slice(2)}`
        : p.startsWith("/") || /^[a-z]:[\\/]/i.test(p)
          ? p
          : `${homeDir}/.ssh/${p}`,
    );
}

function matchGlob(name, pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`).test(name);
}

function matchesHostPatterns(name, patterns) {
  let matched = false;
  for (const pat of patterns) {
    if (!pat) continue;
    if (pat.startsWith("!")) {
      if (matchGlob(name, pat.slice(1))) return false;
    } else if (matchGlob(name, pat)) {
      matched = true;
    }
  }
  return matched;
}

async function collectBlocks(text, readFile, expandGlob, homeDir, state, depth = 0) {
  let cur = null;
  for (const raw of (text ?? "").split("\n")) {
    const m = raw.trim().match(/^([^\s#=]+)\s*=?\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "host") {
      const patterns = value.split(/\s+/).filter(Boolean);
      cur = patterns.length ? { id: state.blocks.length, patterns, hostname: null, user: null, port: null, proxyJump: null } : null;
      if (cur) {
        state.blocks.push(cur);
        for (const token of patterns) {
          if (!/[*?!]/.test(token) && !state.seenNames.has(token)) {
            state.seenNames.add(token);
            state.names.push(token);
          }
        }
      }
    } else if (key === "match") {
      cur = null;
    } else if (key === "include" && depth < 16) {
      for (const p of resolveIncludePaths(value, homeDir)) {
        const files = /[*?[]/.test(p) ? await expandGlob(p) : [p];
        for (const f of files) {
          const content = await readFile(f);
          if (content) await collectBlocks(content, readFile, expandGlob, homeDir, state, depth + 1);
        }
      }
    } else if (cur && key === "hostname" && cur.hostname === null) cur.hostname = value;
    else if (cur && key === "user" && cur.user === null) cur.user = value;
    else if (cur && key === "port" && cur.port === null) cur.port = value;
    else if (cur && key === "proxyjump" && cur.proxyJump === null) cur.proxyJump = value;
  }
}

export async function parseSshConfig(text, readFile, expandGlob, homeDir) {
  const state = { blocks: [], names: [], seenNames: new Set() };
  await collectBlocks(text, readFile, expandGlob, homeDir, state, 0);

  const hosts = [];
  for (const alias of state.names) {
    let hostname = null;
    let hostDefBlock = null;
    let user = null;
    let port = null;
    let proxyJump = null;
    for (const block of state.blocks) {
      if (!matchesHostPatterns(alias, block.patterns)) continue;
      if (hostname === null && block.hostname !== null) {
        hostname = block.hostname;
        hostDefBlock = block.id;
      }
      if (user === null && block.user !== null) user = block.user;
      if (port === null && block.port !== null) port = block.port;
      if (proxyJump === null && block.proxyJump !== null) proxyJump = block.proxyJump;
    }
    const sameRoute = (existing) =>
      existing.hostname === hostname &&
      (existing.user ?? null) === (user ?? null) &&
      (existing.port ?? "22") === (port ?? "22") &&
      (existing.proxyJump ?? null) === (proxyJump ?? null);

    const duplicateOf =
      hostname !== null
        ? hosts.find(
            (existing) =>
              sameRoute(existing) &&
              ((hostDefBlock !== null && existing._hostDefBlock === hostDefBlock) || alias === hostname),
          )
        : null;

    if (duplicateOf) {
      if (!duplicateOf.aliases.includes(alias)) duplicateOf.aliases.push(alias);
    } else {
      hosts.push({ alias, aliases: [], hostname, user, port, proxyJump, _hostDefBlock: hostDefBlock });
    }
  }
  return hosts.map(({ _hostDefBlock, ...rest }) => rest);
}

export function isIpAddress(value) {
  const s = String(value ?? "").trim().replace(/^\[|\]$/g, "");
  if (!s) return false;
  const v4 = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) return v4.slice(1).every((o) => Number(o) <= 255);
  return (s.match(/:/g)?.length ?? 0) >= 2 && /^[0-9a-f:.]+$/i.test(s);
}

export function formatHostIp(hostname, ip) {
  const rawName = String(hostname ?? "").trim();
  const rawIp = String(ip ?? "").trim().replace(/^\[|\]$/g, "");
  const cleanIp = isIpAddress(rawIp) ? rawIp : "";
  if (!rawName || isIpAddress(rawName)) {
    return cleanIp || rawName;
  }
  if (!cleanIp || norm(rawName) === norm(cleanIp)) {
    return rawName;
  }
  return `${rawName} (${cleanIp})`;
}

export function parseTargetParts(rawTarget, defaultPort = "22") {
  const s = String(rawTarget ?? "").trim();
  if (!s) return { user: "", host: "", port: String(defaultPort || "22") };
  const at = s.lastIndexOf("@");
  const user = at >= 0 ? s.slice(0, at) : "";
  const rest = at >= 0 ? s.slice(at + 1) : s;
  const bracketed = rest.match(/^\[(.+)\]:(\d+)$/);
  if (bracketed) return { user, host: bracketed[1], port: bracketed[2] };
  if (rest.startsWith("[") && rest.endsWith("]")) return { user, host: rest.slice(1, -1), port: String(defaultPort || "22") };
  const singleColon = rest.indexOf(":") === rest.lastIndexOf(":") ? rest.match(/^([^:]+):(\d+)$/) : null;
  if (singleColon) return { user, host: singleColon[1], port: singleColon[2] };
  return { user, host: rest, port: String(defaultPort || "22") };
}

export function machineDisplayName(machine, net = null) {
  const name = String(machine?.name ?? "").trim();
  const host = String(machine?.host ?? "").trim();
  const parsed = parseTargetParts(machine?.target, "22");
  const ip =
    (isIpAddress(net?.resolvedIp) ? net.resolvedIp : null) ||
    (isIpAddress(parsed.host) ? parsed.host : null) ||
    (isIpAddress(host) ? host : null) ||
    (isIpAddress(name) ? name : null);
  const resolvedHost = String(net?.resolvedHostname ?? "").trim();
  const label =
    (name && !isIpAddress(name) ? name : null) ||
    (host && !isIpAddress(host) ? host : null) ||
    (resolvedHost && !isIpAddress(resolvedHost) ? resolvedHost : null) ||
    (parsed.host && !isIpAddress(parsed.host) ? parsed.host : null) ||
    name ||
    host ||
    ip ||
    "";
  return formatHostIp(label, ip);
}

export function candidateDisplayName(candidate, probe = null) {
  const alias = String(candidate?.alias ?? "").trim();
  const host = String(candidate?.host ?? "").trim();
  const hostname = String(candidate?.hostname ?? "").trim();
  const trustedProbe = Boolean(probe?.connectable && probe?.status !== "mismatch" && probe?.status !== "unverified");
  const resolvedIp = isIpAddress(probe?.resolvedIp) ? probe.resolvedIp : null;
  const staticIp = isIpAddress(host) ? host : isIpAddress(hostname) ? hostname : isIpAddress(alias) ? alias : null;
  const ip = resolvedIp || staticIp;
  const resolvedHostname =
    trustedProbe && probe?.resolvedHostname && !isIpAddress(probe.resolvedHostname)
      ? String(probe.resolvedHostname).trim()
      : "";
  const label =
    (alias && !isIpAddress(alias) ? alias : null) ||
    (resolvedHostname || null) ||
    (hostname && !isIpAddress(hostname) ? hostname : null) ||
    (host && !isIpAddress(host) ? host : null) ||
    alias ||
    ip ||
    "";
  return formatHostIp(label, ip);
}

export function hostTarget(h) {
  if (!h) return "";
  const host = h.hostname || (h.user || (h.port && h.port !== "22") ? h.alias : "");
  if (!host) return "";
  const base = [h.user, host].filter(Boolean).join("@");
  return h.port && h.port !== "22" ? `${base}:${h.port}` : base;
}

export function hostSubtitle(h) {
  const target = hostTarget(h);
  if (target) return target;
  return h?.aliases?.length ? `also ${h.aliases.join(", ")}` : "";
}

const norm = (v) => String(v ?? "").trim().toLowerCase();

export function isHostAdded(h, added) {
  const alias = norm(h?.alias);
  const aliases = (h?.aliases ?? []).map(norm);
  const formatted = norm(hostTarget(h));
  const plainHost = norm(h?.hostname || h?.host);
  const hUser = norm(h?.user);
  const hPort = h?.port && h.port !== "22" ? String(h.port) : "";

  for (const m of added ?? []) {
    if (m.temporary) continue;
    const mName = norm(m.name);
    const mTarget = norm(m.target);
    const mHost = norm(m.host);
    const mp = parseTargetParts(mTarget);

    if (hUser && mp.user && hUser !== mp.user) continue;
    if (alias && (mTarget === alias || mName === alias || mHost === alias)) return true;
    if (aliases.some((a) => a && (mTarget === a || mName === a))) return true;
    if ((hPort || "22") !== mp.port) continue;
    if (formatted && mTarget === formatted) return true;
    if (!hUser && !mp.user && plainHost && (mTarget === plainHost || mName === plainHost)) return true;
    if (plainHost && mp.host === plainHost && (!hUser || !mp.user || hUser === mp.user) && (hPort || "22") === (mp.port || "22")) {
      return true;
    }
  }
  return false;
}

export function mergeCandidates(sshHosts, knownEntries, added = []) {
  const liveAdded = (added ?? []).filter((m) => !m.temporary);
  const candidates = [];
  const coveredKeys = new Set();

  for (const h of sshHosts ?? []) {
    const port = h.port ? String(h.port) : "22";
    const probeHost = h.hostname || h.alias;
    const names = [h.alias, ...(h.aliases ?? []), ...(h.hostname ? [h.hostname] : [])];
    for (const n of names) coveredKeys.add(`${norm(n)}:${port}`);
    if (isHostAdded(h, liveAdded)) continue;
    candidates.push({
      id: `cfg:${h.alias}`,
      alias: h.alias,
      aliases: h.aliases ?? [],
      host: probeHost,
      hostname: h.hostname ?? null,
      user: h.user ?? null,
      port,
      proxyJump: h.proxyJump ?? null,
      source: "ssh-config",
      hasExplicitUser: Boolean(h.user),
    });
  }

  const knownList = knownEntries instanceof Map ? [...knownEntries.values()] : (knownEntries ?? []);
  for (const entry of knownList) {
    const port = entry.port ? String(entry.port) : "22";
    const hostKey = `${norm(entry.host)}:${port}`;
    if (isExcludedKnownHost(entry.host)) continue;
    if (coveredKeys.has(hostKey)) continue;
    const pseudo = { alias: entry.host, aliases: [], hostname: entry.host, user: null, port };
    if (isHostAdded(pseudo, liveAdded)) continue;
    coveredKeys.add(hostKey);
    candidates.push({
      id: `kh:${hostKey}`,
      alias: entry.host,
      aliases: [],
      host: entry.host,
      hostname: entry.host,
      user: null,
      port,
      proxyJump: null,
      source: "known-hosts",
      hasExplicitUser: false,
    });
  }

  return candidates;
}

/** @param {Iterable<string>} revokedKeys */
export function evaluateProbe(candidate, liveKeys, expectedKeys, revokedKeys = [], resolvedIp = null) {
  const live = [...new Set(liveKeys ?? [])].filter(Boolean);
  if (live.length === 0) {
    return { status: "unreachable", connectable: false, reason: "Unreachable on current network" };
  }
  const revoked = revokedKeys instanceof Set ? revokedKeys : new Set(revokedKeys ?? []);
  if (live.some((k) => revoked.has(k))) {
    return { status: "mismatch", connectable: false, reason: "Host key is revoked" };
  }
  const expected = expectedKeys instanceof Set ? expectedKeys : new Set(expectedKeys ?? []);
  const expectedTypes = new Set([...expected].map((k) => k.split(" ")[0]));
  let matched = 0;
  let mismatched = 0;
  for (const k of live) {
    const kType = k.split(" ")[0];
    if (expected.has(k)) matched++;
    else if (expectedTypes.has(kType)) mismatched++;
  }
  if (mismatched > 0) {
    return { status: "mismatch", connectable: false, reason: "Different host key (other network/site)" };
  }
  if (matched > 0) {
    return { status: "verified", connectable: true, reason: "Host key verified" };
  }
  if (expected.size > 0) {
    return { status: "mismatch", connectable: false, reason: "Host key does not match known_hosts" };
  }
  if (isTailscaleHost(candidate.host) || isTailscaleHost(resolvedIp)) {
    return { status: "tailnet", connectable: true, reason: "Reachable on Tailscale" };
  }
  if (isPrivateHost(candidate.host) || isPrivateHost(resolvedIp)) {
    return { status: "unverified", connectable: false, reason: "Private IP has no verified known_hosts key" };
  }
  return { status: "reachable", connectable: true, reason: "Reachable SSH host" };
}

export function resolveProxyJumpStatus(candidate, jumpProbe) {
  if (!jumpProbe) {
    return { status: "unreachable", connectable: false, reason: `Jump host ${candidate.proxyJump} unreachable` };
  }
  if (jumpProbe.status === "mismatch") {
    return { status: "mismatch", connectable: false, reason: `Jump host ${candidate.proxyJump} key mismatch` };
  }
  if (jumpProbe.connectable) {
    return { status: "via-jump", connectable: true, reason: `Via ${candidate.proxyJump}` };
  }
  return { status: "unreachable", connectable: false, reason: `Jump host ${candidate.proxyJump} unreachable` };
}

export function dedupeByHostKeys(candidates, probeById, connectedKeys) {
  const connSet = connectedKeys instanceof Set ? connectedKeys : new Set(connectedKeys ?? []);
  const hiddenConnectedIds = new Set();
  const dedupedIds = new Set();
  const seenKeyOwners = new Map();

  const ordered = [...candidates].sort((a, b) => {
    const srcRank = (c) => (c.source === "ssh-config" ? 0 : 1);
    return srcRank(a) - srcRank(b) || norm(a.alias).localeCompare(norm(b.alias));
  });

  for (const c of ordered) {
    const p = probeById[c.id];
    const keys = p?.liveKeys ?? [];
    if (!keys.length) continue;
    if (keys.some((k) => connSet.has(k))) {
      hiddenConnectedIds.add(c.id);
      continue;
    }
    if (!p?.connectable) continue;
    const owner = keys.map((k) => seenKeyOwners.get(k)).find(Boolean);
    if (owner && owner !== c.id) {
      dedupedIds.add(c.id);
      continue;
    }
    for (const k of keys) seenKeyOwners.set(k, c.id);
  }
  return { hiddenConnectedIds, dedupedIds };
}

export function formatConnectTarget(candidate, typedUser = "") {
  const user = String(typedUser ?? "").trim();
  const port = candidate?.port && String(candidate.port) !== "22" ? String(candidate.port) : "";
  if (candidate?.source === "ssh-config" && !user) {
    return candidate.alias;
  }
  const host = candidate?.host || candidate?.alias || "";
  const withUser = user ? `${user}@${host}` : host;
  return port ? `${withUser}:${port}` : withUser;
}

export function candidateNetwork(candidate, probe) {
  if (probe?.network) return probe.network;
  return classifyNetwork(candidate?.host, probe?.resolvedIp ?? null, probe?.iface ?? null, candidate?.proxyJump ?? null);
}

const NETWORK_GROUP_ORDER = [
  { kind: "local", label: "Local / LAN" },
  { kind: "vpn", label: "Tailscale / VPN" },
  { kind: "jump", label: "Via jump" },
  { kind: "remote", label: "Remote" },
];

export function groupCandidatesByNetwork(candidates, probeResults) {
  const buckets = new Map(NETWORK_GROUP_ORDER.map((g) => [g.kind, []]));
  for (const c of candidates ?? []) {
    const net = candidateNetwork(c, probeResults?.[c.id]);
    const list = buckets.get(net.kind) ?? buckets.get("remote");
    list.push(c);
  }
  return NETWORK_GROUP_ORDER.map((g) => ({
    kind: g.kind,
    label: g.label,
    items: buckets.get(g.kind) ?? [],
  })).filter((g) => g.items.length > 0);
}

export function machineStatus(m) {
  const state = norm(m?.state || "unknown");
  if (state === "connected" || state === "online") return { label: "connected", tone: "done", connected: true };
  if (state === "connecting" || state === "reconnecting") return { label: state, tone: "working", connected: false };
  return { label: state.replace(/[_-]+/g, " "), tone: "blocked", connected: false };
}

const statusRank = (m) => {
  const s = norm(m?.state);
  if (s === "connected" || s === "online") return 0;
  if (s === "connecting" || s === "reconnecting") return 1;
  if (s === "needs_login") return 2;
  return 3;
};

export function splitMachines(added, sshHosts, query = "", opts = {}) {
  const live = (added ?? []).filter((m) => !m.temporary);
  const q = norm(query);
  const sortedConfigured = [...live].sort((a, b) => statusRank(a) - statusRank(b) || norm(a.name).localeCompare(norm(b.name)));

  const knownEntries = opts.knownEntries ?? null;
  const probeResults = opts.probeResults ?? null;
  const connectedNetworks = opts.connectedNetworks ?? null;
  const hiddenConnectedIds = opts.hiddenConnectedIds ?? new Set();
  const dedupedIds = opts.dedupedIds ?? new Set();
  const netFilter = opts.netFilter ?? "all";

  const rawCandidates = mergeCandidates(sshHosts, knownEntries, live);

  const visibleCandidates = rawCandidates
    .filter((c) => !hiddenConnectedIds.has(c.id) && !dedupedIds.has(c.id))
    .sort((a, b) => {
      const pa = probeResults?.[a.id];
      const pb = probeResults?.[b.id];
      const rank = (c, p) => {
        if (p?.connectable) return c.source === "ssh-config" ? 0 : 1;
        if (p?.status === "mismatch") return 4;
        return c.source === "ssh-config" ? 2 : 3;
      };
      return rank(a, pa) - rank(b, pb) || norm(a.alias).localeCompare(norm(b.alias));
    });

  const matchesQuery = (c) => {
    if (!q) return true;
    const p = probeResults?.[c.id];
    const net = candidateNetwork(c, p);
    const trustedHost = p?.connectable && p?.status !== "mismatch" && p?.status !== "unverified" ? p?.resolvedHostname : null;
    return [
      c.alias,
      ...(c.aliases ?? []),
      c.user,
      c.host,
      c.hostname,
      c.port,
      c.proxyJump,
      hostTarget(c),
      candidateDisplayName(c, p),
      net.label,
      net.kind,
      p?.resolvedIp,
      trustedHost,
    ].some((v) => norm(v).includes(q));
  };

  const matchesNet = (c) => {
    if (netFilter === "all") return true;
    return candidateNetwork(c, probeResults?.[c.id]).kind === netFilter;
  };

  const configured = q
    ? sortedConfigured.filter((m) => {
        const net = connectedNetworks?.[m.name] ?? null;
        return [
          m.name,
          m.target,
          m.host,
          m.state,
          m.version,
          machineDisplayName(m, net),
          net?.resolvedIp,
          net?.resolvedHostname,
        ].some((v) => norm(v).includes(q));
      })
    : sortedConfigured;

  const detectedAll = visibleCandidates.filter((c) => probeResults?.[c.id]?.connectable);
  const otherAll = visibleCandidates.filter((c) => !probeResults?.[c.id]?.connectable && probeResults?.[c.id]?.status !== "mismatch");
  const mismatchedAll = visibleCandidates.filter((c) => probeResults?.[c.id]?.status === "mismatch");

  const byNetwork = { local: 0, vpn: 0, jump: 0, remote: 0 };
  for (const c of detectedAll) {
    const kind = candidateNetwork(c, probeResults?.[c.id]).kind;
    byNetwork[kind] = (byNetwork[kind] ?? 0) + 1;
  }

  const available = detectedAll.filter((c) => matchesQuery(c) && matchesNet(c));
  const other = otherAll.filter((c) => matchesQuery(c) && matchesNet(c));
  const mismatched = mismatchedAll.filter((c) => matchesQuery(c) && matchesNet(c));

  const connectedCount = live.filter((m) => machineStatus(m).connected).length;
  return {
    configured,
    available,
    other,
    mismatched,
    groups: groupCandidatesByNetwork(available, probeResults),
    counts: {
      totalConfigured: live.length,
      connectedCount,
      offlineCount: live.length - connectedCount,
      totalAvailable: detectedAll.length,
      totalOther: otherAll.length,
      totalMismatched: mismatchedAll.length,
      byNetwork,
    },
  };
}

export function olderCore(remote, local) {
  const parse = (v) => /^(\d+)\.(\d+)\.(\d+)(?:-([^+]+))?(?:\+.*)?$/.exec(v ?? "");
  const a = parse(remote);
  const b = parse(local);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) {
    if (+a[i] !== +b[i]) return +a[i] < +b[i];
  }
  if (!a[4] || !b[4]) return Boolean(a[4] && !b[4]);
  const x = a[4].split(".");
  const y = b[4].split(".");
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    if (x[i] === undefined || y[i] === undefined) return x[i] === undefined;
    const xn = /^\d+$/.test(x[i]);
    const yn = /^\d+$/.test(y[i]);
    return xn && yn ? +x[i] < +y[i] : xn !== yn ? xn : x[i] < y[i];
  }
  return false;
}

export function isRebuilt(machine) {
  return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
}

export function needsInteractiveAuth(why) {
  return (
    ["hc_missing", "incompatible", "login_needed", "needs_login", "auth_failed", "host_key"].includes(why?.kind) ||
    /password|passphrase|host key|permission denied|login/i.test(why?.message ?? "")
  );
}

export function buildNearbyRecord(input = {}) {
  if (!input || input.via || input.proxyJump) return null;
  const keys = input.hostKeys;
  if (!Array.isArray(keys)) return null;
  const hostKeys = [...new Set(keys.filter((k) => typeof k === "string" && k.trim()))];
  if (hostKeys.length === 0) return null;

  const rawTarget = String(input.target ?? "").trim();
  const parsed = parseTargetParts(rawTarget, input.port || "22");
  const useAlias = input.useAlias ? String(input.useAlias).trim() : null;
  const host = String(input.host || parsed.host || "").trim();
  if (!host) return null;

  const user = String(input.user ?? parsed.user ?? "").trim();
  const portCheck = validatePort(input.port ?? parsed.port ?? "22");
  if (!portCheck.ok) return null;
  const port = portCheck.port;
  const name = String(input.name ?? "").trim();
  const session = String(input.session ?? "").trim();
  const install = Boolean(input.install);

  const ip =
    (isIpAddress(input.ip) ? String(input.ip).trim().replace(/^\[|\]$/g, "") : null) ||
    (isIpAddress(input.network?.resolvedIp) ? String(input.network.resolvedIp).trim().replace(/^\[|\]$/g, "") : null) ||
    (isIpAddress(host) ? host.replace(/^\[|\]$/g, "") : null);

  const network = input.network?.kind
    ? input.network
    : classifyNetwork(host, ip, input.iface ?? null, input.proxyJump ?? null);
  if (network.kind !== "local") return null;

  const built = buildAddCommand({
    useAlias,
    origHost: useAlias ? host : "",
    origUser: useAlias ? user : "",
    origPort: useAlias ? port : "22",
    host,
    user,
    port,
    name,
    session,
    install,
  });
  if (!built.ok || (rawTarget && built.target !== rawTarget)) return null;

  const rawHostname = String(input.hostname ?? "").trim();
  const hostname =
    (rawHostname && !isIpAddress(rawHostname) ? rawHostname : "") ||
    (name && !isIpAddress(name) ? name : "") ||
    (useAlias && !isIpAddress(useAlias) ? useAlias : "") ||
    (!isIpAddress(host) ? host : "");

  return {
    version: 1,
    target: built.target,
    args: built.args,
    command: built.command,
    name,
    hostname,
    host,
    ip: ip ?? "",
    user,
    port,
    session,
    install,
    useAlias,
    networkKind: "local",
    hostKeys,
    connectedAt: Number.isFinite(input.connectedAt) ? input.connectedAt : Date.now(),
  };
}

export function parseLastNearby(raw) {
  if (!raw) return null;
  let obj = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (obj?.version !== 1 || obj.networkKind !== "local" || !obj.host || !validateTarget(obj.target).ok) return null;
  return buildNearbyRecord({ ...obj, network: null, install: obj.install === true });
}

export function findMatchingMachine(record, added) {
  if (!record) return null;
  const matches = (added ?? []).filter((m) => !m.temporary && !m.via && m.target === record.target &&
    (!record.name || m.name === record.name) && (!m.session || m.session === record.session));
  return matches.length === 1 ? matches[0] : null;
}

export function evaluateLastNearby(record, probe, opts = {}) {
  if (!record) {
    return { eligible: false, status: "none", reason: "No last nearby machine recorded" };
  }
  if (record.networkKind !== "local") {
    return { eligible: false, status: "wrong-network", reason: "Last machine was not on Local / LAN" };
  }
  const savedKeys = [...new Set((record.hostKeys ?? []).map((k) => String(k ?? "").trim()).filter(Boolean))];
  if (savedKeys.length === 0) {
    return { eligible: false, status: "unverified", reason: "No verified host key recorded for last nearby machine" };
  }

  const added = opts.added ?? [];
  const existing = findMatchingMachine(record, added);
  for (const m of added) {
    if (!existing && !m.temporary && (m.target === record.target || (record.name && m.name === record.name))) {
      return { eligible: false, status: "conflict", reason: "The configured machine has changed" };
    }
  }
  if (existing) {
    const st = machineStatus(existing);
    if (st.connected) {
      return { eligible: false, status: "already-connected", reason: "Already connected", existing };
    }
    if (st.tone === "working") {
      return { eligible: false, status: "connecting", reason: "Already connecting", existing };
    }
  }

  const connectedLiveKeys = opts.connectedLiveKeys instanceof Set ? opts.connectedLiveKeys : new Set(opts.connectedLiveKeys ?? []);
  if (savedKeys.some((k) => connectedLiveKeys.has(k))) {
    return { eligible: false, status: "already-connected", reason: "Already connected" };
  }

  if (!probe) {
    return { eligible: false, status: "pending", reason: "Waiting for local reachability and host key verification" };
  }

  const ip =
    (isIpAddress(probe.resolvedIp) ? String(probe.resolvedIp).trim().replace(/^\[|\]$/g, "") : null) ||
    (isIpAddress(record.host) ? record.host.replace(/^\[|\]$/g, "") : null);
  const network = probe.network?.kind
    ? { ...probe.network, resolvedIp: ip ?? probe.network.resolvedIp ?? null }
    : { ...classifyNetwork(record.host, ip, probe.iface ?? null, null), resolvedIp: ip };
  if (network.kind !== "local") {
    return { eligible: false, status: "wrong-network", reason: `Host is on ${network.label}, not Local / LAN`, network };
  }

  const revoked = new Set(probe.revokedKeys ?? []);
  const knownExpected = new Set(probe.knownExpectedKeys ?? []);
  if (opts.knownEntries instanceof Map) {
    const port = String(record.port || "22");
    for (const lookup of [record.host, ip, record.useAlias].filter(Boolean)) {
      const rec = opts.knownEntries.get(`${norm(lookup)}:${port}`);
      if (!rec) continue;
      for (const k of rec.keys ?? []) knownExpected.add(k);
      for (const k of rec.revoked ?? []) revoked.add(k);
    }
  }

  if (!Array.isArray(probe.liveKeys) || probe.connectable === false || probe.verifiedSavedKey === false) {
    return { eligible: false, status: probe.status || "unverified", reason: probe.reason || "Host key could not be verified", network };
  }
  for (const expected of [savedKeys, ...(knownExpected.size ? [knownExpected] : [])]) {
    const verdict = evaluateProbe(record, probe.liveKeys, expected, revoked, ip);
    if (verdict.status !== "verified") return { eligible: false, status: verdict.status, reason: verdict.reason, network };
  }

  const resolvedHostname =
    probe.resolvedHostname && !isIpAddress(probe.resolvedHostname) ? String(probe.resolvedHostname).trim() : "";
  const bestLabel =
    (record.name && !isIpAddress(record.name) ? record.name : null) ||
    (record.hostname && !isIpAddress(record.hostname) ? record.hostname : null) ||
    (resolvedHostname || null) ||
    (record.useAlias && !isIpAddress(record.useAlias) ? record.useAlias : null) ||
    record.host;
  const bestIp = ip || (isIpAddress(record.ip) ? record.ip : null);

  return {
    eligible: true,
    status: "verified",
    reason: "Host key verified on Local / LAN",
    record,
    existing: existing ?? null,
    mode: existing ? "reconnect" : "add",
    displayName: formatHostIp(bestLabel, bestIp),
    network,
    target: record.target,
    args: record.args,
    command: record.command,
  };
}
