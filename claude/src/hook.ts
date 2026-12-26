/** Entry point for the hooks in hooks/hooks.json. A hook must never get in the way of the session it runs in. */
import { readFileSync } from "node:fs";
import { onSessionStart } from "./handoff.ts";
import { errorText, isRecord, type Json, parseJson } from "./json.ts";
import { beforeTool, promptContext } from "./checks.ts";
import { onEdited } from "./slop.ts";

export async function runHook(name: string | undefined): Promise<number> {
	const input = parseJson(readFileSync(0, "utf8")) ?? {};
	try {
		const handlers: Record<string, () => Json | Promise<Json>> = {
			"session-start": () => ({ ...onSessionStart(input) }),
			edited: () => onEdited(input),
			before: () => beforeTool(input),
			prompt: () => promptContext(input),
		};
		if (!name || !Object.hasOwn(handlers, name)) return 1;
		const output = await handlers[name]?.();
		if (output && Object.keys(output).length) console.log(JSON.stringify(output));
		return output ? 0 : 1;
	} catch (error) {
		console.log(JSON.stringify({ systemMessage: `claude-mods: ${isRecord(input) ? name : "hook"} failed: ${errorText(error)}` }));
		return 0;
	}
}
