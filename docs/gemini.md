# Gemini 4 notes

The `gemini` module adds a short note to the system prompt when the session's
model is Gemini 4 Carbon, Neon or Hydrogen, under any provider's spelling of the
id (`gemini-4-neon`, `agy/gemini-4-carbon`, `google/gemini-4-hydrogen`). Other
models, including other Gemini models, are left alone.

Each note holds two rules aimed at a habit reported for that model:

| Model | Reported habit the note targets |
| --- | --- |
| Hydrogen | States results it never saw, and keeps going after it was asked for one step. |
| Neon | Agrees too fast, and drops a correct position when pushed back on. |
| Carbon | Runs long and ends without an answer, or works with no check that proves the result. |

The notes add to OmO's prompt and do not replace it. A role, an output format
and "ask every question before starting" are left out on purpose. OmO's prompt
already sets them, and Gemini 4 is reported to spend thinking tokens on rules
that conflict and to follow the older one.

## Notice on a model switch

OmO ships a prompt preset for many models and announces it by name, but for
Gemini 4 it has one only for Argon. On a switch to Carbon, Neon or Hydrogen this
module returns a named prompt the same way, so OmO prints its usual line:

```
Switched to gemini-4-neon (cpa) (thinking: medium), optimized system prompt applied: gemini-4-neon
```

The announced prompt is OmO's own base prompt, rendered by the engine's public
`@code-yeongyu/senpi/prompt-presets` builder, with the note added. Each turn is
still composed from the live base prompt, so the note arrives exactly once.

- A custom `--system-prompt` switches the module off, as it does OmO's presets.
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

## Limits

The notes and the levels come from a research pass on 2026-12-08 over Reddit, X
and Google's Gemini 4 guides. Neither has been benchmarked on OmO. A note is an
instruction to the model, not a guarantee of its behavior.

Run `/mods modules off gemini` and `/mods reload` to disable it.
