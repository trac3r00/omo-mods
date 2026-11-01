---
name: rea
description: "Reverse engineer a named local app or binary through the installed Rea 6.8.0+ MCP server and Rea's own workflow. Use only on $rea or /skill:rea. Not for source-repository analysis (normal tools) or web browsing (browser)."
disable-model-invocation: true
argument-hint: "<target and investigation question>"
---

# Rea for OmO

Use only when the user explicitly invokes `/skill:rea`, `$rea`, or `$skill:rea`.
Installation does not authorize investigating an arbitrary target.

This skill is a thin OmO adapter for [Rea](https://github.com/morluto/rea)
(`rea-agents`). The investigation workflow comes from the installed Rea itself
(6.8.0 or newer), never from a copy kept here, so it follows every Rea update.

## Setup (once per machine)

Rea is not bundled. Install `rea-agents` 6.8.0 or newer so a `rea` command is
on the PATH OmO starts with (`rea --version`), using a Node.js release its
`engines` field accepts. The sidecar `mcp.json` beside this file starts
`rea mcp`. For a source checkout, edit that copy to run
`<node> <checkout>/scripts/rea.mjs mcp` with `cwd` set to the checkout; a
locally edited copy is not replaced by omo-mods updates. Never run
`rea setup` for OmO: it manages other agents' registrations, not this one.

## 1. Activate

1. Read this SKILL.md through the `read` tool after invocation. OmO uses that
   read to reveal this skill's MCP tools (`mcp_rea_*`), including on a
   session's first turn.
2. Discover the operation you need with `tool_search` (`source: "mcp"`,
   `group: "rea"`) and read its schema before calling it.
3. If no Rea tools appear, reload OmO and invoke the skill again. A configured
   `rea` server in `~/.omo/agent/mcp.json`, even a disabled one, takes
   precedence over this skill's sidecar; remove it rather than adding another.

The omo-mods `rea` module blocks Rea MCP calls until the session has a prompt
that OmO expands into this skill (leading or inline `$rea`, `/skill:rea`,
`$skill:rea`). A block reading "Rea is inactive" means no such prompt was seen;
ask the user to invoke the skill instead of retrying.

## 2. Confirm the live Rea is 6.8.0 or newer

Before any analysis, call `mcp_rea_binary_session` with `detail: "summary"`.
Read `server_identity.package.name`, `server_identity.package.version`, and
`server_identity.package.root_path`. Continue only when the package is
`rea-agents` at version 6.8.0 or newer. If it is older, or the identity is
missing, stop and report it. `<root>` below means that `root_path`.

## 3. Use Rea's own workflow

Rea ships its operating guidance with each version. Use it as the
authoritative workflow:

1. Read `<root>/skills/reverse-engineer-anything/SKILL.md`, the skill packaged
   with the running version. Resolve its relative references from that
   directory, and read only the reference guides relevant to the target.
2. For a specific question, query the installed guidance through the CLI
   (`$REA` below): `$REA guidance --query "<words>"`, then
   `$REA guidance --action read --locator <locator>`. Use
   `mcp_rea_guided_workflows` (`list`, then `render`) for a packaged workflow.
3. When the packaged skill and the live server disagree, the server's
   advertised tools and schemas win.

## 4. OmO-specific overrides

These replace the matching parts of Rea's packaged skill. `$REA` means the
`rea` command, or `node <root>/scripts/rea.mjs` with a supported Node.js.

- **Guidance tools over MCP are unusable with 6.8.0.**
  `mcp_rea_search_guidance` and `mcp_rea_read_guidance_section` return
  results that miss their own `outputSchema` (`result` wrapper), so OmO
  rejects them with "Tool result does not match outputSchema". Use
  `$REA guidance` instead.
- **`inspect_analysis_view` is not exposed in OmO.** Its output schema
  (36,422 nodes) exceeds OmO's 16,384-node MCP schema limit, so OmO skips the
  tool. Wherever the packaged skill pages a retained `parent_evidence_id`
  with it: export the session with `mcp_rea_export_evidence_bundle` to an
  absolute path, then run
  `$REA inspect-analysis-view '{"source":{"kind":"retained-evidence","evidence_id":"<parent_evidence_id>"},"view":{<view>}}' --evidence-bundle <path> --format json`
  (`view` takes the same object the packaged skill passes, e.g.
  `{"kind":"summary"}`), or `$REA inspect-evidence-bundle` for discovery.
  Re-export after new analysis; the bundle is a snapshot. For small results,
  request `detail: "complete"` instead of summary.
- **Registration is owned by this sidecar, not by `rea setup`.**
- **CLI fallback uses the installed Rea:** run `$REA <command>` instead of
  `npx -y rea-agents@<version>`. Do not fetch packages from npm.
- **Providers are not installed automatically.** Static JavaScript/Electron
  analysis needs no decompiler. If native deep analysis needs a provider that
  is not configured (Ghidra, Hopper, IDA, Kuna, JADX, …), report exactly which
  one is missing and stop that path.
- Recheck both workarounds after each Rea or OmO update; drop one once its MCP
  tool works in OmO.

## 5. Investigate

1. Establish the exact local target, the analyst's question, and the requested
   output. Never pick a target the user did not name; ask when it is ambiguous.
   Only analyze software the user owns or is authorized to test.
2. Route the target with the packaged skill, start summary-first, and expand
   only where returned evidence leaves a concrete gap. Static before runtime;
   runtime tools execute the declared target, so use them only when static
   evidence cannot answer.
3. Every conclusion separates observations, inferences, and unknowns, and cites
   the Evidence IDs it rests on. Preserve limitations and incomplete coverage.
   Never imply that static analysis observed execution.

## 6. Finish

Report the target, findings tied to Evidence IDs, limitations, and the Rea
version used. Close what this investigation opened (`mcp_rea_close_binary`,
debugger or Frida session closes). Do not close or save an unrelated attached
analysis database. Stop when the question is answered or a specific missing
provider, permission, or target blocks progress.
