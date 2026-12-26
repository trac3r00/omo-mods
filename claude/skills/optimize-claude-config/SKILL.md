---
name: optimize-claude-config
description: "Check Claude Code model and effort settings and propose routing for agents. Use for model choice, not account setup."
---

# Claude Code model and effort review

1. Inventory without changing the session. Ask for the current `/model` and
   `/status` selection if the session does not expose it. Record the launch
   flags if known. Never run a paid probe to establish access.
2. Inspect only `model`, `effortLevel`, `availableModels` and model aliases
   from the relevant managed, user (`CLAUDE_CONFIG_DIR` or `~/.claude`),
   project and local settings. Read only model and effort environment values,
   never credentials or whole environment dumps. Check agent frontmatter
   and the Agent tool's actual model options. Keep overrides separate from
   defaults. An alias or an installed CLI is not proof of access.
3. Report role, current selection, verified alternatives, unknowns and source.
   Compare on the same task, checks and context only with an explicit budget.
   Include latency, quality failures and usage when observed, not estimates.
   Leave a role unchanged without evidence of improvement.
4. Propose a minimal diff by scope. Prefer a one-session `/model` or `/effort`
   choice for experiments; warn that the CLI can persist defaults. Do not
   change managed policy. Show the exact target and rollback before asking
   for approval. Reread before applying, stop on drift, preserve unrelated
   keys and verify the effective selection in a fresh session. Report any
   difference between configured and observed values.
