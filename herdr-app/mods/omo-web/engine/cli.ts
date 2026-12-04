// The Web tab for any agent in a terminal (Claude Code, Codex, scripts):
//   bun ~/.config/herdr-app/mods/omo-web/engine/cli.ts <op> [json args]
//   e.g. cli.ts open '{"url":"http://localhost:3000"}'   cli.ts snapshot   cli.ts click '{"ref":3}'
// Prints the result as JSON; exits 1 with the error on stderr.
import { callEngine } from "./client.ts";
import { AGENT_OPS } from "./server.ts";

const [op, raw] = process.argv.slice(2);
if (!op || !(AGENT_OPS as readonly string[]).includes(op)) {
	console.error(`usage: cli.ts <${AGENT_OPS.join("|")}> [json args]`);
	process.exit(2);
}
try {
	console.log(JSON.stringify(await callEngine(op, raw ? JSON.parse(raw) : {}), null, 2));
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exit(1);
}
