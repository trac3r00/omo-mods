#!/usr/bin/env bun
import { run } from "../src/cli.ts";

const result = run(process.argv.slice(2), process.env);
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode = result.code;
