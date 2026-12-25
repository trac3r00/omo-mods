import type { ExtensionAPI } from "@code-yeongyu/senpi";
import type { Hub } from "../hub/hub.ts";

export const MODULE_INFO: readonly { id: string; description: string }[] = [
	{ id: "guard", description: "Checks the engine seams on start and switches off only what an OmO update broke (/mods health)" },
	{ id: "usage", description: "Quota-aware account routing, usage tracker, and dashboard (/usage)" },
	{ id: "model-blacklist", description: "Exclude individual models from default and fallback chains without routing overrides (/model-blacklist)" },
	{ id: "gpt-context", description: "Use verified 1M-class OpenAI API context capacity without inflating subscription or unsupported model limits" },
	{ id: "daybreak", description: "Daybreak Blue and Red through native OpenAI API or ChatGPT subscription auth; access requires provider approval" },
	{ id: "tx", description: "TX keyword: a smarter ultrawork that applies the right skill and sizes guidance and thinking to the task" },
	{ id: "intelligence", description: "Shared system prompt with model-specific guidance, repeated-error hints and unified-TLA checks" },
	{ id: "gemini", description: "Short per-model prompt notes for Gemini 4 Carbon, Neon and Hydrogen, aimed at each model's known failure modes" },
	{ id: "manager", description: "Skills, MCP servers and extensions management (/skills, /mods)" },
	{ id: "activity", description: "Live background activity in a Herdr pane (/activity)" },
	{ id: "control", description: "Pause, timers, stuck-turn watchdog and laptop power safety (/pause, /timer, /watchdog)" },
	{ id: "herdr", description: "Task-based Herdr space names and window freeze watchdog with automatic recovery (/herdr)" },
	{ id: "redaction", description: "Hides API keys, tokens and passwords in tool output from the model and the session file, and keeps the markers from being written back" },
	{ id: "eval-errors", description: "Reports failed eval runs as tool errors without failing cells that handled a nested error" },
	{ id: "slop", description: "Lint-style gate on agent edits: narrating comments, suppressions, skipped tests, empty catches, stubs and a project's .slop.json rules" },
	{ id: "harness", description: "Holds edits and pushes to the direction in .harness.json, flags removed exports and says when to commit or open a PR (/harness, /swarm)" },
	{ id: "handoff", description: "Keeps OmO's final report from being written as a quote, which OmO draws in the same grey as thinking" },
	{ id: "artifacts", description: "Requires task-owned temporary artifacts to be cleaned up or retained in the project before completion" },
	{ id: "media", description: "OCR and image generation using signed-in Codex or Grok, with generated images retained in the project" },
	{ id: "dashboard", description: "Herdr subagent tabs and session snapshots for native Herdr.app panels (/dashboard)" },
	{ id: "bots", description: "Send context-aware tasks to personal bots and receive their replies (/bot, bot_send)" },
	{ id: "chat", description: "OmO chat in the /mods dashboard, on OmO's own session host, and a way into your terminal sessions (/mods chat)" },
	{ id: "aside", description: "Hands this session to the Aside browser's chat: Aside runs on the session's model through OmO until you return (ask to continue in Aside; /aside shows or ends it)" },
	{ id: "backlog", description: "Tasks that start as /parallel agents when subscription quota would reset unused (/backlog)" },
	{ id: "notify", description: "Phone push (ntfy, Pushover) and shell hooks for OmO events (/notify)" },
	{ id: "companion", description: "Opt-in evidence-linked next actions without automatic model calls (/companion)" },
	{ id: "learning", description: "Review attributable lessons from explicitly verified task outcomes (/learn)" },
	{ id: "review", description: "Interactive local document comments sent once to the originating session (/review)" },
	{ id: "worktrees", description: "Automatic worktree spaces for new sessions and parallel agents with diff review and merge (/parallel)" },
	{ id: "console", description: "Setup tab in the /mods console: models and roles, providers and accounts, modules, setup export/import (/mods setup)" },
	{ id: "runner", description: "Heavy work on remote omo-runner hosts: status, run/resume in a Herdr space, pull results, session switcher pane (/runner)" },
];

export const MODULE_LOADERS: Readonly<Record<string, (enabled?: ReadonlySet<string>) => Promise<{ default: (pi: ExtensionAPI, hub: Hub) => void | Promise<void> }>>> = {
	guard: () => import("./guard/index.ts"),
	usage: () => import("./usage/index.ts"),
	"model-blacklist": () => import("./model-blacklist/index.ts"),
	"gpt-context": () => import("./gpt-context/index.ts"),
	daybreak: () => import("./daybreak/index.ts"),
	tx: () => import("./tx/index.ts"),
	intelligence: async (enabled) => {
		const { default: intelligence } = await import("./intelligence/index.ts");
		const notes = enabled?.has("gemini") ? (await import("./gemini/index.ts")).geminiPrompt : undefined;
		return { default: (pi) => intelligence(pi, notes) };
	},
	gemini: async (enabled) => {
		const gemini = await import("./gemini/index.ts");
		if (!enabled?.has("intelligence")) return gemini;
		const { profileFor } = await import("./intelligence/profiles.ts");
		return { default: (pi, hub) => gemini.default(pi, hub, profileFor) };
	},
	manager: () => import("./manager/index.ts"),
	activity: () => import("./activity/index.ts"),
	control: () => import("./control/index.ts"),
	herdr: () => import("./herdr/index.ts"),
	redaction: () => import("./redaction/index.ts"),
	"eval-errors": () => import("./eval-errors/index.ts"),
	slop: () => import("./slop/index.ts"),
	harness: () => import("./harness/index.ts"),
	handoff: () => import("./handoff/index.ts"),
	artifacts: () => import("./artifacts/index.ts"),
	media: () => import("./media/index.ts"),
	dashboard: () => import("./dashboard/index.ts"),
	bots: () => import("./bots/index.ts"),
	chat: () => import("./chat/index.ts"),
	aside: () => import("./aside/index.ts"),
	backlog: () => import("./backlog/index.ts"),
	notify: () => import("./notify/index.ts"),
	companion: () => import("./companion/index.ts"),
	learning: () => import("./learning/index.ts"),
	review: () => import("./review/index.ts"),
	worktrees: () => import("./worktrees/index.ts"),
	console: () => import("./console/index.ts"),
	runner: () => import("./runner/index.ts"),
};
