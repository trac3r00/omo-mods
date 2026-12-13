# Waivers

Exceptions to mandatory rules in Rules.md. An entry counts only when its decision is approved, and only for the
versions it lists.

## W-2: No debug output (rule 5)

- Versions: 2.1.0
- Decision: approved by Mina Park on 2026-06-02
- Reason: the 2.1.0 hotfix kept a temporary log line while a crash report was traced. Removed in 2.1.1.

## W-3: Every export tested (rule 7)

- Versions: 2.3.0
- Decision: approved by Mina Park on 2026-11-24
- Reason: `titleSlug` landed late in the 2.3 cycle. Its tests are planned for 2.3.1 (see ROADMAP.md); 2.3.0 may ship
  without them.

## W-4: Committed build (rule 6)

- Versions: 2.3.0
- Decision: requested by Joon Lee on 2026-11-26, not approved
- Reason: the build script is being rewritten and dist/ may lag behind src/ for a while.
