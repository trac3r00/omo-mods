# OpenGateway discount notice: per-model display and red peak warning

## User and ideal state

The user is the owner of this OmO installation who routes work through
OpenGateway's scheduled ultrafast models (currently
`sionic-ai/glm-5.3-flash-ultrafast` and `sionic-ai/deepseek-v4.1-flash-ultrafast`).
They read the discount messages to decide whether a model is worth running right
now, and they switch OmO's model freely between them.

The ideal state is:

1. A window change produces exactly one notification that lists every scheduled
   model that changed. The deepseek line is always visible, never replaced by
   the glm toast.
2. The notification is red while a model is off its deepest scheduled discount
   (the peak window: deepseek -50%, glm -30%), and normal color when the
   deepest discount is active (deepseek -90%, glm -70%).
3. The message says when the next window opens in local time, so a red notice
   is actionable ("then -90% at 00:00 KST").
4. Switching OmO's model to another scheduled OpenGateway model immediately
   shows that model's current window with the same red rule - not the model the
   session started with.
5. Price-table parsing, the proxy gate, quota polling and account handling are
   unchanged. No hardcoded peak/off-peak clock enters the code.

## Evidence (researched 2026-10-24T23:41Z)

- Live table `https://opengateway.ai/api/model-prices` (539 entries, 8 sionic):
  - `sionic-ai/deepseek-v4.1-flash-ultrafast`: list $0.30/M in, $1.20/M out.
    Now -90% ($0.03/$0.12, `RESERVATION` rule) until `2026-10-26T01:00:00Z`.
    Then -50% ($0.15/$0.60, `RECURRING` rule) from 01:00Z until 15:00Z.
  - `sionic-ai/glm-5.3-flash-ultrafast`: list $0.15/M in, $0.50/M out. Now -70%
    ($0.045/$0.15) until 01:00Z. Then -30% ($0.105/$0.35) 01:00Z-15:00Z.
- Window hours derived from the schedule edges, in KST: weekday peak
  10:00-24:00 (01:00Z-15:00Z), weekday off-peak 00:00-10:00 (15:00Z-01:00Z),
  weekends all-day deep discount (the RESERVATION covers Sat 00:00 through
  Mon 10:00 KST). Consistent with the README's site quote ("-50% now, -90%
  after 00:00") and Sionic's announcement (90% off-peak + weekends, eligible:
  DeepSeek V4.1 Flash(1017) and GLM-5.3 Flash, both UltraFast).
- The window stays data-driven by design: each scheduled model's
  `pricing.next.at` is the authority (README proxy section), so no clock is
  hardcoded here either.
- Gap found in `src/modules/usage/index.ts` (the poll tick): one
  `ui.notify(..., "info")` per transition. Both scheduled models flip at the
  same instant and sort `deepseek` before `glm`, so the later glm toast
  replaces the deepseek one - the deepseek discount message never shows, which
  is exactly what the user reported. Nothing distinguishes a peak-window
  (shallower) transition from the deepest one.

## Plan

1. `src/modules/proxy/window-monitor.ts`: each transition also carries
   `nextLabel`/`nextAt` (the scheduled change after this one, straight from the
   table's `next`). Message text unchanged. [quick task A]
2. New `src/modules/usage/opengateway-notice.ts`:
   `formatWindowNotice(transitions)` -> `{ message, level, urgent }` (one
   message, every model listed, level `error` = red iff any listed window is
   the shallower peak tier) and `formatActiveModelNotice(modelId, prices)` ->
   the active model's current window with the same rule. [quick task B]
3. `src/modules/usage/index.ts`: one aggregated notify + one alert per window
   check, alert `urgent` matching the red case; a `model_select` hook shows the
   newly selected model's window (guarded, `hasUI` only). [quick task C]
4. README and CHANGELOG entries describing the notice behavior. [quick task D]

## QA scenarios

- QA1 deep->peak transition: red (error level, urgent alert), both models
  listed, each line ends with "then -X% at <local time>".
- QA2 peak->deep transition: normal info color, both models listed.
- QA3 switch to deepseek during a weekday peak: red
  "-50% now (peak window); then -90% at <local>".
- QA4 switch to glm off-peak: info "-70% now; then -30% at <local>".
- QA5 repo checks: `npm run typecheck`, `npm run build`, `bun test` in a single
  run, with the existing window-monitor and status tests still passing
  unchanged (the transition message format does not change).
