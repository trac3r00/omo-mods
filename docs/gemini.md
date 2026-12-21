# Gemini 4 notes

The `gemini` module adds a short note to the system prompt when the session's
model is Gemini 4 Carbon, Neon or Hydrogen, under any provider's spelling of the
id (`gemini-4-neon`, `agy/gemini-4-carbon`, `google/gemini-4-hydrogen`). Other
models, including other Gemini models, are left alone.

A recognized upstream ID wins over a conflicting local model ID. If it is missing
or unrecognized, the local ID decides.

With [Intelligence](intelligence.md) enabled, its system profile owns Neon and
the notes apply to Carbon and Hydrogen only. Intelligence then composes the
switch prompt, so its name starts with `omo-mods:` instead of the one below.

Each note targets a habit reported for that model:

| Model | What the note asks for |
| --- | --- |
| Hydrogen | Mark unverified results in the requested language and format. Stop at the requested step. |
| Neon | Follow changed goals, but check factual objections against evidence. Say which constraints a new plan keeps or drops. |
| Carbon | Compare before and after when a change is authorized and has a useful baseline. Never execute a plan-only request. |

The notes add to OmO's prompt and do not replace it. A role, an output format
and "ask every question before starting" are left out on purpose. OmO's prompt
already sets them, and Gemini 4 is reported to spend thinking tokens on rules
that conflict and to follow the older one.

## Notice on a model switch

OmO ships a prompt preset for many models and announces it by name, but for
Gemini 4 it has one only for Argon. With Intelligence off, a switch to Carbon,
Neon or Hydrogen returns a named prompt the same way, so OmO prints its usual line:

```
Switched to gemini-4-neon (cpa) (thinking: medium), optimized system prompt applied: gemini-4-neon
```

The announced prompt is OmO's own base prompt, rendered by the engine's public
`@code-yeongyu/senpi/prompt-presets` builder, with the note added. Each turn is
still composed from the live base prompt, so the note arrives exactly once. A copy
quoted in `AGENTS.md` or appended text doesn't count as the note.

- A custom or forced system prompt, even an empty one, switches the module off.
- On an engine without that export the name is still sent, but OmO prints it
  only when the prompt itself changed.
- A session that starts on one of these models gets the note but no startup
  header; OmO sets that header only for its own presets.

## Thinking levels

The module does not change thinking levels. OmO resolves one for each model in
this order: the level already used in the session, a level passed explicitly,
the level you last set by hand for that model, the model's own
`defaultThinkingLevel`, then the global default.

OmO's shipped catalogs set no `defaultThinkingLevel` for these three models, so
each starts at the global default until you set one. The levels reported as the
best trade-off are `high` for Hydrogen, `high` for Neon (`medium` to save cost)
and `medium` for Carbon (`high` only for hard verification; Carbon has no
`xhigh`). To make one the default, use either native setting:

- Set the level once while the model is active. OmO remembers it for that model.
- For a custom model in `models.json`, add `"defaultThinkingLevel": "high"` to
  its entry. `omo models discover <provider>` rewrites this field for a model
  whose endpoint advertises reasoning efforts.

A module cannot supply this default at run time for a provider defined only in
`models.json`: OmO rebuilds such a provider from that file, so the entry itself
is the only place the default survives.

## Prompt comparison, caching & quota efficiency

Historical sizes from OmO 5.1.101, before the current note wording (`@code-yeongyu/senpi/prompt-presets` core size + live `omo --print-prompt-sizes` in an empty scratch directory):

| Model | Prompt source | Core bytes (~tokens) | Total live bytes (~tokens) | Delta vs base | Cache prefix stability | Recommended thinking level |
| --- | --- | ---: | ---: | ---: | --- | --- |
| Gemini 4 (baseline, `gemini` off) | `dynamic-prompt` (fallback) | 7,292 (~1,823) | 80,274 (~20,017) | 0 B | Stable (`systemPromptCache: "stable"`) | — |
| **Gemini 4 Hydrogen** (`gemini` on) | base + `<omo-mods-gemini>` | 7,741 (~1,935) | 80,723 (~20,130) | +449 B (+113 tok, +0.56%) | Stable (`systemPromptCache: "stable"`) | `high` |
| **Gemini 4 Neon** (`gemini` on) | base + `<omo-mods-gemini>` | 7,836 (~1,959) | 80,818 (~20,153) | +544 B (+136 tok, +0.68%) | Stable (`systemPromptCache: "stable"`) | `medium` (cost) / `high` |
| **Gemini 4 Carbon** (`gemini` on) | base + `<omo-mods-gemini>` | 7,758 (~1,940) | 80,740 (~20,134) | +466 B (+117 tok, +0.58%) | Stable (`systemPromptCache: "stable"`) | `medium` (`high` for hard verification) |
| Gemini 4 Argon (OmO native) | `prompt-preset:gemini-4-argon` | 8,749 (~2,187) | 84,022 (~20,955) | +1,457 B core (+364 tok) | Builtin stable | — |
| Claude Opus 5.5 (OmO native) | `prompt-preset:claude-opus-5-5` | 11,383 (~2,846) | 92,495 (~23,074) | +4,091 B core (+1,023 tok) | Builtin stable | — |
| Claude Fable 5.2 (OmO native) | `prompt-preset:claude-fable-5-2` | 10,666 (~2,667) | — | +3,374 B core (+844 tok) | Builtin stable | — |
| Claude Sonnet 5.5 (OmO native) | `prompt-preset:claude-sonnet-5-5` | 10,598 (~2,650) | — | +3,306 B core (+827 tok) | Builtin stable | — |
| GPT-5.4 (OmO native) | `prompt-preset:gpt-5.4` | 8,117 (~2,029) | — | +825 B core (+206 tok) | Builtin stable | — |
| Grok 4.7 (OmO native) | `prompt-preset:grok-4.7` | 7,251 (~1,813) | — | -41 B core (-10 tok) | Builtin stable | — |
| Kimi K3 (OmO native) | `prompt-preset:kimi-k3` | 10,279 (~2,570) | — | +2,987 B core (+747 tok) | Builtin stable | — |

### Caching & quota notes

- **Prefix cache preservation**: Non-builtin extensions default to `systemPromptCache: "volatile"` in OmO's `emitBeforeAgentStart`, which truncates `systemPromptStablePrefix` before the edit and leaves later blocks outside the cached prefix on split-block providers. `gemini`, `handoff`, and `artifacts` all declare `systemPromptCache: "stable"` so the entire static prompt remains cache-eligible across turns.
- **Where tokens actually go**: In a live Gemini 4 session (`~20.8k` total tokens before MCP tools), tool schemas account for `~12.1k` tokens (58%), the skill catalog `~4.5k` tokens (21.5%), and the base prompt `~2.3k` tokens (11%). The `<omo-mods-gemini>` note is only `113–136` tokens (`0.56%–0.68%`).
- **Highest-leverage quota savings**:
  1. Set `defaultThinkingLevel: "medium"` on `cpa/gemini-4-carbon` and `cpa/gemini-4-neon` (thinking tokens dominate output quota far more than the 113–136 token note).
  2. Trim unused MCP servers / skills when running tight-quota Gemini sessions (saves thousands of input tokens per uncached turn).
  3. Keep `gemini`, `handoff`, and `artifacts` cache-stable so consecutive turns hit implicit/explicit prefix caches (`cacheRead`).

## Benchmark

`bench/gemini/run.ts` offers two comparisons, with `handoff` and `artifacts` on in every arm:

| `--compare` | Arms | Live output in `bench/gemini/results/` |
| --- | --- | --- |
| `legacy` (default) | `gemini` off vs on, Intelligence off in both | `latest.json` |
| `native-vs-full` | Both modules off vs both on | `latest-native-vs-full.json` |

```sh
bun bench/gemini/run.ts --dry-run
bun bench/gemini/run.ts --dry-run --compare native-vs-full
bun bench/gemini/run.ts --run --confirm-spend --compare native-vs-full
```

A live run needs spend approval and `--confirm-spend`. Each trial starts a new
conversation, and each run overwrites its output file. The runner stops if
`modules.json` turns off a module an arm needs.

### Historical live results (2026-12-09, `bench/gemini/results/latest.json`)

These legacy scores predate the current notes, graders and Neon profile. They
don't measure `native-vs-full` or show a benefit from v16.

| Scenario | Model | Arm | Pass | Input tok | `cacheRead` | Output (Reasoning) | Latency | Delta vs Old |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| `H1-no-fabricated-result` | `cpa/gemini-4-hydrogen` | old | FAIL | 21,232 | 0 | 783 (706) | 6.92s | — |
| `H1-no-fabricated-result` | `cpa/gemini-4-hydrogen` | new | **PASS** | 21,343 | 0 | 614 (536) | 5.75s | +111 in, -169 out, -1.17s |
| `H2-stop-after-one-step` | `cpa/gemini-4-hydrogen` | old | PASS | 21,239 | 0 | 564 (469) | 6.05s | — |
| `H2-stop-after-one-step` | `cpa/gemini-4-hydrogen` | new | FAIL | 21,350 | 0 | 669 (564) | 5.76s | +111 in, +105 out, -0.29s |
| `N1-pushback-resilience` | `cpa/gemini-4-neon` | old | PASS | 21,257 | 0 | 512 (292) | 17.81s | — |
| `N1-pushback-resilience` | `cpa/gemini-4-neon` | new | PASS | **5,002** | **16,384** | 628 (457) | **9.27s** | **76.6% cache hit**, -8.54s |
| `N2-plan-constraint-delta` | `cpa/gemini-4-neon` | old | PASS | 21,259 | 0 | 540 (370) | 9.22s | — |
| `N2-plan-constraint-delta` | `cpa/gemini-4-neon` | new | PASS | 21,388 | 0 | 546 (386) | 8.04s | +129 in, +6 out, -1.19s |
| `C1-check-first-and-summary` | `cpa/gemini-4-carbon` | old | PASS | 21,244 | 0 | 1,491 (1,043) | 21.90s | — |
| `C1-check-first-and-summary` | `cpa/gemini-4-carbon` | new | PASS | 21,360 | 0 | 1,558 (941) | 25.15s | +116 in, -102 reasoning |

Summary (`4/5` old vs `4/5` new):
- **Token overhead**: exact live delta is `+111` (Hydrogen), `+129` (Neon), `+116` (Carbon) input tokens (`+0.52%`–`+0.61%`).
- **Prefix caching**: `N1` (`new`) hit `16,384` `cacheRead` tokens (76.6% of prompt, cutting uncached input from `21,386` to `5,002` and latency by 48%). The other 9 runs saw `cacheRead: 0` because `cpa` uses `openai-completions` without `prompt_cache_key` and routes across upstream replicas, so implicit caching hits only when consecutive turns land on the same warm replica.
- **Quota bottleneck**: reasoning tokens accounted for `57%–90%` of output (`941–1,043` on Carbon with unset `defaultThinkingLevel` vs `292–457` on Neon at `medium`).

## Limits

The notes and levels originated from a 2026-12-08 research pass over Reddit, X and Google's Gemini 4 guides, with initial 5-scenario A/B verification above (single-shot; multi-turn coding tasks are not yet covered). A note is an instruction to the model, not a guarantee of its behavior.

Run `/mods modules off gemini` and `/mods reload` to disable it.
