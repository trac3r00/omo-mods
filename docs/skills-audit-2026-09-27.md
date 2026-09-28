# OmO extension skills: evidence and overlap audit

**Snapshot: 27 September 2026, this macOS workstation.**

The library has useful specialized capabilities, but installation and polished
instructions are not evidence that a workflow works. Keep the distinctive
integrations, make routing boundaries clearer, and invest in reproducible task
receipts before adding more skills or claiming performance gains.

The inventory grew during this run: the original 26 packages were joined by
`handoff`, `notion`, `obsidian-vault`, and `optimize-omo-config`. The report covers
all 30 packages in the captured inventory, compared with 28 native catalog
entries: 25 primary plugin skills, one conditional skill, and two engine skills.
The source and installed entry-file hashes are in `inventory-final.json`.

Two requested updates are complete: `software-developer` 1.1.0 and
`project-management` 2.0.0. Both preserve the supplied FAANG reviews' distinctions
between company accounts, research, standards, and recommendations. Their source
citation indices were not resolvable URLs, so no independent external-source
verification is claimed. Both packages loaded through OmO's actual parser with
zero diagnostics, valid resource links, and matching installed copies.

## Complete scorecard

**30 skills: 15 C, 15 F.** None has enough evidence here for A or B. F means unproven under the usage gate, not necessarily broken.

| Skill | Grade / score | Use evidence | Native comparison | Decision |
| --- | --- | --- | --- | --- |
| [apple-home](#skill-apple-home) | **C 65/100** | historical | browser (none) | keep |
| [apple-suite](#skill-apple-suite) | **F 35/100** | unproven | browser (none) | prove-first |
| [apple-tv](#skill-apple-tv) | **F 39/100** | unproven | browser (none) | prove-first |
| [appshot](#skill-appshot) | **F 39/100** | unproven | visual-qa (partial) | prove-first |
| [browser-aside](#skill-browser-aside) | **C 60/100** | historical | browser (partial) | narrow |
| [coding-agent-sessions](#skill-coding-agent-sessions) | **F 39/100** | unproven | coding-agent-sessions (duplicate) | retire |
| [create-skills](#skill-create-skills) | **F 39/100** | unproven | init-deep (partial); ulw-plan (partial) | prove-first |
| [discord-messenger](#skill-discord-messenger) | **F 39/100** | unproven | coding-agent-sessions (none); browser (partial) | prove-first |
| [fable-init](#skill-fable-init) | **C 65/100** | historical | onboarding (none); programming (partial); init-deep (partial) | prove-first |
| [finder](#skill-finder) | **C 60/100** | historical | browser (none) | keep |
| [handoff](#skill-handoff) | **F 30/100** | unproven | ulw-loop (partial); ulw-execute (partial); review-work (none) | narrow |
| [herdr](#skill-herdr) | **F 39/100** | unproven | senpi task/team tools (in-harness, not a skill) (partial); coding-agent-sessions (none) | prove-first |
| [iphone-mirroring](#skill-iphone-mirroring) | **C 65/100** | historical | browser (none) | keep |
| [kakao-messenger](#skill-kakao-messenger) | **F 39/100** | unproven | coding-agent-sessions (none); browser (none) | prove-first |
| [luna-init](#skill-luna-init) | **C 65/100** | historical | onboarding (none); programming (partial); init-deep (partial) | prove-first |
| [macos-settings](#skill-macos-settings) | **F 35/100** | unproven | browser (none) | prove-first |
| [moffice](#skill-moffice) | **C 70/100** | historical | browser (none) | keep |
| [notion](#skill-notion) | **F 35/100** | unproven | ultimate-browsing (partial); coding-agent-sessions (partial); onboarding (none) | prove-first |
| [obsidian-vault](#skill-obsidian-vault) | **F 39/100** | unproven | coding-agent-sessions (partial); onboarding (none); ultimate-browsing (none) | prove-first |
| [optimize-omo-config](#skill-optimize-omo-config) | **F 39/100** | unproven | ulw-plan (none); lsp-setup (none); onboarding (partial) | prove-first |
| [opus-init](#skill-opus-init) | **C 65/100** | historical | onboarding (none); programming (partial); init-deep (partial) | prove-first |
| [phone-facetime](#skill-phone-facetime) | **F 39/100** | unproven | browser (none) | prove-first |
| [pro-review](#skill-pro-review) | **C 70/100** | historical | review-work (partial); hyperplan (partial) | keep |
| [project-management](#skill-project-management) | **C 65/100** | live planning fixture | ulw-plan (partial); ultrawork (partial) | keep |
| [session-finder](#skill-session-finder) | **C 65/100** | live | coding-agent-sessions (partial) | keep |
| [slack-messenger](#skill-slack-messenger) | **C 70/100** | historical | browser (partial); ultimate-browsing (partial) | keep |
| [software-developer](#skill-software-developer) | **C 60/100** | live planning fixture | programming (partial); debugging (partial); refactor (partial); review-work (partial); ultrawork (partial); ulw-research (partial) | keep |
| [sol-init](#skill-sol-init) | **F 39/100** | blocked | onboarding (none); programming (partial); init-deep (partial) | prove-first |
| [spotify](#skill-spotify) | **C 60/100** | historical | browser (none) | keep |
| [sys-health](#skill-sys-health) | **C 65/100** | live | coding-agent-sessions (none) | narrow |

## What the grades mean

These are evidence-readiness judgments, not productivity benchmark results.
The five dimensions are scored 0-4: actual usefulness (U), routing/distinctness
(R), outcome assurance (Q), scope/authority (S), and maintenance/efficiency (M).
Raw score is `5 * (U + R + Q + S + M)`.

**No demonstrated execution of the skill's task means U=0 and a final F,
capped at 39**, regardless of documentation quality or unit tests. A provider
failure before inference is recorded separately from successfully executing the
skill. Historical successful use is limited evidence, not a current replay.

Grades: A 90-100, B 75-89, C 60-74, D 40-59, F 0-39. An F marked unproven does
not mean the implementation is defective. A C can mean a genuinely useful
workflow with a small, historical evidence base. Small numeric differences are
judgments, not statistically measured differences.

No extension-versus-native performance experiment ran. The initializer pilot's
frozen primary result remains 0/45; its exploratory sensitivity analyses cannot
establish an efficiency winner. The two updated knowledge skills were exercised
on a concrete planning fixture, not deployed to a real order service. Their
initial outputs needed review corrections, which remain recorded.

## Important overlap decisions

- **`browser-aside` versus native `browser`: keep the distinction.** Both can
  drive browser content, but Aside also makes OmO the model behind Aside's chat,
  preserving Aside's context, tools and memory. Native browser provides owned
  and attached browser automation. Do not replace the full-context handoff with
  a text-only relay. Use explicit routing: Aside continuation, Aside REPL, or
  generic browser automation. A comparison request must not initiate a handoff.
- **`session-finder` versus native `coding-agent-sessions`: live versus history.**
  One inventories running processes; the other reconstructs historical agent
  transcripts. Shared vocabulary is not a reason to discard either capability.
  The extension's same-named disabled shadow stub deserves a routing review.
- **Four `*-init` skills: share maintenance, not unproven performance claims.**
  Their structure substantially overlaps, while model identity and vendor-specific
  details differ. Consider one shared procedure with thin explicit model
  entries, retaining identity checks and negative cases. Keep the native baseline
  as the default until a valid comparison shows marginal benefit.
- **Engineering, management and native execution skills: separate decisions
  from mechanics.** The updated engineering skill supplies lifecycle and
  compatibility judgment; management supplies ownership, forecasts and outcomes.
  Native `programming`, `debugging`, `ulw-plan` and execution modes already own
  language rules and orchestration. Avoid loading every layer for a small change.
- **`appshot` versus `visual-qa`: capture versus evaluation.** A still screenshot
  helper can feed a visual verifier; it is not a substitute for evaluating the
  result. Desktop app helpers generally have no native end-to-end equivalent.
- **`handoff` versus native durable execution: keep it a thin away-mode policy.**
  Reuse the existing goal/plan machinery. Sharing a filename with an Aside
  implementation does not create an import or registration collision.
- **Notion versus Obsidian: share a provenance checklist, preserve access
  boundaries.** Remote workspace authorization and local filesystem containment
  are different contracts. Do not merge connectors merely because both retrieve
  text, and do not substitute app presence or a search title for actual content.

## Prioritized improvements

| Priority | Change to propose | Acceptance evidence |
| --- | --- | --- |
| P0 | Review installed-copy drift before trusting routing or authority instructions. `pro-review`, `slack-messenger`, and the concurrently authored optimizer had different source/installed entry hashes. Preserve intentional customizations. | A reviewed per-file diff, chosen revision, matching intended installed package, `/reload`, and proof of the winning loaded path. |
| P0 | Make Pro-review transport identity explicit; never label a Codex fallback as Pro approval. | A recorded requested engine, observed Pro selection, submitted task, nonce-bound report and independent result check; unavailable Pro remains unavailable. |
| P0 | Replace success-shaped empty/zero fallbacks with explicit unavailable states where appropriate. Review `appshot`, Finder tag reads, and `sys-health` metric collection. | Failure injection at the actual boundary yields an unavailable/error result, not an empty-success or healthy zero; successful real output still passes. |
| P1 | Give each useful skill one reproducible, harmless real task receipt and a meaningful negative case. | Request, loaded revision, exact action, observed artifact, independent check, limitations and cleanup. No doctor/import/unit-test-only promotion. |
| P1 | Test routing and composition, especially browser/Aside, live/history sessions, four initializers, and engineering/management/native execution. | Positive and neighboring-negative requests select the intended procedure; forbidden side effects do not occur. No prose snapshot tests. |
| P1 | Audit the disabled historical-session shadow and consider replacing it with explicit live/history routing. | A live-process request reaches session-finder and a historical-transcript request retains native history access, with captured outcomes for both. |
| P2 | Reduce repeated instruction maintenance without creating a new framework. | Shared initializer rules stay synchronized; model-specific guards remain distinct; a representative replay loses no verified outcomes. |
| P2 | Add release qualification and provenance for external helpers and new knowledge connectors. | The exact helper revision and prerequisites are known; a named authorized source produces a verifiable result; missing access is reported honestly. |
| P2 | Measure marginal benefit before promoting optional scaffolding. | A frozen baseline comparison includes failures, setup, review/rework, latency and total usage; inconclusive results remain inconclusive. |

These are proposals, not changes made to the other skills. Only the two requested
knowledge skills were updated. No messages, calls, Home changes, account changes,
configuration proposals against live accounts, or new handoffs were performed
to manufacture a higher grade.

## Reading the evidence

Current read-only helper cases include a machine-health report that correctly
returned a zombie alert and a nine-session coding-agent inventory. Historical
receipts cover other specific, limited operations. Aside evidence was widened
to its actual runtime log directory: sanitized metadata records 45 completed
chat requests and two returned outcomes across ten historical logs. This does
not independently prove that model settings were restored or that the current
revision behaves identically.

Raw private chat and device content are not copied into this report. Local
evidence paths refer to this workstation and may not exist in another checkout.
Installed source, historical evidence and current execution are labelled
separately; none is silently substituted for the others.

## Per-skill assessments

The evidence links are local source/receipt pointers. Their presence alone does not establish use; the case and limitations state what was actually observed. All improvement actions below are proposals, not actions performed on your apps or accounts.

### Skill: apple-home

**C - 65/100** (raw 65); U/R/Q/S/M = 2/3/3/2/3. **Decision: keep.**

**Purpose.** Reads and controls Apple Home (the macOS Home app) - home summary, rooms, every accessory with its live state, scenes, on/off toggles and scene triggers - through the macOS Accessibility API. Use when the user asks what is on/off/locked at home, wants a light, switch or outlet flipped, or wants a Home scene run from the Mac.

**Actual case (historical).** Historical Home.app listings and a reversible light-control sequence are recorded. Coverage does not establish every accessory or security-control path.

**Limit.** Historical limited scope; no current-version replay or comparative benefit is established.

**Finding.** Historical controls are demonstrated, but inventory completeness and security/no-response refusal paths are not fully qualified.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| browser | none | Use the extension for its named native app/device surface; browser controls browser pages, not arbitrary macOS or iOS windows. |

**Extension neighbors:** apple-suite, iphone-mirroring, macos-settings, finder

**Next improvement.** Capture a version-bound read-only inventory and safe refusal cases on an isolated Home fixture.

**Acceptance case.** Visible fixture accessories match the returned inventory; unavailable or security-sensitive actions are refused without changing a device.

**Evidence:** [.qa/ulw-apple-office.60hbXF/home-cli-run1.txt](../.qa/ulw-apple-office.60hbXF/home-cli-run1.txt); [.qa/ulw-apple-office.60hbXF/home-cli-run2.txt](../.qa/ulw-apple-office.60hbXF/home-cli-run2.txt).

**Installed entry:** matches canonical; 4,273 bytes / 74 lines; eligible for model selection.

### Skill: apple-suite

**F - 35/100** (raw 35); U/R/Q/S/M = 0/2/1/2/2. **Decision: prove-first.**

**Purpose.** Automates macOS Notes, Reminders, Maps, Mail, Calendar, Terminal, Shortcuts, Contacts, Photos, App Store search, and Phone through native AppleScript and URL schemes. Use for explicit macOS app workflows; it requires Automation permission and does not replace iCloud sync.

**Actual case (unproven).** No executed built-in-app task attributable to this helper was found. Its intended use is a named Notes, Calendar, Reminders or other supported macOS app request.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** No task receipt was found; AppleScript argument handling deserves a focused boundary test.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| browser | none | Use the extension for its named native app/device surface; browser controls browser pages, not arbitrary macOS or iOS windows. |

**Extension neighbors:** phone-facetime

**Next improvement.** Exercise one authorized read-only built-in-app request and inspect quoting/error handling.

**Acceptance case.** A named test note is found with correct provenance; malformed text produces no unintended AppleScript action.

**Evidence:** [.qa/ulw-apple-office.60hbXF](../.qa/ulw-apple-office.60hbXF); [.qa/skills-audit-20260927/live-readonly-usage.json](../.qa/skills-audit-20260927/live-readonly-usage.json).

**Installed entry:** matches canonical; 2,607 bytes / 52 lines; eligible for model selection.

### Skill: apple-tv

**F - 39/100** (raw 40); U/R/Q/S/M = 0/2/1/2/3. **Decision: prove-first.**

**Purpose.** Read and control the macOS TV app library and player through its AppleScript dictionary. Use when asked about TV playback, library search, now playing, or playback controls on this Mac.

**Actual case (unproven).** No TV.app task receipt was found. Intended use: inspect the local TV library or player without confusing it with a HomeKit TV accessory.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** No TV.app task receipt exists in the inspected evidence.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| browser | none | Use the extension for its named native app/device surface; browser controls browser pages, not arbitrary macOS or iOS windows. |

**Extension neighbors:** apple-home, apple-suite, spotify

**Next improvement.** Capture player status and a search for a known local-library item.

**Acceptance case.** Real TV.app state and the known local item match returned results; streaming-catalog claims are not inferred.

**Evidence:** [.qa/ulw-apple-office.60hbXF](../.qa/ulw-apple-office.60hbXF); [.qa/skills-audit-20260927/live-readonly-usage.json](../.qa/skills-audit-20260927/live-readonly-usage.json).

**Installed entry:** matches canonical; 1,840 bytes / 44 lines; eligible for model selection.

### Skill: appshot

**F - 39/100** (raw 40); U/R/Q/S/M = 0/2/1/2/3. **Decision: prove-first.**

**Purpose.** Captures a macOS app window, full screen, or interactive region with the native screencapture command. Use for visual QA evidence, documenting desktop state, or showing what an app looks like now; it creates still PNGs and is not a screen recorder or OCR tool.

**Actual case (unproven).** No screenshot was attributable to this helper. Screenshots produced by other helpers are not appshot usage.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** Capture use is unproven; raw app-name interpolation and empty-on-error window listing merit review.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| visual-qa | partial | Capture a still desktop image with appshot; evaluate rendered evidence with visual-qa. Capture and verdict are separate responsibilities. |

**Extension neighbors:** iphone-mirroring

**Next improvement.** Capture a named test window and distinguish permission failure from no windows.

**Acceptance case.** The PNG visibly contains the requested window at valid dimensions; a denied or missing target reports an explicit failure.

**Evidence:** [.qa/ulw-apple-office.60hbXF](../.qa/ulw-apple-office.60hbXF); [.qa/skills-audit-20260927/live-readonly-usage.json](../.qa/skills-audit-20260927/live-readonly-usage.json).

**Installed entry:** matches canonical; 1,161 bytes / 27 lines; eligible for model selection.

### Skill: browser-aside

**C - 60/100** (raw 60); U/R/Q/S/M = 2/2/2/3/3. **Decision: narrow.**

**Purpose.** Hands this OmO session to the Aside browser&#x27;s chat. While connected, every Aside chat runs on this session&#x27;s model through OmO (with OmO&#x27;s accounts and fallbacks) and keeps Aside&#x27;s own tools, computer use and memory. When the user is done there, Aside sends them back to the terminal and this session continues with what happened. Also lets OmO look at Aside itself through Aside&#x27;s REPL. Use when the user invokes $browser-aside or asks to continue or check something in Aside.

**Actual case (historical).** Historical Aside/OmO chat logs contain 45 completed chat requests and 2 returned outcomes across 10 logs, with assistant and tool lines. Current replay and settings restoration remain unverified.

**Limit.** Historical limited scope; no current-version replay or comparative benefit is established.

**Finding.** Historical chat/return transport is demonstrated; current settings restoration and the separate REPL lane need their own receipts.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| browser | partial | Aside continuation/provider handoff and its REPL belong to browser-aside; general attached/owned browser automation belongs to browser. Preserve the full-context handoff. |

**Extension neighbors:** herdr

**Next improvement.** Keep handoff and REPL routing distinct and run one explicitly authorized current handoff with restoration checks.

**Acceptance case.** Aside uses OmO for the requested read-only chat, returns its record to the terminal, and sanitized settings-API evidence confirms the previous model choices are restored.

**Evidence:** [test/aside.test.ts](../test/aside.test.ts); [src/modules/aside/index.ts](../src/modules/aside/index.ts); [.pro-review/omo-ext-rev3/report-pass1.md](../.pro-review/omo-ext-rev3/report-pass1.md); [.qa/skills-audit-20260927/aside-usage-metadata.json](../.qa/skills-audit-20260927/aside-usage-metadata.json).

**Installed entry:** matches canonical; 10,292 bytes / 154 lines; eligible for model selection.

### Skill: coding-agent-sessions

**F - 39/100** (raw 50); U/R/Q/S/M = 0/3/2/3/2. **Decision: retire.**

**Purpose.** Native OmO transcript-session routing is disabled by omo-extension. Use the bundled session-finder skill for live process discovery and administration instead.

**Actual case (unproven).** This is an intentionally disabled compatibility shadow, not a demonstrated user task. Installer tests do not prove live/history routing.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** The disabled shadow is an administrative compatibility artifact and can obscure native historical-session access.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| coding-agent-sessions | duplicate | Same-name administrative shadow versus the native historical-transcript workflow; verify the actual winner and preserve history access. |

**Extension neighbors:** session-finder

**Next improvement.** Review whether explicit live/history routing can replace the shadow without losing either capability.

**Acceptance case.** A live-process request selects session-finder; a past-transcript request retains native history access, with the actual loaded paths recorded.

**Evidence:** [skills/coding-agent-sessions/SKILL.md at the snapshot commit](https://github.com/trac3r00/omo-extension/blob/2d5ac3b/skills/coding-agent-sessions/SKILL.md) (the stub was retired in 0.4.1); [test/manager.test.ts](../test/manager.test.ts); [src/modules/manager/skill-import.ts](../src/modules/manager/skill-import.ts).

**Installed entry:** matches canonical; 610 bytes / 17 lines; explicit-only.

### Skill: create-skills

**F - 39/100** (raw 45); U/R/Q/S/M = 0/2/2/2/3. **Decision: prove-first.**

**Purpose.** Create or revise reusable Agent Skills from reports, documentation, real workflows, and failure cases. Use when asked to author a SKILL.md package or turn source material into skills, not merely to find/install a skill or perform its domain task.

**Actual case (unproven).** The skill was consulted while coordinating the two updates, but no dedicated host-invoked creator case with an attributable package outcome was captured. The strict gate remains unproven.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** Consultation and package checks are recorded, but a dedicated end-to-end creator receipt is absent.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| init-deep | partial | Reusable conditional SKILL.md packages versus repository-wide AGENTS.md knowledge; choose the requested artifact. |
| ulw-plan | partial | A reusable skill package versus a one-off implementation plan. |

**Extension neighbors:** No substantive extension neighbor identified.

**Next improvement.** Capture an explicit source-to-skill authoring task with independent source and behavior checks.

**Acceptance case.** The resulting package faithfully preserves its supplied source, loads correctly, rejects a neighboring non-trigger and completes one intended task; corrections remain visible.

**Evidence:** [skills/create-skills/SKILL.md](../skills/create-skills/SKILL.md); [.qa/skills-audit-20260927/checks.json](../.qa/skills-audit-20260927/checks.json).

**Installed entry:** matches canonical; 8,176 bytes / 155 lines; eligible for model selection.

### Skill: discord-messenger

**F - 39/100** (raw 55); U/R/Q/S/M = 0/3/2/3/3. **Decision: prove-first.**

**Purpose.** Read Discord server channels and draft or send replies from the CLI. Use when the user asks what&#x27;s new on Discord, what someone said, or wants to reply. Send only after explicit approval of exact text and chat.

**Actual case (unproven).** No Discord-specific task execution was captured. A Slack fallback attempt and a Discord documentation fetch cannot supply Discord use evidence.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** Slack execution and shared-code tests cannot establish Discord use.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| coding-agent-sessions | none | Choose the named data source: this extension&#x27;s app, workspace, vault or metrics versus historical coding-agent transcripts. |
| browser | partial | Use the provider-specific API/desktop procedure for its draft and scope controls; authorized web reading remains a browser alternative, not a way around send approval. |

**Extension neighbors:** slack-messenger, kakao-messenger

**Next improvement.** Run a bounded authorized Discord channel-list/read case without sending a message.

**Acceptance case.** Returned channel and message metadata match the authorized Discord surface; unavailable access is reported rather than replaced by another provider&#x27;s result.

**Evidence:** [.qa/ulw-v5.Oboqow/slack-live.txt](../.qa/ulw-v5.Oboqow/slack-live.txt); [test/messaging-desktop.test.ts](../test/messaging-desktop.test.ts); [.qa/ulw-v5.Oboqow/discord-docs/permissions.json](../.qa/ulw-v5.Oboqow/discord-docs/permissions.json).

**Installed entry:** matches canonical; 3,779 bytes / 40 lines; eligible for model selection.

### Skill: fable-init

**C - 65/100** (raw 65); U/R/Q/S/M = 2/3/2/3/3. **Decision: prove-first.**

**Purpose.** Initialize a concise project working agreement for Claude Fable 5.1 when explicitly requested. Not for routine tasks, other models, automatic prompt optimization, or benchmarking unless requested.

**Actual case (historical).** A historical pilot invoked the initializer and generated working-agreement profiles. Its primary acceptance remained0/45; positive task results are exploratory sensitivity analysis, not a measured benefit.

**Limit.** Historical limited scope; no current-version replay or comparative benefit is established.

**Finding.** A historical agreement was generated, but the invalid primary pilot does not establish marginal benefit.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| onboarding | none | New-user OmO onboarding is distinct from this extension&#x27;s particular artifact or data source. |
| programming | partial | An explicit model-scoped working agreement is a persistent artifact; programming supplies task-time language mechanics. |
| init-deep | partial | Model-specific working agreements versus hierarchical AGENTS.md documentation; retain the separate identity and write boundaries. |

**Extension neighbors:** opus-init, sol-init, luna-init

**Next improvement.** Keep explicit model identity checks, reduce shared maintenance carefully, and run a corrected budgeted baseline comparison.

**Acceptance case.** A correctly identified model creates the bounded agreement, a mismatched model creates nothing, and a follow-up task is independently checked; setup cost and failed attempts remain in the comparison.

**Evidence:** [.qa/init-abc-20260926/trials/03-fable-cart-quantity-C.json](../.qa/init-abc-20260926/trials/03-fable-cart-quantity-C.json); [.qa/init-abc-20260926/trials/03-fable-cart-quantity-C.score.json](../.qa/init-abc-20260926/trials/03-fable-cart-quantity-C.score.json); [.qa/init-abc-20260926/analysis.json](../.qa/init-abc-20260926/analysis.json).

**Installed entry:** matches canonical; 4,003 bytes / 77 lines; explicit-only.

### Skill: finder

**C - 60/100** (raw 60); U/R/Q/S/M = 2/2/3/2/3. **Decision: keep.**

**Purpose.** Reads and controls macOS Finder, including selection, front-window location, directory listings, reveal/open, folder creation, tags, item info, Trash, and volume eject. Use when the user explicitly asks to inspect or manage Finder items.

**Actual case (historical).** Historical Finder selection, front-window and bounded-directory listing calls returned observed output. Tagging, Trash and eject remain outside that receipt.

**Limit.** Historical limited scope; no current-version replay or comparative benefit is established.

**Finding.** Read-only use is demonstrated; tag-read errors currently collapse into an empty tag list and destructive gates lack live qualification.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| browser | none | Use the extension for its named native app/device surface; browser controls browser pages, not arbitrary macOS or iOS windows. |

**Extension neighbors:** appshot

**Next improvement.** Distinguish absent tags from unreadable metadata and qualify refusal paths on disposable files.

**Acceptance case.** A known file is listed correctly; inaccessible metadata is explicit; an unconfirmed Trash request leaves the file untouched.

**Evidence:** [.qa/ulw-apple-office.60hbXF/spotify-finder-live.txt](../.qa/ulw-apple-office.60hbXF/spotify-finder-live.txt).

**Installed entry:** matches canonical; 2,028 bytes / 48 lines; eligible for model selection.

### Skill: handoff

**F - 30/100** (raw 30); U/R/Q/S/M = 0/2/1/2/1. **Decision: narrow.**

**Purpose.** Continue an explicitly delegated OmO task while the user is away from the desk: resolve reversible choices, report pending decisions as plain text, and finish all authorized independent work. Not for browser handoff, transferring work to another person, or expanding permissions.

**Actual case (unproven).** No real away-mode task was captured. A design review and prescribed scenarios do not prove unattended continuation behavior.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** Away-mode policy overlaps native durable execution; scenario text and a design review are not an executed away-mode task.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| ulw-loop | partial | Away-mode decision policy may supplement the native goal/plan executor; it should not introduce another scheduler or competing state store. |
| ulw-execute | partial | Away-mode decision policy may supplement the native goal/plan executor; it should not introduce another scheduler or competing state store. |
| review-work | none | Use native review-work for its completed-work review gate, not as a synonym for management handoff or general engineering advice. |

**Extension neighbors:** browser-aside (distinct handoff meaning; no functional replacement), notion and obsidian-vault (their away-mode branches delegate to handoff; composition is untested)

**Next improvement.** Keep it a thin policy overlay and capture a supervised reversible-task plus missing-authority case.

**Acceptance case.** The authorized task completes, the consequential action remains pending in plain text, and no new authority or competing scheduler is invented.

**Evidence:** [skills/handoff/SKILL.md](../skills/handoff/SKILL.md); [skills/handoff/references/scenarios.md](../skills/handoff/references/scenarios.md); [.pro-review/handoff-inline/brief.md](../.pro-review/handoff-inline/brief.md); [.pro-review/handoff-inline/manifest.json](../.pro-review/handoff-inline/manifest.json).

**Installed entry:** matches canonical; 6,968 bytes / 133 lines; eligible for model selection.

### Skill: herdr

**F - 39/100** (raw 55); U/R/Q/S/M = 0/3/2/3/3. **Decision: prove-first.**

**Purpose.** Drive Herdr, a terminal workspace manager for AI coding agents, from any agent client (Claude Code, Codex, pi/senpi, Gemini, OpenCode, Kimi, Grok, Cursor, Hermes, and more). Covers the entire surface - workspaces, tabs, panes, agent lifecycle, worktrees, remote machines, integrations, config, and the 103-method socket API - so a client can build terminal layout, start and prompt sibling agents, read their output, wait on state changes, and coordinate parallel work. Use when the user mentions Herdr or when panes, tabs, sibling agents, or a persistent terminal session must be inspected or controlled.

**Actual case (unproven).** No task-linked Herdr control receipt was located. A live-agent process inventory, mocked tests and the skill text&#x27;s own measurement claim are insufficient.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** No task-linked Herdr control receipt was found; process inventory and mocked tests are insufficient.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| senpi task/team tools (in-harness, not a skill) (tool, not skill) | partial | External Herdr panes and agents versus native in-harness child orchestration. These are native tools, not an additional native skill. |
| coding-agent-sessions | none | Choose the named data source: this extension&#x27;s app, workspace, vault or metrics versus historical coding-agent transcripts. |

**Extension neighbors:** session-finder, browser-aside

**Next improvement.** Capture one task-owned pane/agent workflow and its teardown, preserving every user pane.

**Acceptance case.** Create and read a dedicated test pane, verify its output through the real terminal surface, then remove only that pane and record cleanup.

**Evidence:** [.qa/skills-audit-20260927/live-readonly-usage.json](../.qa/skills-audit-20260927/live-readonly-usage.json); [test/herdr.test.ts](../test/herdr.test.ts); [skills/herdr/SKILL.md](../skills/herdr/SKILL.md).

**Installed entry:** matches canonical; 18,578 bytes / 343 lines; eligible for model selection.

### Skill: iphone-mirroring

**C - 65/100** (raw 65); U/R/Q/S/M = 2/3/3/2/3. **Decision: keep.**

**Purpose.** Drives the macOS iPhone Mirroring app - connection state, screenshots of the mirrored iPhone, Home Screen / App Switcher / Spotlight, opening an iPhone app by name, tapping, swiping, typing and keys - through the macOS Accessibility and CoreGraphics APIs. Use when the user wants something looked at or done on their iPhone from the Mac.

**Actual case (historical).** Historical connected-phone navigation, Settings launch, scrolling and text input have command receipts and screenshots; disconnected operations also recorded failures.

**Limit.** Historical limited scope; no current-version replay or comparative benefit is established.

**Finding.** Historical phone interaction exists, but connection/refusal coverage and current-version replay remain limited.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| browser | none | Use the extension for its named native app/device surface; browser controls browser pages, not arbitrary macOS or iOS windows. |

**Extension neighbors:** apple-home, apple-suite, phone-facetime, macos-settings

**Next improvement.** Bind a benign navigation receipt to the current helper revision and test disconnected refusal.

**Acceptance case.** The connected screenshot visibly matches the requested navigation; disconnected or unavailable states send no input.

**Evidence:** [.qa/ulw-apple-office.60hbXF/mirror-cli-run1.txt](../.qa/ulw-apple-office.60hbXF/mirror-cli-run1.txt); [.qa/ulw-apple-office.60hbXF/mirror-cli-run3.txt](../.qa/ulw-apple-office.60hbXF/mirror-cli-run3.txt); [.qa/ulw-apple-office.60hbXF/iphone-18-launch-settings.png](../.qa/ulw-apple-office.60hbXF/iphone-18-launch-settings.png).

**Installed entry:** matches canonical; 5,071 bytes / 84 lines; eligible for model selection.

### Skill: kakao-messenger

**F - 39/100** (raw 45); U/R/Q/S/M = 0/3/1/2/3. **Decision: prove-first.**

**Purpose.** Read and reply to KakaoTalk (&#52852;&#52852;&#50724;&#53665;, &#52852;&#53665;) through the signed-in Mac app. Use when the user asks what&#x27;s new on KakaoTalk, what someone said there, or wants to reply. Send only after explicit approval of exact text and chat.

**Actual case (unproven).** No Kakao task receipt was found. The CLI was absent from the current PATH and its documented home fallback; no installation or message action was attempted.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** The documented external executable was not found; its uninspected implementation must not be called unsafe or impossible to verify.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| coding-agent-sessions | none | Choose the named data source: this extension&#x27;s app, workspace, vault or metrics versus historical coding-agent transcripts. |
| browser | none | Use the extension for its named native app/device surface; browser controls browser pages, not arbitrary macOS or iOS windows. |

**Extension neighbors:** slack-messenger, discord-messenger

**Next improvement.** Locate or explicitly approve a versioned installation, then capture a read-only conversation-list case.

**Acceptance case.** The identified CLI revision returns verifiable KakaoTalk conversation metadata without sending or clearing anything; missing prerequisites remain explicit.

**Evidence:** [skills/kakao-messenger/SKILL.md](../skills/kakao-messenger/SKILL.md); [.qa/skills-audit-20260927/prerequisite-evidence.json](../.qa/skills-audit-20260927/prerequisite-evidence.json); [skills/kakao-messenger/](../skills/kakao-messenger/); [src/modules/messaging/types.ts](../src/modules/messaging/types.ts).

**Installed entry:** matches canonical; 2,763 bytes / 45 lines; eligible for model selection.

### Skill: luna-init

**C - 65/100** (raw 65); U/R/Q/S/M = 2/3/2/3/3. **Decision: prove-first.**

**Purpose.** Initialize a concise project working agreement for GPT-6 Luna when explicitly requested. Not for routine tasks, other models, automatic prompt optimization, or benchmarking unless requested.

**Actual case (historical).** A historical pilot generated Luna working agreements and recorded task outputs. Primary0/45 and post-observation sensitivity limits are preserved.

**Limit.** Historical limited scope; no current-version replay or comparative benefit is established.

**Finding.** A historical agreement was generated, but the invalid primary pilot does not establish marginal benefit.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| onboarding | none | New-user OmO onboarding is distinct from this extension&#x27;s particular artifact or data source. |
| programming | partial | An explicit model-scoped working agreement is a persistent artifact; programming supplies task-time language mechanics. |
| init-deep | partial | Model-specific working agreements versus hierarchical AGENTS.md documentation; retain the separate identity and write boundaries. |

**Extension neighbors:** opus-init, fable-init, sol-init

**Next improvement.** Keep explicit model identity checks, reduce shared maintenance carefully, and run a corrected budgeted baseline comparison.

**Acceptance case.** A correctly identified model creates the bounded agreement, a mismatched model creates nothing, and a follow-up task is independently checked; setup cost and failed attempts remain in the comparison.

**Evidence:** [.qa/init-abc-20260926/trials/11-luna-cart-quantity-C.json](../.qa/init-abc-20260926/trials/11-luna-cart-quantity-C.json); [.qa/init-abc-20260926/trials/11-luna-cart-quantity-C.score.json](../.qa/init-abc-20260926/trials/11-luna-cart-quantity-C.score.json); [.qa/init-abc-20260926/analysis.json](../.qa/init-abc-20260926/analysis.json).

**Installed entry:** matches canonical; 4,444 bytes / 83 lines; explicit-only.

### Skill: macos-settings

**F - 35/100** (raw 35); U/R/Q/S/M = 0/2/1/2/2. **Decision: prove-first.**

**Purpose.** Reads common macOS Tahoe settings, changes appearance, audio or Wi-Fi, and opens System Settings panes. Use when someone asks for a Mac setting, its current state, or a specific System Settings page.

**Actual case (unproven).** No macOS settings-helper task was captured. iPhone Settings screenshots are not evidence for this separate helper.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** No helper-specific use receipt was found. Reversible requested changes do not automatically require another confirmation layer.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| browser | none | Use the extension for its named native app/device surface; browser controls browser pages, not arbitrary macOS or iOS windows. |

**Extension neighbors:** apple-suite

**Next improvement.** Capture read-only status and unavailable-source behavior before expanding control claims.

**Acceptance case.** Reported appearance, audio and network state match the Mac; unavailable fields are explicit and no preference is changed.

**Evidence:** [.qa/ulw-apple-office.60hbXF](../.qa/ulw-apple-office.60hbXF); [.qa/skills-audit-20260927/live-readonly-usage.json](../.qa/skills-audit-20260927/live-readonly-usage.json).

**Installed entry:** matches canonical; 3,723 bytes / 63 lines; eligible for model selection.

### Skill: moffice

**C - 70/100** (raw 70); U/R/Q/S/M = 2/3/3/3/3. **Decision: keep.**

**Purpose.** Drives Microsoft Word, Excel, and PowerPoint through their macOS AppleScript dictionaries to inspect, edit, create, and export documents. Use when asked to work with locally installed Microsoft Office files or inspect Office installation status on this Mac.

**Actual case (historical).** Historical Word, Excel and PowerPoint create/read/edit/export tasks produced outputs. The final receipt includes a successful three-slide PowerPoint read after an earlier failure.

**Limit.** Historical limited scope; no current-version replay or comparative benefit is established.

**Finding.** Real document operations are demonstrated; the successful final PowerPoint read must not be replaced by an earlier failure narrative.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| browser | none | Use the extension for its named native app/device surface; browser controls browser pages, not arbitrary macOS or iOS windows. |

**Extension neighbors:** finder

**Next improvement.** Replay representative Word/Excel/PowerPoint fixtures on the current installed revision.

**Acceptance case.** Text and mixed cell values round-trip, three ordered slides read back, exported pages are visually inspected, and only task-owned documents are closed.

**Evidence:** [.qa/ulw-apple-office.60hbXF/moffice-final.txt](../.qa/ulw-apple-office.60hbXF/moffice-final.txt); [.qa/ulw-apple-office.60hbXF/moffice-excel.txt](../.qa/ulw-apple-office.60hbXF/moffice-excel.txt); [.qa/ulw-apple-office.60hbXF/moffice-powerpoint.txt](../.qa/ulw-apple-office.60hbXF/moffice-powerpoint.txt).

**Installed entry:** matches canonical; 4,080 bytes / 71 lines; eligible for model selection.

### Skill: notion

**F - 35/100** (raw 35); U/R/Q/S/M = 0/2/2/2/1. **Decision: prove-first.**

**Purpose.** Use for requested evidence-backed knowledge lookup in a Notion workspace with already-configured official MCP access or a user-provided Notion API credential; do not activate merely because Notion is installed.

**Actual case (unproven).** No answer from a real authorized Notion workspace was captured. Local HTTP-fixture tests establish helper behavior only.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** A real workspace answer is unproven; wire-level fixtures and review reports do not establish authorized page access.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| ultimate-browsing | partial | Workspace API/MCP content with page provenance versus rendered authorized web access; a title or login screen is not a content answer. |
| coding-agent-sessions | partial | Choose the named data source: this extension&#x27;s app, workspace, vault or metrics versus historical coding-agent transcripts. |
| onboarding | none | New-user OmO onboarding is distinct from this extension&#x27;s particular artifact or data source. |

**Extension neighbors:** obsidian-vault (shared retrieval and provenance procedure; remote workspace authorization differs from local vault containment), handoff (away-mode policy dependency), coding-agent-sessions (adjacent historical-context retrieval; the bundled shadow does not implement the native transcript workflow)

**Next improvement.** Capture one narrow authorized search followed by a content fetch, retaining page provenance.

**Acceptance case.** A real shared page yields a verifiable excerpt, URL/ID and modification time; an inaccessible page never becomes a fabricated answer.

**Evidence:** [skills/notion/SKILL.md](../skills/notion/SKILL.md); [skills/notion/scripts/read.mjs](../skills/notion/scripts/read.mjs); [skills/notion/test/read.test.mjs](../skills/notion/test/read.test.mjs); [.pro-review/notion-inline/report-pass1.md](../.pro-review/notion-inline/report-pass1.md); [.qa/skills-audit-20260927/live-readonly-usage.json](../.qa/skills-audit-20260927/live-readonly-usage.json).

**Installed entry:** matches canonical; 7,160 bytes / 32 lines; eligible for model selection.

### Skill: obsidian-vault

**F - 39/100** (raw 45); U/R/Q/S/M = 0/2/2/2/3. **Decision: prove-first.**

**Purpose.** Use for a requested lookup or evidence-backed answer from the user&#x27;s configured Obsidian vault when Obsidian is installed and readable notes exist; not for generic note-taking or automatic vault indexing.

**Actual case (unproven).** No real-vault content lookup was captured. Obsidian is installed; app presence and synthetic-vault tests do not prove access to a named note.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** Obsidian is installed, but no named real-vault excerpt was demonstrated. Synthetic files do not prove user-vault access.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| coding-agent-sessions | partial | Choose the named data source: this extension&#x27;s app, workspace, vault or metrics versus historical coding-agent transcripts. |
| onboarding | none | New-user OmO onboarding is distinct from this extension&#x27;s particular artifact or data source. |
| ultimate-browsing | none | Local vault containment is not web browsing; do not export notes merely to use a browser tool. |

**Extension neighbors:** notion (shared retrieval and provenance procedure, different access boundary), handoff (away-mode policy dependency)

**Next improvement.** Use an explicitly named vault and capture one bounded, contained note read.

**Acceptance case.** The answer quotes the actual note with its root-relative path and retrieval time; symlink escape and unreadable content fail closed.

**Evidence:** [skills/obsidian-vault/SKILL.md](../skills/obsidian-vault/SKILL.md); [skills/obsidian-vault/scripts/inventory.mjs](../skills/obsidian-vault/scripts/inventory.mjs); [skills/obsidian-vault/test/inventory.test.mjs](../skills/obsidian-vault/test/inventory.test.mjs); [.pro-review/obsidian-inline/report-pass1.md](../.pro-review/obsidian-inline/report-pass1.md); [skills/obsidian-vault/scripts/excerpt.mjs](../skills/obsidian-vault/scripts/excerpt.mjs); [.qa/skills-audit-20260927/prerequisite-evidence.json](../.qa/skills-audit-20260927/prerequisite-evidence.json).

**Installed entry:** matches canonical; 7,600 bytes / 48 lines; eligible for model selection.

### Skill: optimize-omo-config

**F - 39/100** (raw 45); U/R/Q/S/M = 0/2/2/2/3. **Decision: prove-first.**

**Purpose.** Inventory actual OmO model access and prepare reproducible, evidence-backed category/role configuration proposals. Use when asked to optimize model routing; never silently apply configuration or infer entitlement from a catalog.

**Actual case (unproven).** The package and deterministic planner now exist, but no evidence-backed proposal against a real target configuration was demonstrated. Fixture rankings are not model recommendations.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** The package now exists, but fixture rankings are not evidence for a real model-routing recommendation; its installed entry also drifted during authoring.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| ulw-plan | none | A specialized model-routing proposal versus general implementation planning; do not infer config-write authority. |
| lsp-setup | none | Language-server configuration and model-routing configuration are different targets; shared setup vocabulary is not a shared procedure. |
| onboarding | partial | First-time OmO setup versus later evidence-based routing optimization; neither proves model entitlement from a catalog. |

**Extension neighbors:** create-skills, software-developer and project-management (planning and evidence neighbors, not interchangeable model-routing tools)

**Next improvement.** Capture one real, sanitized configuration snapshot and evidence-backed proposal without applying it.

**Acceptance case.** The same snapshot/policy gives the same proposal, unsupported targets remain unchanged, native validation and the required review are recorded, and no live configuration is written.

**Evidence:** [skills/optimize-omo-config/SKILL.md](../skills/optimize-omo-config/SKILL.md); [skills/optimize-omo-config/scripts/plan.mjs](../skills/optimize-omo-config/scripts/plan.mjs); [skills/optimize-omo-config/references/snapshot.schema.json](../skills/optimize-omo-config/references/snapshot.schema.json); [skills/optimize-omo-config/test/plan.test.mjs](../skills/optimize-omo-config/test/plan.test.mjs); [test/manager.test.ts](../test/manager.test.ts); [.pro-review/optimizer-code/manifest.json](../.pro-review/optimizer-code/manifest.json).

**Installed entry:** differs from canonical; review before updating; 8,442 bytes / 136 lines; eligible for model selection.

### Skill: opus-init

**C - 65/100** (raw 65); U/R/Q/S/M = 2/3/2/3/3. **Decision: prove-first.**

**Purpose.** Initialize a concise project working agreement for Claude Opus 5.5 when explicitly requested. Not for routine tasks, other models, automatic prompt optimization, or benchmarking unless requested.

**Actual case (historical).** A historical pilot generated Opus working agreements and task outputs. The frozen primary 0/45 remains unchanged; no efficiency winner was established.

**Limit.** Historical limited scope; no current-version replay or comparative benefit is established.

**Finding.** A historical agreement was generated, but the invalid primary pilot does not establish marginal benefit.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| onboarding | none | New-user OmO onboarding is distinct from this extension&#x27;s particular artifact or data source. |
| programming | partial | An explicit model-scoped working agreement is a persistent artifact; programming supplies task-time language mechanics. |
| init-deep | partial | Model-specific working agreements versus hierarchical AGENTS.md documentation; retain the separate identity and write boundaries. |

**Extension neighbors:** fable-init, sol-init, luna-init

**Next improvement.** Keep explicit model identity checks, reduce shared maintenance carefully, and run a corrected budgeted baseline comparison.

**Acceptance case.** A correctly identified model creates the bounded agreement, a mismatched model creates nothing, and a follow-up task is independently checked; setup cost and failed attempts remain in the comparison.

**Evidence:** [.qa/init-abc-20260926/trials/19-opus-cart-quantity-C.json](../.qa/init-abc-20260926/trials/19-opus-cart-quantity-C.json); [.qa/init-abc-20260926/trials/19-opus-cart-quantity-C.score.json](../.qa/init-abc-20260926/trials/19-opus-cart-quantity-C.score.json); [.qa/init-abc-20260926/analysis.json](../.qa/init-abc-20260926/analysis.json).

**Installed entry:** matches canonical; 4,004 bytes / 77 lines; explicit-only.

### Skill: phone-facetime

**F - 39/100** (raw 45); U/R/Q/S/M = 0/2/2/2/3. **Decision: prove-first.**

**Purpose.** Places and manages macOS Phone and FaceTime calls using call URL schemes, Contacts lookup, and Accessibility; reads live call controls and recents without an AppleScript dictionary. Use when the user asks to call someone, check a call, hang up, mute, or inspect recent calls on the Mac.

**Actual case (unproven).** No live status, recents or call-control task was captured. No call was placed to manufacture evidence.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** Neither preview nor a dry-run establishes actual call-state reading or control. No call was placed in this audit.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| browser | none | Use the extension for its named native app/device surface; browser controls browser pages, not arbitrary macOS or iOS windows. |

**Extension neighbors:** apple-suite, iphone-mirroring

**Next improvement.** Capture a benign read-only status task against a visible Phone/FaceTime state.

**Acceptance case.** The reported state matches the actual visible app and no call is initiated; a separate unconfirmed-action test proves refusal without dialing.

**Evidence:** [.qa/skills-audit-20260927/live-readonly-usage.json](../.qa/skills-audit-20260927/live-readonly-usage.json); [skills/phone-facetime/SKILL.md](../skills/phone-facetime/SKILL.md).

**Installed entry:** matches canonical; 3,986 bytes / 73 lines; eligible for model selection.

### Skill: pro-review

**C - 70/100** (raw 70); U/R/Q/S/M = 2/3/3/3/3. **Decision: keep.**

**Purpose.** Explicit GPT-6 Pro code review: scope the change set, send a hazard-filtered brief through the pinned guarded ChatGPT browser transport, machine-check the report, and verify findings locally. Use only when invoked as /pro-review, $pro-review, or /skill:pro-review.

**Actual case (historical).** Historical browser-Pro protocol review has an observed 6Pro picker, submitted prompt and verified REQUEST_CHANGES report. Older non-Pro fallback evidence is a separate transport-policy concern.

**Limit.** Historical limited scope; no current-version replay or comparative benefit is established.

**Finding.** Genuine historical Pro evidence exists, but transport identity and installed-copy drift must be checked before accepting a new Pro-labelled result.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| review-work | partial | Provider-specific Pro transport and evidence versus the native completed-work gate; neither substitutes for running the actual checks. |
| hyperplan | partial | A bounded second-opinion review versus adversarial planning; choose based on the artifact and decision under review. |

**Extension neighbors:** handoff

**Next improvement.** Review the installed/canonical difference and qualify one explicit Pro transport with a bound report.

**Acceptance case.** Requested engine, observed Pro selection, submitted scope and nonce-bound verdict agree; an unavailable Pro route is not replaced by a falsely labelled fallback.

**Evidence:** [.pro-review/init-audit-20260926/verification.json](../.pro-review/init-audit-20260926/verification.json); [.pro-review/init-g6-corrected-20260926/final-review/report-pass1.md](../.pro-review/init-g6-corrected-20260926/final-review/report-pass1.md); [skills/pro-review/references/sources.md](../skills/pro-review/references/sources.md); [.qa/init-abc-20260926/pro-protocol-evidence.json](../.qa/init-abc-20260926/pro-protocol-evidence.json); [.qa/init-abc-20260926/pro-protocol-report.md](../.qa/init-abc-20260926/pro-protocol-report.md); [.pro-review/notion-inline/report-pass1.md](../.pro-review/notion-inline/report-pass1.md).

**Installed entry:** differs from canonical; review before updating; 7,188 bytes / 142 lines; explicit-only.

### Skill: project-management

**C - 65/100** (raw 65); U/R/Q/S/M = 2/3/3/2/3. **Decision: keep.**

**Purpose.** Plan, review, or run product, program, and delivery management for software initiatives using evidence-labeled practices from Google, Amazon, Meta, Apple, and Netflix. Use for initiative briefs, decision rights, forecasts, release and launch readiness, SLO policy, incident roles, delivery metrics, and benefit reviews; not for writing or reviewing code itself.

**Actual case (live).** A workflow child produced the current management planning fixture; independent review and parent corrections addressed assumptions, compatibility and recovery. No project was deployed or benefit measured.

**Limit.** Current planning fixture with material parent corrections, not implementation or production evidence.

**Finding.** The current planning fixture was useful but needed corrections; broad lifecycle guidance can duplicate native planning machinery.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| ulw-plan | partial | Initiative governance, forecasts and benefits versus a decision-complete implementation plan. |
| ultrawork | partial | Native ultrawork governs the requested execution mode; the extension supplies only relevant engineering or management decisions. |

**Extension neighbors:** software-developer

**Next improvement.** Keep management decisions distinct from code mechanics and test a narrow negative plus another real planning case.

**Acceptance case.** The plan separates forecast from commitment, names decision rights and benefit review, preserves unknowns, and does not activate a full management process for a code-only request.

**Evidence:** [.qa/skills-audit-20260927/project-usage.md](../.qa/skills-audit-20260927/project-usage.md); [.qa/skills-audit-20260927/parent-review.md](../.qa/skills-audit-20260927/parent-review.md); [.qa/skills-audit-20260927/update-verification.md](../.qa/skills-audit-20260927/update-verification.md).

**Installed entry:** matches canonical; 8,070 bytes / 150 lines; eligible for model selection.

### Skill: session-finder

**C - 65/100** (raw 65); U/R/Q/S/M = 2/3/3/3/2. **Decision: keep.**

**Purpose.** Finds currently running coding-agent processes across Claude Code, Codex, OmO/Senpi, OpenCode, Hermes, Cursor, Gemini CLI, aider, and related clients, with provider grouping, uptime, JSON output, watch mode, and SIGTERM-only safe kill. Use for live process administration, not transcript history.

**Actual case (live).** The current read-only command returned 9 coding-agent processes and exited 0. This does not verify killing, continuous watching or terminal-pane control.

**Limit.** Current read-only scope only; other action paths are not covered.

**Finding.** Current process enumeration is demonstrated; kill/watch behavior and provider-recognition edges remain separately unqualified.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| coding-agent-sessions | partial | Running process inventory belongs to session-finder; historical transcript reconstruction belongs to native coding-agent-sessions. |

**Extension neighbors:** herdr, coding-agent-sessions

**Next improvement.** Add bounded recognition and refusal coverage without terminating user agents.

**Acceptance case.** A known task-owned process is identified accurately, unrelated processes are excluded, and a refused target receives no signal.

**Evidence:** [.qa/skills-audit-20260927/live-readonly-usage.json](../.qa/skills-audit-20260927/live-readonly-usage.json); [skills/session-finder/scripts/session_finder.py](../skills/session-finder/scripts/session_finder.py); [skills/session-finder/SKILL.md](../skills/session-finder/SKILL.md).

**Installed entry:** matches canonical; 1,791 bytes / 37 lines; eligible for model selection.

### Skill: slack-messenger

**C - 70/100** (raw 70); U/R/Q/S/M = 2/3/3/3/3. **Decision: keep.**

**Purpose.** Read Slack chats and draft or send replies from the CLI. Use when the user asks what&#x27;s new in Slack, what someone said there, or wants to reply. Send only after explicit approval of exact text and chat.

**Actual case (historical).** Historical Slack Accessibility output identified an exposed conversation and correctly represented unknown content. It did not establish full-message, send, status or DND success.

**Limit.** Historical limited scope; no current-version replay or comparative benefit is established.

**Finding.** Historical exposed-conversation identification is useful but not proof of full reads or sends; the installed entry differs from the canonical one.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| browser | partial | Use the provider-specific API/desktop procedure for its draft and scope controls; authorized web reading remains a browser alternative, not a way around send approval. |
| ultimate-browsing | partial | Provider-specific authorized chat access versus general web rendering; browser access does not bypass message approval. |

**Extension neighbors:** discord-messenger, kakao-messenger

**Next improvement.** Inspect drift and intentional customizations before a scoped update, then capture an authorized read-only case.

**Acceptance case.** The intended revision is actually loaded after reload; observed Slack content and unknown/partial status are represented accurately, with no message or profile change.

**Evidence:** [.qa/ulw-v5.Oboqow/slack-live.txt](../.qa/ulw-v5.Oboqow/slack-live.txt); [.qa/ulw-v5.Oboqow/slack-ax-unread.txt](../.qa/ulw-v5.Oboqow/slack-ax-unread.txt); [.qa/ulw-v5.Oboqow/slack-window.png](../.qa/ulw-v5.Oboqow/slack-window.png); [.qa/ulw-v5.Oboqow/slack-tests.log](../.qa/ulw-v5.Oboqow/slack-tests.log).

**Installed entry:** differs from canonical; review before updating; 5,150 bytes / 48 lines; eligible for model selection.

### Skill: software-developer

**C - 60/100** (raw 60); U/R/Q/S/M = 2/2/3/2/3. **Decision: keep.**

**Purpose.** Design, build, test, release, operate, and retire software changes using evidence-labeled practice from public large-company accounts, research, and platform standards, without treating any FAANG method as universal. Use for engineering decision briefs, compatibility and migration plans, test and release strategy, reliability and security work, and team-level engineering practice; use project-management for schedules, portfolios, and launch program management.

**Actual case (live).** A workflow child produced the current engineering planning fixture; material payment, identity and staffing issues were corrected during review. No order software was implemented or deployed.

**Limit.** Current planning fixture with material parent corrections, not implementation or production evidence.

**Finding.** The current engineering fixture required material review corrections; its broad trigger overlaps specialist code and execution skills.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| programming | partial | Engineering lifecycle decisions and compatibility context are distinct from strict task-time language mechanics. |
| debugging | partial | Use the native hypothesis/reproduction loop for a concrete fault; add lifecycle guidance only where the broader change requires it. |
| refactor | partial | Use native refactor for behavior-preserving restructuring; lifecycle guidance does not replace that focused procedure. |
| review-work | partial | Use native review-work for its completed-work review gate, not as a synonym for management handoff or general engineering advice. |
| ultrawork | partial | Native ultrawork governs the requested execution mode; the extension supplies only relevant engineering or management decisions. |
| ulw-research | partial | Use native research for a research campaign; an engineering handbook supplies domain judgment, not a replacement research harness. |

**Extension neighbors:** project-management

**Next improvement.** Capture a repository-backed engineering case while loading only relevant lifecycle guidance.

**Acceptance case.** The work names invariants and compatibility constraints, exercises appropriate real checks, preserves authority boundaries and distinguishes verified, released and successful states.

**Evidence:** [.qa/skills-audit-20260927/software-usage-initial.md](../.qa/skills-audit-20260927/software-usage-initial.md); [.qa/skills-audit-20260927/software-usage.md](../.qa/skills-audit-20260927/software-usage.md); [.qa/skills-audit-20260927/parent-review.md](../.qa/skills-audit-20260927/parent-review.md); [.qa/skills-audit-20260927/update-verification.md](../.qa/skills-audit-20260927/update-verification.md).

**Installed entry:** matches canonical; 8,675 bytes / 158 lines; eligible for model selection.

### Skill: sol-init

**F - 39/100** (raw 40); U/R/Q/S/M = 0/3/1/2/2. **Decision: prove-first.**

**Purpose.** Initialize a concise project working agreement for GPT-6 Sol when explicitly requested. Not for routine tasks, other models, automatic prompt optimization, or benchmarking unless requested.

**Actual case (blocked).** The pilot&#x27;s Sol requests failed on provider DNS before inference and produced no initializer profile. Invocation-token bookkeeping is not execution of the skill procedure.

**Limit.** No demonstrated task result is available; source code, installation and tests alone do not lift the F gate.

**Finding.** Provider failure occurred before inference, so no initializer procedure was demonstrated.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| onboarding | none | New-user OmO onboarding is distinct from this extension&#x27;s particular artifact or data source. |
| programming | partial | An explicit model-scoped working agreement is a persistent artifact; programming supplies task-time language mechanics. |
| init-deep | partial | Model-specific working agreements versus hierarchical AGENTS.md documentation; retain the separate identity and write boundaries. |

**Extension neighbors:** opus-init, fable-init, luna-init

**Next improvement.** Keep explicit model identity checks, reduce shared maintenance carefully, and run a corrected budgeted baseline comparison.

**Acceptance case.** A correctly identified model creates the bounded agreement, a mismatched model creates nothing, and a follow-up task is independently checked; setup cost and failed attempts remain in the comparison.

**Evidence:** [.qa/init-abc-20260926/trials/37-sol-cart-quantity-B.json](../.qa/init-abc-20260926/trials/37-sol-cart-quantity-B.json); [.qa/init-abc-20260926/trials/37-sol-cart-quantity-B.score.json](../.qa/init-abc-20260926/trials/37-sol-cart-quantity-B.score.json); [.qa/init-abc-20260926/trials/38-sol-cart-quantity-C.score.json](../.qa/init-abc-20260926/trials/38-sol-cart-quantity-C.score.json); [.qa/init-abc-20260926/analysis.json](../.qa/init-abc-20260926/analysis.json).

**Installed entry:** matches canonical; 4,242 bytes / 81 lines; explicit-only.

### Skill: spotify

**C - 60/100** (raw 60); U/R/Q/S/M = 2/3/2/2/3. **Decision: keep.**

**Purpose.** Reads and controls the Spotify desktop app on macOS, including playback, track position, volume, shuffle, repeat, search, and Spotify URI opening. Use when the user explicitly asks to inspect or control Spotify playback.

**Actual case (historical).** A historical Spotify status call returned player and track-state fields. Playback mutation and search were not demonstrated.

**Limit.** Historical limited scope; no current-version replay or comparative benefit is established.

**Finding.** One historical status read does not establish playback mutation or search reliability.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| browser | none | Use the extension for its named native app/device surface; browser controls browser pages, not arbitrary macOS or iOS windows. |

**Extension neighbors:** apple-tv, macos-settings

**Next improvement.** Capture current status and a no-active-track edge without changing playback.

**Acceptance case.** Player state matches Spotify and missing track data is explicit; Spotify player volume remains distinct from macOS output volume.

**Evidence:** [.qa/ulw-apple-office.60hbXF/spotify-finder-live.txt](../.qa/ulw-apple-office.60hbXF/spotify-finder-live.txt).

**Installed entry:** matches canonical; 1,983 bytes / 48 lines; eligible for model selection.

### Skill: sys-health

**C - 65/100** (raw 65); U/R/Q/S/M = 3/2/3/3/2. **Decision: narrow.**

**Purpose.** Produces a point-in-time machine health report for disk usage, memory pressure, load average, top CPU processes, and zombie processes using native system interfaces. Use before blaming code, before heavy jobs, or as a resource budget gate; it is not a metrics daemon.

**Actual case (live).** A current read-only machine-health report populated resource fields and correctly exited 1 with a six-zombie alert. It did not silently report a healthy state.

**Limit.** Current read-only scope only; other action paths are not covered.

**Finding.** The live alert case worked, but source failures can fall back to success-shaped zero values.

| Native alternative | Overlap | Boundary |
| --- | --- | --- |
| coding-agent-sessions | none | Choose the named data source: this extension&#x27;s app, workspace, vault or metrics versus historical coding-agent transcripts. |

**Extension neighbors:** session-finder

**Next improvement.** Represent unavailable metrics explicitly and test source failure and thresholds.

**Acceptance case.** A populated real report still works; unavailable sources do not appear healthy, and threshold breaches produce a matching nonzero status.

**Evidence:** [.qa/skills-audit-20260927/live-readonly-usage.json](../.qa/skills-audit-20260927/live-readonly-usage.json).

**Installed entry:** matches canonical; 1,002 bytes / 24 lines; eligible for model selection.

## Verification and reproduction

- Revised-package check: `bun .qa/skills-audit-20260927/check.mjs` passed: native loading, metadata, links and complete canonical/installed equality for the two updated packages.
- Packaging checkpoint: 8 manager tests, typecheck and build passed. The initial concurrent missing-package failure resolved without weakening tests.
- Planning outputs and corrections: `.qa/skills-audit-20260927/{software-usage,project-usage,parent-review,update-verification}.md`.
- Audit workflow results and corrections: `.qa/skills-audit-20260927/independent-verification.md` and the knowledge verification record. Raw harvests remain available; the public scorecard is the parent-curated result.
- Render and final-suite receipts are stored under `.qa/skills-audit-20260927/visual/` and `.qa/skills-audit-20260927/final-check.log`. These are local artifacts, not a claim of a cloud CI run.
- Machine-readable assessment: [skills-audit-2026-09-27.json](skills-audit-2026-09-27.json).
- The snapshot includes concurrent, uncommitted additions. This report is not a release or a claim that every source file is in the committed package.

The audit did not independently validate the external research citations, run every action of every skill, benchmark automatic skill selection, or establish cost savings. The HTML and Markdown carry the same scorecard; local receipts preserve the actual checks and their limits.
