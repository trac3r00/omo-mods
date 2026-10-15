# Sources and evidence status

Originally authored 2026-09-21; evidence status corrected 2026-09-26.
This is an engineering adaptation, not a vendor-certified optimal prompt.

## Current public evidence

Retrieved 2026-09-26:

- [OpenAI GPT-6 guidance](https://developers.openai.com/api/docs/guides/latest-model):
  scoped autonomy, explicit completion, instruction-priority clarity, and
  proportional verification. Family-wide starting points are described through
  Astra observations; benefit in a particular workload still needs evaluation.
- [Rethinking skills and prompts for GPT-6 Astra](https://developers.openai.com/blog/rethinking-skills-and-prompts-for-gpt-6-astra):
  narrow triggers, progressive disclosure, contextual AGENTS.md instructions,
  scoped safe-work authorization, and explicit stopping boundaries.
- [Codex skills](https://developers.openai.com/codex/skills): native discovery
  and policy.allow_implicit_invocation: false; neither grants model access.
- [Codex AGENTS.md](https://developers.openai.com/codex/guides/agents-md):
  directory-scoped instructions; this custom agreement needs explicit adoption.
- [Agent Skills specification](https://agentskills.io/specification):
  required name/description, relative references, and progressive disclosure.

The 2100-byte populated-file cap, identity gate, and optional task contract
are local design choices, not measured optima or vendor-required thresholds.
System/developer instructions and host permissions remain authoritative.

## Current local checks

Inspected 2026-09-26 under the installed `@code-yeongyu/senpi` package
(the copy inside the global `omo-ai` install, under `~/.local/lib/`):

- docs/environment-variables.md:30-34: selected identity is refreshed for shell
  commands, not proof of an upstream router's actual backend.
- dist/core/skills.js:122-260,278-281: native loading and exclusion from implicit
  prompt metadata when disable-model-invocation is true. The actual loader
  returned Astra with that flag enabled and no diagnostics in this audit.
- dist/core/dynamic-prompt/build.js:12-25: directory scope, deeper-file priority,
  and explicit user override in the project-context contract.

These checks establish host structure, not obedience after fallback/compaction.
No behavioral model comparison was run for this correction.

## Historical material: unverified

Earlier revisions described private A/B and A/B/C/D pilots, exact token/cost
reductions, and a GPT-6 Pro review of a Desktop handoff. No sanitized run
manifest, immutable report, task versions, raw usage or scoring records are
linked by this package. Those historical assertions are unverified and are not
used as empirical justification for this agreement or a size/performance claim.
The records may have existed; this package does not establish their results.

A user-shared AGENTS.md, community guides, and an unauthenticated leaked prompt
were historical inspiration only. Exact dated source mappings were not retained
here. They do not corroborate vendor behavior or authenticate a system prompt.
Use official sources above for supported guidance and treat community ideas as
hypotheses requiring independent evaluation. No leaked prompt is a normative
instruction source.

## Evaluation boundary

Follow references/evaluation.md only for a separately requested comparison.
No quality, latency, cost improvement, best size, or cross-model ranking is
established by installation, structural checks, or an independent prose review.
Recommend the agreement selectively where it records useful project authority,
completion boundaries, continuation policy, or stated preferences the host lacks.
