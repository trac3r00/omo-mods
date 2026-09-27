# Product, frontend, and mobile

Read this for UX measurement, experiments, web frontend decisions, performance
or accessibility work, and mobile client changes. Thresholds here are dated
platform guidance as reported in the supplied review; recheck the current
source before treating them as requirements (see [provenance.md](provenance.md)).

## UX outcomes

Use HEART (Happiness, Engagement, Adoption, Retention, Task success) as a menu,
not a checklist. For each dimension that matters, go goal -> signal -> metric:

| Goal | Signal | Metric |
| --- | --- | --- |
| Users can schedule a delivery window without help | Completes the window step; no support contact | Share of checkouts completing the step; related support tickets per 1,000 orders |

- Measure task outcomes, not page visits. A visit count can rise because a
  flow got more confusing.
- Prototype the riskiest assumption before building: paper, clickable mock, or
  a thin coded slice, matched to the question.
- Read experiments with uncertainty: effect size with an interval, sample size,
  segment and platform differences, novelty effects, and guardrail metrics.
  Context decides whether a real effect is worth shipping. A significant result
  alone doesn't.

## Frontend decisions

Decide these three explicitly for any nontrivial surface:

- **Data loading:** where data is fetched (server, client, streamed), caching
  and invalidation, and how to avoid request waterfalls.
- **Component boundaries:** who owns each piece of state, what's shared, and
  what re-renders when it changes.
- **Code delivery:** bundle size, splitting, what loads on first paint versus
  later, and third-party script cost.

Set budgets (bytes, requests, and user-centric timings) and check them in CI or
field data. Core Web Vitals reference thresholds at the 75th percentile of page
loads, measured separately for mobile and desktop: LCP <= 2.5 s, INP <= 200 ms,
CLS <= 0.1. Passing them is a performance signal, not complete proof of good UX.
Prefer field data over lab runs for the pass/fail call; use lab runs to debug.

Every interactive surface needs designed loading, empty, error, permission-denied,
and recovery states, plus responsive layouts and reduced-motion handling.

## Accessibility

Target WCAG 2.2 (level AA unless the product's contract says otherwise). Check
keyboard-only operation, visible focus and a sensible focus order, focus not
hidden behind sticky content, color contrast, accessible names on controls, and
target size. Automated tools catch a subset; do a manual keyboard and
screen-reader pass on key flows.

## Mobile clients

- **Lifecycle:** the OS can background or kill the app at any time. Restore
  in-progress work after a restart; don't hold critical state only in memory.
- **Connectivity:** assume slow, flaky, and offline networks. Queue writes
  locally with idempotency keys, define conflict rules for sync, and show the
  user what hasn't synced yet.
- **Local migrations:** local database schema changes must migrate from every
  schema version still installed in the field. Test upgrades from each.
- **Old and new clients coexist.** Users update late or never. The server must
  serve the oldest supported client version, and new fields must be optional
  for old clients. Use a minimum-version gate only with a clear user path.
- **Phased release isn't an exposure cap.** Apple's phased release spreads
  automatic updates over seven days, but anyone can still update manually, and
  pausing doesn't undo installs already made. Use server-side flags when you
  need to control who sees a behavior.
- **Native versus cross-platform** depends on the team's skills, how much
  platform-specific interaction the product needs, performance needs, and how
  much logic is truly shared. No default choice.
- Respect platform navigation, accessibility settings, battery, and storage.
