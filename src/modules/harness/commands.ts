import { writeSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import type { ExtensionAPI, ExtensionCommandContext } from "@code-yeongyu/senpi";
import type { RunCheck } from "../../shared/harness.ts";

const TURN_START_MS = 30_000;
const headless = (ctx: ExtensionCommandContext): boolean => ctx.mode === "print" || ctx.mode === "json";

/** `omo -p` shows no notifications and keeps process.stdout for the model's answer, so this writes to the stream itself; a warning fails the run. */
function tell(ctx: ExtensionCommandContext, text: string, level: "info" | "warning", stream: 1 | 2 = 2): void {
	if (!headless(ctx)) return ctx.ui.notify(text, level);
	writeSync(stream, `${text}\n`);
	if (level === "warning") process.exitCode = 1;
}

export function registerCommands(pi: ExtensionAPI, run: RunCheck): void {
	let turnStarted = Promise.withResolvers<boolean>();
	pi.on("agent_start", () => turnStarted.resolve(true));
	/** `omo -p` exits once its commands return and nothing runs, and a sent message counts as running only when its turn starts. */
	const send = async (text: string, ctx: ExtensionCommandContext): Promise<void> => {
		turnStarted = Promise.withResolvers();
		pi.sendUserMessage(text, { expandPromptTemplates: true, ...(ctx.isIdle() ? {} : { deliverAs: "followUp" as const }) });
		if (!headless(ctx)) return;
		const waiting = new AbortController();
		const started = await Promise.race([turnStarted.promise, delay(TURN_START_MS, false, { signal: waiting.signal })]);
		waiting.abort();
		if (started) await ctx.waitForIdle();
		else tell(ctx, `The model did not start within ${TURN_START_MS / 1_000} seconds, so nothing was done.`, "warning");
	};
	const startSkill = async (skill: string, args: string, ctx: ExtensionCommandContext): Promise<void> => {
		if (pi.getCommands().some((c) => c.source === "skill" && c.name.replace(/^skill:/, "") === skill)) await send(`/skill:${skill} ${args}`, ctx);
		else tell(ctx, `The ${skill} skill is not installed or its group is off (/skills groups).`, "warning");
	};

	pi.registerCommand("harness", {
		description: "One pass over this change: direction, tests, stale parts, first-day questions, commit or PR (omo-mods)",
		argumentHint: "[status|init]",
		getArgumentCompletions: (prefix) => ["status", "init"].filter((c) => c.startsWith(prefix.trim())).map((c) => ({ value: c, label: c })),
		handler: async (args, ctx) => {
			const mode = args.trim();
			if (mode === "status") {
				const { code, stdout, stderr } = await run(["check"], ctx.cwd);
				tell(ctx, [stderr.trim(), stdout.trim()].filter(Boolean).join("\n"), code === 0 ? "info" : "warning", ctx.mode === "print" ? 1 : 2);
				return;
			}
			if (mode && mode !== "init") return tell(ctx, "Use /harness, /harness status or /harness init", "warning");
			await startSkill("max-build", mode === "init" ? "harness init" : "harness", ctx);
		},
	});
	pi.registerCommand("swarm", {
		description: "This model plans and judges; small models do the parts in parallel (omo-mods)",
		argumentHint: "<task>",
		handler: async (args, ctx) => {
			if (!args.trim()) return tell(ctx, "Use /swarm <task>", "warning");
			await startSkill("swarm", args.trim(), ctx);
		},
	});
}
