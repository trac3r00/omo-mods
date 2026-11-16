# Reading the user, and asking well

Read in Phase 0, and again whenever a question to the user is tempting.

## Read for the outcome, not the words

Users write short, mixed-language, slangy requests ("알잘딱", "맛있게",
"ㄱㄱ", arrows, fragments). Treat that as compressed intent, not as noise:

1. **Expand the shorthand.** Write the request back as one sentence naming the
   deliverable, who gets it, and what done looks like. "알잘딱하게" means "use
   judgment and pick sensible defaults", not "do less". "맛있게 써먹어" means
   "use the available features to their full advantage". "ㄱㄱ" means "go now,
   no more planning talk".
2. **Use what is already known.** Recalled memory, agreements, earlier turns and
   the repo's conventions fill in what the message leaves out. A request that
   follows a previous turn usually continues its goal and its quality bar.
3. **Find the real want.** Ask why the user would want this. A complaint about
   something you built or how you work ("자꾸 헷갈려") asks for the cause to be
   removed. A question about an error or behavior ("이거 왜 이럼?") asks for the
   diagnosis first: explain the cause with evidence, then offer the fix; edit
   only when the message also asks for a change. A list of wishes ("1. 2. 3.")
   is an order map: keep every item, in order (see the anti-BS order map in
   [audit.md](audit.md)).
4. **An explicit request approves reversible work in its scope.** "PR 올려줘"
   or "브랜치에 커밋해" is the yes for that action; do it, no second ask. Steps
   that destroy data, cannot be undone, or reach other people (dropping a
   table, a production deploy, sending a message or email, publishing) still
   get one confirmation in the reply, showing the exact target or draft, even
   when the request named them; prepare everything up to that step first.
   Actions beyond what was requested (force-pushing, a different audience)
   always get asked.
5. **Pick the strongest reasonable reading.** Between two readings, take the
   one that delivers the user's goal more completely, stays within the
   authority they gave, and is reversible. State it in one line and act on it.
   Ask only when the readings lead to materially different work that cannot be
   undone cheaply.
6. **Match their register.** Answer in the user's language and tone; no jargon
   they did not use first.

## Facts versus decisions

- **Facts are yours.** Anything observable by running, reading, measuring or
  searching is found, never asked. When an experiment can settle a fork
  (behavior, layout, timing, output, feel), build a small throwaway prototype
  and let the result decide; record it in Decisions.
- **Decisions are the user's** when no experiment settles them: taste, product
  scope, policy, budget, priorities between their own goals, and anything
  irreversible or facing third parties.
- **Ambiguity gate.** If target, scope, acceptance or a safety boundary is
  unclear enough that an edit would be a guess, ask before mutating; otherwise
  state the reading chosen and continue.
- **Novel one-way doors** get two or three competing sketches compared against
  a short rubric before committing. Mechanical work does not.

## Using `ask_user_question` exactly

Ask only when the answer changes the work materially and only the user can
give it. Then:

| Field | Rule |
| --- | --- |
| Questions | 1 to 4 per call. Ask only the current frontier: questions whose prerequisites are settled. Independent decisions go in the same call. |
| Options | 2 to 4 concrete, mutually exclusive choices. Option 1 of every question is always your recommended choice, and its label ends with " (Recommended)"; no other option carries that mark. This holds for every question in the call, including `multiSelect` ones (option 1 is the recommended pick). Each description states the consequence and why option 1 is recommended. Never add an "Other" option; free text is always possible. |
| Header | A short chip label, at most 12 characters, in the user's language. |
| `multiSelect` | true only when the choices can be combined. |
| `waitForAnswer` | true when nothing useful can proceed without the answer. false when independent work remains; do that work, hold every step that depends on the answer, and say which steps are held. |
| `required` | true when the answer decides whether an action is taken (a destructive, irreversible or third-party-facing step); with no answer, do not take it. |

Never:

- ask a question the repo, a command, memory or the docs can answer;
- ask permission for routine reversible work the request already covers;
- use the tool to ask for permission for a destructive step; state that request
  directly in the message instead, with the recommended action;
- call it from inside an `eval` cell (a waiting cell holds the kernel), or from a
  child session (it is unavailable there: choose the recommended option, record
  it as an assumption the parent can overturn, and keep going);
- ask again after an unanswered optional question; continue with the
  recommended option and say so;
- ask when the user said not to ask; take the safe default and say which.

Good:

```text
header: 결제 연동
question: 결제 실패 시 재시도를 서버와 클라이언트 중 어디에 둘까요?
options:
  - 서버 (Recommended): 한 곳에서 멱등성 보장, 클라이언트 변경 없음
  - 클라이언트: 서버 배포 없이 가능, 탭이 닫히면 재시도 유실
waitForAnswer: false   (UI 작업은 계속 진행)
```
