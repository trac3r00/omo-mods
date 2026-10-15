# Sources and evidence status

Updated on 2026-09-26. The GPT-6 model and family pages below were retrieved
live; older skill-discovery evidence is dated separately. Rules are local
engineering policy and adaptations, not vendor-certified optimal prompts.
No performance experiment or live target-model call was run.

## Official model guidance

- [GPT-6 Luna model](https://developers.openai.com/api/docs/models/gpt-6-luna) - retrieved 2026-09-26.
  Lists canonical `gpt-6-luna`, no `-fast` alias, and none, low, medium
  (default), high, xhigh, max reasoning efforts. Tool availability on the
  model page does not assert that this host enables those tools.
- [Using GPT-6](https://developers.openai.com/api/docs/guides/latest-model) - retrieved 2026-09-26.
  Names Astra, Sol, and Luna as the family. Prompt examples are a starting
  point across the family, but the reported behavior is Astra-specific:
  evaluate with Luna and the chosen workload before claiming benefits. Its
  migration/API advice does not authorize changes to this skill's host.
- [Codex skills](https://developers.openai.com/codex/skills) - retrieved 2026-09-25.
  Documents native discovery, optional agents/openai.yaml, and explicit-only
  allow_implicit_invocation: false; none of these is a model-access gate.

## Gaps and fallback status

The retrieved GPT-6 Luna page lists no `-fast` alias of its own. The installed
omo-ai changelog (inspected with this host) canonicalizes `gpt-6-luna-fast` to
`gpt-6-luna`; that is the cited mapping the gate accepts, and the host catalog
also lists `chatgpt-subscription/gpt-6-luna-fast`. Fast service tier alone still
does not establish an alias for other IDs. Other IDs require an exact current
mapping, not prefix matching. Astra's observed behaviors do not become measured
Luna behaviors through family guidance.

## Local host evidence

The preset files were inspected on 2026-09-26; host documentation was
previously inspected on 2026-09-25 under this exact root:

the installed `@code-yeongyu/senpi` package (verified against 5.0.0-0.beta.90)

- dist/core/extensions/builtin/prompt-preset/gpt-6-astra.js:
  a GPT-6 Astra-named preset with Astra-specific commentary. Its claims about
  observed Astra behavior are not evidence about Luna.
- dist/core/extensions/builtin/prompt-preset/presets.js and
  dist/core/dynamic-prompt/build.js: auto selection matches GPT-6 family
  names to the gpt-6-astra preset after settings/model overrides; native
  tools, context files, and skills are composed separately. The broad
  matcher and preset choice are not effective model identity.
- docs/environment-variables.md: PI_MODEL / PI_PROVIDER are current selected
  session identity; shell commands refresh them, eval inherits at kernel start.
- docs/rpc.md, get_state: returns current model, thinkingLevel, and serviceTier.
- docs/skills.md: native discovery and disable-model-invocation behavior.
- node_modules/@earendil-works/pi-ai/dist/utils/prompt-cache-ttl.js:
  documents an extended 1800-second TTL for eligible OpenAI-operated lanes
  starting with its earlier family. This local implementation is not a
  measurement of a Luna request or a reason to change cache settings.

These are local host implementation facts, not vendor prompting claims.
The identity gate, completion rules, and concise project facts are local
policy, not a tested Luna optimization. Package maintenance syncs the two
skill copies; invoking the initializer only writes a gated project profile.

## Structural provenance and limits

Read all seven files in the `astra-init` skill directory before authoring:
SKILL.md, assets/working-agreement.md, assets/task-contract.md,
references/hosts.md, references/sources.md, references/evaluation.md, and
agents/openai.yaml. Retained its identity/authority boundaries, task-contract
fields, byte budget, proportional verification, and explicit-only activation.
Its private pilots, community claims, GPT-6 reviews, and size-optimum claims are
not evidence for these models and are not inherited. Four parallel packages
remain separate for later performance/token comparison; no winner is claimed.
agents/openai.yaml is included only as native OpenAI/Codex selection metadata.
