# Native host integration

## OmO / Senpi

Invoke /skill:sol-init or a leading $sol-init through native discovery.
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

Gate: the Sol line `gpt-6-sol`, `gpt-6.1-sol`, `gpt-5.6-sol`, each with its
engine-canonicalized `-fast` service tier (`gpt-6-sol-fast`,
`gpt-6.1-sol-fast`, `gpt-5.6-sol-fast`), an optional `<provider>/` prefix the
host catalog documents (`chatgpt-subscription/gpt-6.1-sol-fast`) and an optional
`:<effort>` suffix. Citations: the host catalog
(`~/.omo/agent/models-store.json`), OmO's recorded session model strings, and
the installed omo-ai changelog (the `-fast` ids canonicalize to their base
models; deep-low and quick routing name the `gpt-6.1-sol` and `gpt-5.6-sol`
rungs). The official Sol model page lists no bare `gpt-6` alias. A family
preset match or model display name is not an identity gate; other IDs need a
separately verified provider mapping.

## Codex

agents/openai.yaml is included for OpenAI/Codex native UI and explicit
selection (allow_implicit_invocation: false). It does not select the model,
grant access, or change permissions. Codex documents ~/.agents/skills/
discovery and $sol-init invocation; still verify the active session.

Use the host's directory-scoped instruction discovery, not every nested
AGENTS.md. Explicitly load .agents/sol/working-agreement.md only after the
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
Astra-specific observations to Sol, or establish any Sol prompt improvement.
Do not duplicate its full system prompt. Record actual cache usage and lane
in evaluations; leave cache timing and transport to the host.
