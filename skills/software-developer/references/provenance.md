# Provenance and source notes

Read this before quoting a figure, threshold, or study from this skill, or when
someone asks where a recommendation came from.

## Where this package comes from

- **Version 1.1.0 (2026-09-27):** revised from a user-supplied structured
  narrative review, "How FAANG Builds Software" (research date 27 September
  2026). The review's inline citation markers were chat-tool indices with no
  resolvable URLs. They weren't carried over, and no replacement citations were
  invented.
- **No external source was rechecked** during this revision. Every figure below
  is "as reported in the supplied review", not independently verified.
- **Version 1.0.0** named these starting sources without specific citations:
  Google SRE material, Google Cloud microservices and architecture guidance,
  IBM DevOps and UX guidance, Netflix engineering posts, the Scrum Guide, and
  the U.S. Bureau of Labor Statistics. They remain leads, not checked citations.

## Evidence classes in the review

The review mixes three kinds of source, and they carry different weight:

1. **Research:** peer-reviewed or controlled studies. They hold under their
   reported conditions only.
2. **First-party company accounts:** engineering blogs, books, and talks. They
   describe one company at one time, not current or universal practice.
3. **Standards and platform documentation:** NIST, W3C, web.dev, OS vendors.
   They're authoritative for their scope but versioned and dated.

The review's small-company recommendations and its 90-day plan are synthesis.
They aren't causal evidence that the plan improves outcomes.

## Dated values to recheck before relying on them

| Value | As reported | Recheck at |
| --- | --- | --- |
| Core Web Vitals thresholds | LCP <= 2.5 s, INP <= 200 ms, CLS <= 0.1, at p75, mobile and desktop separately | Current web.dev / Chrome guidance |
| Accessibility baseline | WCAG 2.2 | Current W3C recommendation |
| Apple phased release | Automatic updates spread over seven days; manual updates stay available; pausing doesn't undo installs | Current App Store Connect documentation |
| DORA metrics | Five: change lead time, deployment frequency, failed deployment recovery time, change fail rate, deployment rework rate | Current DORA report |
| Secure development | NIST SSDF groups: prepare, protect, produce, respond | Current NIST SP 800-218 revision |

## AI-assisted development studies

Figures as the review describes them, each with the limit that matters. Prefer
naming the limitation over repeating the number.

| Study as described | Reported figure | Limitation |
| --- | --- | --- |
| Google code-review case | About 9 million changes, 12 interviews, 44 survey responses | Historical, one company |
| Google web server (GWS) account | A before/after comparison | Not causal evidence |
| Cui 2025 | Pooled 26.08% more completed tasks (SE 10.3%), 4,867 developers | Completed tasks aren't equivalent to time saved or staffing reduced |
| METR, early 2025 | Developers took about 19% longer with AI tools (16 developers, 246 tasks) | Small sample, narrow setting, early-2025 tools |
| METR 2026 follow-up | Updated results | The review notes selection and measurement limitations |

Use these to argue for measuring locally (see
[measurement-and-ai.md](measurement-and-ai.md)), not to predict a team's result.

## Maintenance triggers

Recheck this package when a dated value above changes, when a major DORA or
WCAG revision ships, when the operating-model summaries are challenged by a
newer first-party account, or when someone verifies a cited source and finds a
discrepancy. Record the date and what was checked.
