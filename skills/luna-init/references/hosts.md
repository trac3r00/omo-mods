# Native host integration

## OmO / Senpi

Invoke /skill:luna-init or a leading $luna-init through native discovery.
The installed docs/skills.md lists ~/.agents/skills/ and trusted project skill
roots. disable-model-invocation: true hides this skill from implicit selection.
If discovery is stale, start a fresh session; do not install another loader.
Package maintenance may sync this skill into the live skill directory;
invoking the initializer only writes the requested project profile after
the identity gate passes.

Read current PI_MODEL and PI_PROVIDER from a newly started host shell tool,
or get_state.data.model, or an unambiguous current status line. Record provider,
model ID, and effective reasoning level separately. Shell metadata is refreshed
per command; persistent eval kernels inherit it at kernel start and can be stale
after a switch. settings.json, a preset name, and a model's self-description are
not identity evidence. Metadata identifies the selected host model, not a hidden
upstream router decision; unresolved routing or contradictory evidence fails closed.

### Model-specific

Exact gate: `gpt-6-luna`. OpenAI documents no `gpt-6-luna-fast` model ID.
Require current provider catalog or resolved request evidence mapping any
other ID to canonical Luna before acceptance. The local family preset matcher
and a fast/priority service tier are not identity evidence. No mapping: no init.

## Codex

agents/openai.yaml is included for OpenAI/Codex native UI and explicit
selection (allow_implicit_invocation: false). It does not select the model,
grant access, or change permissions. Codex documents ~/.agents/skills/
discovery and $luna-init invocation; still verify the active session.

Use the host's directory-scoped instruction discovery, not every nested
AGENTS.md. Explicitly load .agents/luna/working-agreement.md only after the
gate passes. Never create or rewrite AGENTS.md to make loading automatic.

## Other hosts and hard isolation

Verify native discovery, explicit-only selection, and effective model metadata.
Prose and metadata cannot prevent another model from reading a file or remove
text already in context. Hard model isolation needs a host-owned gate enforced
after switches, fallback, and resume; this package installs no such gate.

## Transport, reasoning, and compaction

Initialization is instruction-only: no model calls, credentials, provider edits,
permission changes, reasoning/verbosity changes, API client, or compaction patch.
Preserve the host's native history and compaction. API migration advice in vendor
sources is evidence for a separately authorized task, not setup instructions here.

### Model-specific

In the inspected local host, auto selection matches GPT-6 family names and
renders the gpt-6-astra preset; a configured override can select a different
preset. This host behavior does not prove the effective model, transfer
Astra-specific observations to Luna, or establish any Luna prompt improvement.
Do not duplicate its full system prompt. Record actual cache usage and lane
in evaluations; leave cache timing and transport to the host.
