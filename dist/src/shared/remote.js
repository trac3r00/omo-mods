import { networkInterfaces } from "node:os";
export function isTailscaleAddress(address) {
    const parts = address.split(".").map(Number);
    return parts.length === 4 && parts[0] === 100 && (parts[1] ?? 0) >= 64 && (parts[1] ?? 0) <= 127;
}
export function tailscaleAddress(interfaces = networkInterfaces()) {
    for (const list of Object.values(interfaces))
        for (const entry of list ?? [])
            if (entry.family === "IPv4" && !entry.internal && isTailscaleAddress(entry.address))
                return entry.address;
    return undefined;
}
