import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isRecord, readJson } from "../../shared/data.js";
import { pveTarget } from "./context.js";
export class HubFailure extends Error {
}
function publisher(cfg) {
    const path = join(dirname(cfg.cache), "publisher");
    if (!existsSync(path)) {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        writeFileSync(path, randomUUID(), { flag: "wx", mode: 0o600 });
    }
    const writer = readFileSync(path, "utf8");
    if (!/^[a-f0-9-]{36}$/.test(writer))
        throw new HubFailure("Invalid local publisher ID. Restore it or choose a new device name.");
    return writer;
}
export function hubRequest(cfg, data) {
    const target = pveTarget.exec(cfg.hub);
    if (!target?.[1] || !target[2])
        throw new HubFailure("Invalid PVE target.");
    const previous = readJson(cfg.cache, null);
    const revision = isRecord(previous) && previous.hub === cfg.hub && previous.cwd === cfg.cwd
        && Number.isSafeInteger(previous.revision) ? previous.revision : 0;
    const body = JSON.stringify({ version: 1, project: cfg.project, device: cfg.device, writer: publisher(cfg), data, revision });
    if (Buffer.byteLength(body) > 2 ** 20 + 4096)
        throw new HubFailure("Snapshot too large. Select fewer notes.");
    const args = [
        "-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes", "-oConnectTimeout=8", "-oClearAllForwardings=yes",
        "-oForwardAgent=no", "--", target[1], "/usr/sbin/pct", "exec", target[2], "--keep-env", "0", "--",
        "/usr/sbin/runuser", "-u", "omo-sync", "--", "/usr/bin/env", "-C", "/var/lib/omo-sync",
        "/usr/bin/python3", "-I", "/usr/local/lib/omo-sync/hub.py",
    ];
    return new Promise((resolve, reject) => {
        const child = execFile("ssh", args, { timeout: 25_000, maxBuffer: 17 * 2 ** 20, encoding: "utf8" }, (err, out) => {
            if (err)
                return reject(new HubFailure("PVE unavailable. Check SSH alias, host key, CT and permissions. Cached history retained."));
            try {
                const reply = JSON.parse(out);
                if (isRecord(reply) && reply.error === "conflict")
                    return reject(new HubFailure("Publication conflict. After a lost reply, fetch before retrying. For another computer choose a unique device name."));
                if (isRecord(reply) && reply.version === 1 && Array.isArray(reply.peers) && reply.peers.length <= 16
                    && typeof reply.revision === "number" && Number.isSafeInteger(reply.revision) && reply.revision >= 0) {
                    return resolve({ peers: reply.peers, revision: reply.revision });
                }
                reject(new HubFailure("Hub rejected request. Check storage, snapshot size and format."));
            }
            catch {
                reject(new HubFailure("Invalid PVE reply. Cached history retained."));
            }
        });
        child.stdin?.on("error", () => reject(new HubFailure("PVE input closed before transfer.")));
        child.stdin?.end(body);
    });
}
