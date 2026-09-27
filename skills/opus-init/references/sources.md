# Sources and evidence status

Created and retrieved on 2026-09-25. Official pages below were read with
ultimate-browsing Tier 1 (webfetch); URLs are live-page retrievals, not archive
snapshots. Rules are engineering adaptations, not vendor-certified optimal
prompts. No performance experiment or live target-model call was run.

## Official model guidance

- [Prompting Claude Opus 5.5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-5) - retrieved 2026-09-25.
  Supports reading task-relevant sources before action, naming premature
  text-only stops, progress updates, and using existing effort as a measured
  host parameter rather than asking for reasoning in visible text. Vendor
  default effort is medium; compare levels only in a separately requested eval.
- [What's new in Claude Opus 5.5](https://platform.claude.com/docs/en/models/opus-5-5/whats-new-opus-5-5) - retrieved 2026-09-25.
  Confirms exact ID claude-opus-5-5, always-on thinking, and rejection of forced
  tool_choice any/tool. Prompt when a tool applies instead. History handling
  and API changes remain host concerns, not work for this initializer.
- [Claude prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices) - retrieved 2026-09-25 (relevant sections).
  Family context: clear constraints, output requirements, independent tool
  calls, and on-demand model-specific guidance. The long response was truncated;
  model-specific claims above rely on the dedicated pages, not omitted text.

## Gaps and fallback status

The exact model prompting and API-change pages were retrieved; no fallback
to another Claude generation was needed. General Claude techniques are labeled
family guidance, not evidence of a special Opus behavior. The initializer
does not copy vendor harness changes such as message injection or thinking
configuration. Vendor time-budget advice is not a license to add deadlines or delegate
to unconfigured models; only user-given budgets belong in the task contract.

## Local host evidence

Inspected on 2026-09-25 under this exact root:

`/Users/cminseo/Developer/omo-extension/.qa/omo/5.0.0-0.beta.90/node_modules/@code-yeongyu/senpi/`

- dist/core/extensions/builtin/prompt-preset/claude-opus-5-5.js:
  context-before-action, four premature text-only endings, scoped verification,
  and purposeful delegation already exist in the host.
- dist/core/extensions/builtin/prompt-preset/presets.js and
  dist/core/dynamic-prompt/build.js: model-based preset selection plus native
  tool, context-file, and skill composition. A preset override or broad matcher
  is not proof of effective model identity.
- docs/environment-variables.md: PI_MODEL / PI_PROVIDER are current selected
  session identity; shell commands refresh them, eval inherits at kernel start.
- docs/rpc.md, get_state: returns current model, thinkingLevel, and serviceTier.
- docs/skills.md: native discovery and disable-model-invocation behavior.
- CHANGELOG.md: 2026.9.22-4 records the dedicated Opus 5.5 preset
  and host default max, distinct from the vendor medium default.
- node_modules/@earendil-works/pi-ai/dist/utils/prompt-cache-ttl.js:
  FORCED_TOOL_CHOICE_REJECTING_MODEL_ID and getAnthropicCompat reject forced
  calls for Opus 5.5/Fable; resolvePromptCacheLifetime assigns the subscription
  lane 300 seconds.

These are local host implementation facts, not vendor prompting claims. The
compact agreement adds scoped project facts, not a second copy of the preset.

## Structural provenance and limits

Read all seven files in /Users/cminseo/.agents/skills/astra-init before authoring:
SKILL.md, assets/working-agreement.md, assets/task-contract.md,
references/hosts.md, references/sources.md, references/evaluation.md, and
agents/openai.yaml. Retained its identity/authority boundaries, task-contract
fields, byte budget, proportional verification, and explicit-only activation.
Its private pilots, community claims, GPT-6 reviews, and size-optimum claims are
not evidence for these models and are not inherited. Four parallel packages
remain separate for later performance/token comparison; no winner is claimed.
agents/openai.yaml disables implicit Codex selection in the shared skill root;
it does not grant Claude model access. See hosts.md.

Rechecked 2026-09-26: the live model-specific API and prompting pages above
still support Claude Opus 5.5 (`claude-opus-5-5`). Codex skills documentation
(https://developers.openai.com/codex/skills) documents implicit selection as
enabled by default; the explicit false policy is independent of model identity.
