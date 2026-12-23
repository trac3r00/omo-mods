import { readFileSync } from "node:fs";

const chain = [
  { id: "gpt-6-luna-fast", effort: "medium" },
  { id: "claude-sonnet-5-5", effort: "medium" },
  { id: "opencode-go/deepseek-v4.1-flash", effort: "high" },
];
const selectors = chain.map(({ id, effort }) => `cpa/${id}:${effort}`);
export const runnerModel = selectors[0];
export const runnerScope = selectors.join(",");
export const runnerInstructions = [
  "You are an execution-only runner. The coordinator owns the plan, permissions, integration and final verdict.",
  "Follow only the assigned steps, allowed paths and checks. Do not redesign, expand scope, delegate, change models, commit, push, publish or deploy.",
  "Run every command in the foreground and wait for it. Never use run_in_background: the job ends with your reply, so nothing resumes afterwards.",
  "If the brief lacks scope or a verifier, or a decision, conflicting instruction or missing prerequisite prevents execution, stop and report BLOCKED with the reason. Do not improvise.",
  "Return DONE or BLOCKED, changed paths, actual verification commands and results, and remaining blockers. Do not declare acceptance.",
].join(" ");
export const runnerArgs = [
  "--model", runnerModel, "--offline", "--no-recommended-models", "--models", runnerScope,
  "--omo-senpi-task-disabled", "--tools", "read,grep,find,ls,edit,write,bash",
  "--append-system-prompt", runnerInstructions,
];

const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
const init = readFileSync(new URL("./runner-init.mjs", import.meta.url), "utf8");
const bootstrap = `bun -e ${quote(init)} ${quote(JSON.stringify(chain))}`;
export const runnerCheck = `(set -eu
umask 077
checkHome=$(mktemp -d) || exit 1
trap 'rm -rf -- "$checkHome"' EXIT
mkdir -p "$checkHome/.omo/agent" || exit 1
${bootstrap} "$checkHome/.omo/agent" "\${omo:-omo}" || exit 1
printf '%s\\n' ${quote(`runner ready: ${runnerScope}`)})`;
export const runnerSetup = `${bootstrap} "$agent" "\${omo:-omo}"
export OMO_CODING_AGENT_DIR="$agent" SENPI_CODING_AGENT_DIR="$agent" PI_CODING_AGENT_DIR="$agent"
# An npm or Bun omo is a script that loads the OmO plugin even with --no-extensions, so it needs the plugin's own
# off switches. A standalone omo is a binary that leaves the plugin out and refuses those switches as unknown.
exec_runner_omo() {
  if [ "$(head -c 2 "$(command -v "$1")")" != '#!' ]; then
    for arg do
      shift
      case "$arg" in --omo-senpi-*-disabled) ;; *) set -- "$@" "$arg" ;; esac
    done
  fi
  exec "$@"
}`;
