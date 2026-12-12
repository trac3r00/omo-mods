# omo-mods Intelligence

Intelligence replaces the behavioral core of the system prompt on three model families.
It is off by default. It changes neither the installed OmO engine nor model routing.

In OmO, run `/mods modules on intelligence`, then `/mods reload`. To undo it,
run `/mods modules off intelligence`, then `/mods reload`. `/mods modules list`
shows the selected modules. Switching to `full` or `lite` resets the opt-in.

## Write your own system prompt

The versioned defaults live in `src/modules/intelligence/profiles.ts`.
Create any of these UTF-8 files under `<agentDir>/omo-mods/intelligence/`
(normally `~/.omo/agent/omo-mods/intelligence/`) and run `/mods reload`:

| File | Replaces |
| --- | --- |
| `common.md` | The shared engineering, orchestration and verification rules |
| `claude-opus-5-5.md` | Opus 5.5: distinguish updates from completion, track unfinished work |
| `gpt-6.3-astra.md` | Astra 6.3: check disputed assumptions, preserve the requested outcome and format |
| `gemini-4-neon.md` | Neon: validate dependencies, use declared tools and adapt after failures |

Each nonblank file **replaces** that layer. Delete it or leave it blank to
restore the packaged text. Files are read when the extension loads, never
from the project or on each turn. The model-specific layer follows the common
one. Keep shared rules in `common.md` rather than repeating them in each file.

## Where version 2 comes from

These are original instructions for OmO, adapted from public sources checked
on 2026-12-12. They are not private production prompts or vendor endorsements.
The source links are documentation only; no prompt is downloaded at runtime.

| Source | What the profile uses | What stays out |
| --- | --- | --- |
| [Anthropic: Prompting Claude Opus 5.5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-5) and [published Claude app prompt](https://platform.claude.com/docs/en/release-notes/system-prompts/claude-opus-5-5) | Opus tracks open items, continues after progress updates, checks relevant context and corrects mistakes directly. | Claude app identity, platform-specific notices and synthetic continuation messages. The app prompt is not the API default. |
| [OpenAI: Using GPT-6.3, Codex excerpts](https://developers.openai.com/api/docs/guides/latest-model#prompting-best-practices) | Astra checks feedback on its merits, tries another path within scope and asks before changing the deliverable. It respects output constraints. | Fixed update timers, blanket formatting rules and API service-tier choices. The `latest-model` page changes over time. |
| [Google: Gemini 4 Neon](https://aistudio.google.com/docs/whats-new-gemini-4-neon.md), [agentic system instruction template](https://aistudio.google.com/docs/prompting-strategies.md#agentic-si-template) and [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/f5dc904d21da337a038f215c433b74382ca82bdb/packages/core/src/prompts/snippets.ts#L219-L294) | Neon uses declared tools, checks prerequisites, distinguishes transient errors from persistent ones and revises only affected steps. The common core batches reads and separates concurrent writers. | Raw text imitating tool calls, CLI-specific tool names and unconditional retries. The general template is not a Neon-specific system prompt. |
| [Community: multica-ai's Karpathy-inspired CLAUDE.md](https://github.com/multica-ai/andrej-karpathy-skills/blob/8462496b34419f20b32778610571ac723e91f94c/CLAUDE.md) | The common core translates fixes and refactors into different checks, ties each edit to the request and removes only its own leftovers. | Asking about every ambiguity or forcing a plan for a simple question. |
| [Aider edit-block prompt](https://github.com/Aider-AI/aider/blob/bfed819c1927b26e261e9ec6ab4e08020135676c/aider/coders/editblock_prompts.py#L7-L25) and [conventions](https://aider.chat/docs/usage/conventions.html) | Inspect nearby code and installed dependencies; keep local conventions in the user-owned layer. | Aider's file-add workflow and SEARCH/REPLACE syntax. OmO supplies its own tools. |

OmO owns tool schemas, session permissions and role boundaries. The local
core adds completion events, compaction recovery and explicit approval for
consequential actions. It never changes runtime settings or enforces permissions
by itself.

## What stays native

The extension uses the current model and its upstream ID on every turn,
including previews and turns after compaction. A model switch, fallback or
revert selects a fresh profile. Explicit custom system prompts (including
custom child roles) and forced prompts take priority. Unsupported models
keep their existing behavior. When both modules are enabled, `gemini`
continues to handle Carbon and Hydrogen, while Intelligence handles Neon.
Both consult the same profile decision: a recognized upstream ID takes
priority over a conflicting display alias.

OmO renders the tool list and guidelines. On a turn, the extension replaces
only a matching native core and retains the rest of the prompt byte for byte:
project instructions, skills, workstation, appended text and extension
contributions. If the renderer is unavailable or the current core is
unrecognized, it leaves that turn alone. Later extensions can still change
the result. The stable cache hint does not guarantee a provider cache hit.

## Verification

`bun test ./test/intelligence.test.ts` checks selection, switching and preservation.
`bun bench/intelligence.ts` compares the three native and Intelligence previews
with the local OmO CLI, disposable agent directories and synthetic models.
It makes no inference requests. Prompt size estimates do not measure answer
quality, latency or billed usage.

OmO 5.1.106 / Senpi 2026.12.9, offline previews on 2026-12-12. Both arms
use the same fixture skill, appended instruction, handoff and artifact modules.
The comparison checks for exactly one skill, append, workstation and tool
guidelines section, and rejects duplicate Neon notes.

The native controls matched across runs. The totals include the surrounding
OmO context; paths and installed versions can change them. The last column
compares the two omo-mods versions, not v2 against the native control.

| Model | Bytes: native / v1 / v2 | Estimated tokens: native / v1 / v2 | Tokens saved vs v1 |
| --- | ---: | ---: | ---: |
| Opus 5.5 | 85,280 / 74,527 / 74,182 | 21,296 / 18,608 / 18,522 | 86 |
| Astra 6.3 | 84,629 / 72,583 / 72,266 | 21,129 / 18,118 / 18,038 | 80 |
| Neon | 76,099 / 72,016 / 71,700 | 19,002 / 17,981 / 17,902 | 79 |

Before changing the default, compare native and Intelligence on the same
model, effort, tools and inputs. Use five paired tasks per model: review only,
bounded repair with regression test, conflicting constraints, tool failure
recovery, and continuation after compaction. Randomize answer order and hide
the profile labels from reviewers. Record correctness, instruction retention,
code quality, test quality, elapsed time, requests and billed tokens separately.
Keep the feature opt-in unless each model improves without losing any
required behavior. A live comparison needs a separate spend decision.
