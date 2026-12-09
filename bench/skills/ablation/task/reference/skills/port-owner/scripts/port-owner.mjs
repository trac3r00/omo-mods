#!/usr/bin/env node
import { execFileSync } from "node:child_process";

const arg = process.argv[2] ?? "";
const port = Number(arg);
if (!/^\d+$/.test(arg) || port < 1 || port > 65535) {
	process.stderr.write(`port-owner: not a port number: ${arg}\n`);
	process.exit(1);
}

let out = "";
try {
	out = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"], { encoding: "utf8" });
} catch {
	process.exit(2);
}
const pid = Number(out.match(/^p(\d+)$/m)?.[1]);
const command = out.match(/^c(.+)$/m)?.[1];
if (!pid || !command) process.exit(2);
process.stdout.write(`${JSON.stringify({ port, pid, command })}\n`);
