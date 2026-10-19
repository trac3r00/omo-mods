# Native host integration

## OmO / Senpi

The installed Senpi skill documentation identifies `~/.agents/skills/` as a
native user-level location. Invoke `/skill:astra-init` or a leading
`$astra-init`. The skill's `disable-model-invocation: true` hides it from the
implicit skill list while retaining explicit invocation.

Use the host's current session model, not `settings.json` defaults: a session
can override defaults or fall back to another model. Host identity must be
unambiguous before initializing or loading the project profile.
If a newly installed skill is not visible, start a fresh session.

Read `PI_MODEL`, `PI_PROVIDER`, and `PI_REASONING_LEVEL` in a newly started
host shell command, or use the current `get_state` RPC or status line.
Persistent eval kernels inherit metadata at startup and can retain stale
identity after a switch. `settings.json` defaults are not session evidence.
Selected host identity does not prove a hidden upstream router's backend;
unresolved routing or conflicting evidence fails closed.

### Model-specific

Gate: `gpt-6-astra` with its engine-canonicalized `-fast` service tier
(`gpt-6-astra-fast`), an optional `<provider>/` prefix the host catalog
documents (`chatgpt-subscription/gpt-6-astra`) and an optional `:<effort>`
suffix. Citations: the host catalog (`~/.omo/agent/models-store.json`) and the
installed omo-ai changelog, which canonicalizes the fast ids to their base
models. Other snapshots, provider wrappers, and sibling models need the same
cited mapping before the gate extends; unresolved routing fails closed.

## Codex

Codex documents native discovery in `~/.agents/skills/`. Invoke `$astra-init`.
`agents/openai.yaml` sets `allow_implicit_invocation: false`; it controls
selection, not model access or tool permissions.

Do not assume every nested `AGENTS.md` is active. Use the installed host's
discovery rules and verify the effective instruction stack. This skill instead
writes `.agents/astra/working-agreement.md`, which is loaded explicitly.

## Other hosts and hard isolation

Check native skill discovery, explicit-only controls, and active-model metadata
before adapting this package. Do not infer OpenCode behavior from Codex or Senpi.
Prefer one portable profile plus documented native host controls, not duplicate
`AGENTS.md` files or a second loader.

Neither metadata nor prose prevents a user or another model from manually
reading a file. A strict Astra-only loading guarantee requires a host-owned
model-selection gate that is also enforced after fallback and resume. This
package does not install one or remove already-loaded text from a context.
Do not claim hard isolation from this instruction-only package.

## Transport, reasoning, and compaction

This initializer does not configure API transport. When such changes are
separately requested, verify current provider documentation and the effective
request: model identifier, returned metadata, supported reasoning levels,
function-calling API, permissions, and host version. Do not invent snapshots.

Before using reasoning `configuration_update` items, verify compatibility with
the host's actual automatic compaction, truncation, and `/responses/compact`
paths. Record effective effort separately from request-level metadata.
Preserve native compaction unless a separately authorized, tested change is needed.

For caching experiments, inspect real cache usage, boundaries, and write/read
costs. A new session or cache key alone does not establish a cold-cache run.
Installation requires no model calls or provider credentials. Invocation uses
the host's normal authenticated model session; this skill adds no separate API
client, credential setup, benchmark calls, or runtime modifications.
