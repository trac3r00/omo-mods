# Porting a skill from omo-mods

Skills here started as copies from omo-mods (commit `1767a5b22f97d8e30fe2d7ab5822005d5d3c9e99`).
A ported skill does the same job in Claude Code, using only what Claude Code really has.

## Tool names

| In OMO | In Claude Code |
| --- | --- |
| `eval` cell, `tool.bash`, `Bun.$`, `parallel(...)` | `Bash`; independent calls go in one message so they run together |
| `read`, `edit`, `write`, `apply_patch` | `Read`, `Edit`, `Write` |
| `tool.grep`, `tool.glob` | `Bash` with `rg` (`Grep` and `Glob` where the session has them) |
| `todo` | the session's task tools (`TaskCreate`, `TaskUpdate`) when present, otherwise a short checklist in the reply or plan file |
| `create_goal`, `update_goal` | the user's `/goal <condition>`; Claude cannot set it, so suggest the line and keep working |
| `task`, `agent(...)`, `category`, `quick`, `unspecified-low` | `Agent` with a `subagent_type` the session lists (`Explore`, `Plan`, `general-purpose`) and optional `model` |
| `task_send` / `task_output` | `SendMessage` / the completion message the agent returns |
| `team_create` | agent teams, only when the session has them |
| `tool.workflow`, mass-ulw, DAG | `Workflow` when the session has it, otherwise waves of `Agent` calls |
| `tool.monitor`, background bash | `Monitor`, or `Bash` with `run_in_background` |
| `completion(prompt, { model })` | an `Agent` call with a fresh context and that `model` |
| `ask_user_question` | `AskUserQuestion` |
| `memory` tool, `~/.omo/memory` | auto memory: `MEMORY.md` and topic files in the project memory folder |
| `show_html_page` | `Artifact` when present, otherwise write the HTML file and give its path |
| `omo-native-gate-reviewer` | the `mods:gate-reviewer` agent in this plugin |
| `explore` / `librarian` agents | `Explore` agent |
| `lsp_*` | `LSP` when present |
| `coding-agent-sessions` skill | `/mods:session-continuity` for OMO sessions; Claude's own transcripts are in `~/.claude/projects/<project>/` |

## Paths and names

- Bundled files: `${CLAUDE_SKILL_DIR}/scripts/x.mjs` in SKILL.md. Reference files are not substituted, so there say "this skill's directory".
- Another skill in this plugin: `${CLAUDE_PLUGIN_ROOT}/skills/<name>/...` in SKILL.md. Scripts resolve siblings from `import.meta.url` or `__file__`.
- `$max-build` and `/skill:max-build` become `/mods:max-build`.
- Plans and ledgers in the target project: `.claude/mods/<skill>/<slug>/` (was `.omo/...`).
- User state: `~/.claude/mods/` (was `~/.omo/agent/omo-mods` or `OMO_*` paths). Honour `CLAUDE_CONFIG_DIR` in scripts.
- Nothing may read from or write to an omo-mods checkout, `~/.agents/skills` or `~/.omo`. The only exceptions are the session transfer in `src/`, and text that explicitly describes OMO as a thing being migrated from.
- "Use only as $x" in a description becomes `disable-model-invocation: true` plus a normal description.

## Rules

- Keep the skill's behaviour, safety limits, approval gates and thresholds. Change vocabulary and mechanism, not policy.
- If Claude Code has no equivalent, remove the step and say what to do instead. Never leave an instruction that cannot run.
- Keep and port the skill's tests. They must pass with `node --test`.
- No new dependencies.
