# Sources and evidence status

Created and retrieved on 2026-09-25. Official pages below were read with
ultimate-browsing Tier 1 (webfetch); URLs are live-page retrievals, not archive
snapshots. Rules are engineering adaptations, not vendor-certified optimal
prompts. No performance experiment or live target-model call was run.

## Official model guidance

- [Prompting Claude Fable 5.1](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-fable-5-1) - retrieved 2026-09-25.
  Supports per-round independent tool-call batching, finishing authorized work,
  limiting scope/tests, surgical edits, and searching fast-changing names even
  when familiar (especially at low effort). Vendor default effort is high;
  compare levels only in a separately requested eval.
- [What's new in Claude Fable 5.1](https://platform.claude.com/docs/en/models/fable-5-1/whats-new-fable-5-1) - retrieved 2026-09-25.
  Confirms exact ID claude-fable-5-1, always-on thinking, and rejection of forced
  tool_choice any/tool. Prompt when a tool applies instead. History handling
  and API changes remain host concerns, not work for this initializer.
- [Claude prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices) - retrieved 2026-09-25 (relevant sections).
  Family context: clear constraints, output requirements, independent tool
  calls, and on-demand model-specific guidance. The long response was truncated;
  model-specific claims above rely on the dedicated pages, not omitted text.

## Gaps and fallback status

The exact model prompting and API-change pages were retrieved; no fallback
to another Claude generation was needed. General Claude techniques are labeled
family guidance, not evidence of a special Fable behavior. The initializer
does not copy vendor harness changes such as message injection or thinking
configuration. The vendor unattended-agent example says the user is not
watching; that assumption is false for an interactive CLI and is not copied.

## Local host evidence

Inspected on 2026-09-25 under this exact root:

`/Users/cminseo/Developer/omo-extension/.qa/omo/5.0.0-0.beta.90/node_modules/@code-yeongyu/senpi/`

- dist/core/extensions/builtin/prompt-preset/claude-fable-5-1.js:
  per-response batching, surgical edits, scope/test discipline, and complete
  delivery already exist in the host.
- dist/core/extensions/builtin/prompt-preset/presets.js and
  dist/core/dynamic-prompt/build.js: model-based preset selection plus native
  tool, context-file, and skill composition. A preset override or broad matcher
  is not proof of effective model identity.
- docs/environment-variables.md: PI_MODEL / PI_PROVIDER are current selected
  session identity; shell commands refresh them, eval inherits at kernel start.
- docs/rpc.md, get_state: returns current model, thinkingLevel, and serviceTier.
- docs/skills.md: native discovery and disable-model-invocation behavior.
- CHANGELOG.md: the Fable 5.1 preset and its 16% static-core
  diet are recorded (host history, not reproduced performance results).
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
still support Claude Fable 5.1 (`claude-fable-5-1`). Codex skills documentation
(https://developers.openai.com/codex/skills) documents implicit selection as
enabled by default; the explicit false policy is independent of model identity.
