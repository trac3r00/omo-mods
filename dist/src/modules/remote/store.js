import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";
import { isRecord, readJson, writeJsonAtomic } from "../usage/util.js";
export const DEFAULT_PORT = 47900;
export const PAIRING_TTL_MS = 10 * 60_000;
export const DEVICE_IDLE_EXPIRY_MS = 90 * 24 * 3_600_000;
const sha = (value) => createHash("sha256").update(value).digest("hex");
function sameHex(a, b) {
    const x = Buffer.from(a, "hex");
    const y = Buffer.from(b, "hex");
    return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}
export class RemoteStore {
    path;
    constructor(path) {
        this.path = path;
    }
    read() {
        const doc = readJson(this.path, {});
        const r = isRecord(doc) ? doc : {};
        return {
            enabled: r.enabled === true,
            ...(typeof r.host === "string" ? { host: r.host } : {}),
            port: typeof r.port === "number" ? r.port : DEFAULT_PORT,
            ...(typeof r.salt === "string" && typeof r.hash === "string" ? { salt: r.salt, hash: r.hash } : {}),
            devices: Array.isArray(r.devices) ? r.devices : [],
            ...(isRecord(r.pairing) && typeof r.pairing.hash === "string" && typeof r.pairing.expiresAt === "number" ? { pairing: { hash: r.pairing.hash, expiresAt: r.pairing.expiresAt } } : {}),
        };
    }
    write(state) {
        writeJsonAtomic(this.path, state, 0o600);
    }
    update(change) {
        const next = change(this.read());
        this.write(next);
        return next;
    }
    newPassphrase() {
        const passphrase = randomBytes(15).toString("base64url");
        const salt = randomBytes(16).toString("hex");
        this.update((s) => ({ ...s, salt, hash: scryptSync(passphrase, salt, 32).toString("hex") }));
        return passphrase;
    }
    newPairingCode(now) {
        const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
        this.update((s) => ({ ...s, pairing: { hash: sha(code), expiresAt: now + PAIRING_TTL_MS } }));
        return code;
    }
    /** A passphrase, or a pairing code that is used up by this call. */
    checkSecret(secret, now) {
        const state = this.read();
        const trimmed = secret.trim();
        if (/^\d{6}$/.test(trimmed) && state.pairing && state.pairing.expiresAt > now && sameHex(sha(trimmed), state.pairing.hash)) {
            this.update(({ pairing: _used, ...rest }) => rest);
            return true;
        }
        return !!state.salt && !!state.hash && sameHex(scryptSync(secret, state.salt, 32).toString("hex"), state.hash);
    }
    addDevice(name, now) {
        const token = randomBytes(32).toString("base64url");
        const device = { id: randomBytes(4).toString("hex"), name: name.slice(0, 60) || "phone", hash: sha(token), createdAt: now, lastSeen: now };
        this.update((s) => ({ ...s, devices: [...s.devices.filter((d) => now - d.lastSeen < DEVICE_IDLE_EXPIRY_MS), device] }));
        return token;
    }
    checkDevice(token, now) {
        if (!token || token.length < 20)
            return false;
        const hash = sha(token);
        const state = this.read();
        const device = state.devices.find((d) => sameHex(d.hash, hash));
        if (!device || now - device.lastSeen > DEVICE_IDLE_EXPIRY_MS)
            return false;
        if (now - device.lastSeen > 3_600_000)
            this.update((s) => ({ ...s, devices: s.devices.map((d) => (d.id === device.id ? { ...d, lastSeen: now } : d)) }));
        return true;
    }
    revoke(which) {
        let removed = 0;
        this.update((s) => {
            const keep = which === "all" ? [] : s.devices.filter((d, i) => d.id !== which && String(i + 1) !== which);
            removed = s.devices.length - keep.length;
            return { ...s, devices: keep };
        });
        return removed;
    }
}
