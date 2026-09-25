import { spawn } from "node:child_process";
export function openInBrowser(url) {
    if (process.env.OMO_EXTENSION_NO_OPEN === "1")
        return;
    const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
    const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
    try {
        spawn(command, args, { stdio: "ignore", detached: true }).unref();
    }
    catch {
        // The URL is also shown to the user, so a missing opener is not fatal.
    }
}
