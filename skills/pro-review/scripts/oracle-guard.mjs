#!/usr/bin/env node
// Deprecated name for transport-guard.mjs, kept so older command lines keep working.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { runCli } from "./transport-guard.mjs";

export * from "./transport-guard.mjs";

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) await runCli();
