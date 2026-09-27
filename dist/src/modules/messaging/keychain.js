import { runProcess } from "./process.js";
import { MessagingError, unreachable } from "./types.js";
export function parseToken(service, input) {
    const token = input.trim();
    switch (service) {
        case "slack":
            if (/^xox[pb]-[A-Za-z0-9-]+$/.test(token))
                return token;
            throw new MessagingError("token", "Slack login requires an xoxp user token or xoxb bot token on stdin.");
        case "discord":
            if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))
                return token;
            throw new MessagingError("token", "Discord login requires a bot token from the Developer Portal on stdin. User tokens are not supported.");
        default: return unreachable(service);
    }
}
export class Keychain {
    run;
    platform;
    constructor(run = runProcess, platform = process.platform) {
        this.run = run;
        this.platform = platform;
    }
    check() {
        if (this.platform !== "darwin")
            throw new MessagingError("platform", "Messaging token storage requires macOS Keychain.");
    }
    async get(service) {
        this.check();
        const result = await this.run({ command: "/usr/bin/security", args: ["find-generic-password", "-s", `omo-extension.messaging.${service}`, "-a", "omo-extension", "-w"] });
        if (result.code === 44)
            return undefined;
        if (result.code !== 0)
            throw new MessagingError("keychain", "Cannot read Keychain. Unlock it and allow security access; this is not a missing token.");
        return parseToken(service, result.stdout);
    }
    async set(service, input) {
        this.check();
        const token = parseToken(service, input);
        // security's interactive command mode accepts stdin, keeping the secret out of argv.
        // parseToken excludes quotes, whitespace and command separators.
        const result = await this.run({
            command: "/usr/bin/security", args: ["-i"],
            input: `add-generic-password -U -s omo-extension.messaging.${service} -a omo-extension -w "${token}"\n`,
        });
        // One command per invocation: security exits with that command's status.
        if (result.code !== 0) {
            throw new MessagingError("keychain", "Keychain login failed. Unlock your login keychain and try again.");
        }
    }
    async remove(service) {
        this.check();
        const result = await this.run({ command: "/usr/bin/security", args: ["delete-generic-password", "-s", `omo-extension.messaging.${service}`, "-a", "omo-extension"] });
        if (result.code !== 0 && result.code !== 44)
            throw new MessagingError("keychain", "Cannot remove the token from Keychain. Unlock it and try again.");
    }
}
