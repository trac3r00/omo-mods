# Native host integration

## OmO / Senpi

Invoke /skill:fable-init or a leading $fable-init through native discovery.
The installed docs/skills.md lists ~/.agents/skills/ and trusted project skill
roots. disable-model-invocation: true hides this skill from implicit selection.
If discovery is stale, start a fresh session; do not install another loader.
Initialization writes only the project agreement, not the installed skill package.

Read current PI_MODEL and PI_PROVIDER from a newly started host shell tool,
or get_state.data.model, or an unambiguous current status line. Record provider,
model ID, and effective reasoning level separately. Shell metadata is refreshed
per command; persistent eval kernels inherit it at kernel start and can be stale
after a switch. settings.json, a preset name, and a model's self-description are
not identity evidence. Metadata identifies the selected host model, not a hidden
upstream router decision; unresolved routing or contradictory evidence fails closed.

### Model-specific

Gate: `claude-fable-5-1` with an optional `:<effort>` suffix, an optional
`<provider>/` prefix the host catalog documents (`anthropic-subscription/claude-fable-5-1`
is the same model), and the catalog's own effort variant entries of that ID
(`-high`, `-max`, `-thinking-*`). Citations: the host catalog
(`~/.omo/agent/models-store.json`) and OmO's recorded session model strings.
Other provider wrappers, snapshots, and sibling models are not automatically
accepted. Verify the provider mapping and record an exact ID before extending
the gate; broad host preset matchers are not this skill's identity policy.

## Codex

agents/openai.yaml sets policy.allow_implicit_invocation: false so Codex
discovery in the shared ~/.agents/skills root cannot implicitly select this
initializer. This selector policy does not grant Claude model access: a stock
Codex session still fails the Claude identity gate. OmO uses the SKILL.md
explicit-only flag. Other hosts must verify their own discovery and identity rules.

Use the host's directory-scoped instruction discovery, not every nested
AGENTS.md. Explicitly load .agents/fable/working-agreement.md only after the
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

The local pi-ai getAnthropicCompat classifier rejects forced tool_choice
any/tool for Claude Fable 5.1. Use prompt-level tool triggers; do not
force a call to implement the identity or completion gate. Thinking is always
on; do not request hidden reasoning as reply text or disable thinking.
The Claude subscription lane (claude-sdk-oauth) has a 300-second cache TTL.
Cache behavior belongs in measurement: record actual cache reads/writes and the
lane, leave timing/keepalive to the host, and never poll or send paid filler turns
to warm it. A new session/key alone does not prove a cold cache. No TTL rule is
added to the lean agreement because it grants no new useful project behavior.
