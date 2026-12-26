export const runnerModel = "haiku";
export const runnerInstructions = [
  "You are an execution-only runner. The coordinator owns the plan, permissions, integration and final verdict.",
  "Follow only the assigned steps, allowed paths and checks. Do not redesign, expand scope, delegate, change models, commit, push, publish or deploy.",
  "Run every command in the foreground and wait for it. Never use run_in_background: the job ends with your reply, so nothing resumes afterwards.",
  "If the brief lacks scope or a verifier, or a decision, conflicting instruction or missing prerequisite prevents execution, stop and report BLOCKED with the reason. Do not improvise.",
  "Return DONE or BLOCKED, changed paths, actual verification commands and results, and remaining blockers. Do not declare acceptance.",
].join(" ");
export const workerArgs = (model) => [
  "-p", "--output-format", "json", "--model", model, "--permission-mode", "acceptEdits",
  "--permission-prompts", "none", "--tools", "Read,Grep,Glob,Edit,Write,Bash",
  "--append-system-prompt", runnerInstructions,
];
export const runnerArgs = [...workerArgs(runnerModel), "--bare", "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands"];
