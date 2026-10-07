# The Pro engine (ChatGPT Pro)

This is the default engine: it reaches the **web-only ChatGPT Pro tier** that has
no API, using a pinned browser transport under our own guard and report
contract. It is the only engine that can honestly claim a Pro review.

## Pieces

| piece | role |
| --- | --- |
| `scripts/pro-engine.mjs` | builds (`plan`) or runs (`run`) one guarded invocation for a brief and a report path |
| `scripts/transport-guard.mjs` | refuses unsafe authentication sources, validates the pinned transport and keeps the saved composer choice (`current`) |
| `scripts/transport-shim.mjs` | adapts the pinned turn DOM, checks GPT-6 Pro before submission and supports recording Pro evidence |
| pinned transport | `@steipete/oracle@0.21.1`, resolved from `PRO_REVIEW_TRANSPORT_CLI` (deprecated alias: `PRO_REVIEW_ORACLE_CLI`), then the npx cache, then the global npm root; the skill never installs it |

Install it once with `npx -y @steipete/oracle@0.21.1 --version` (that populates the
npx cache), or point `PRO_REVIEW_TRANSPORT_CLI` at an absolute
`.../@steipete/oracle/dist/bin/oracle-cli.js` (the Pro transport is the third-party
`@steipete/oracle` package, so its package name, bin path, `ORACLE_*` variables and
home keep that name). Node.js 24 or newer is required.

The transport is pinned and version-checked: if the installed package is not
`0.21.1` at the expected path, the guard refuses before anything runs. Our own
code owns scope selection, the brief, the report contract, verification, and the
cookie/credential boundary - the package only drives the browser.

## What the guard refuses (exit 2, nothing sent)

- Cookie payloads or export files from the environment (`ORACLE_BROWSER_COOKIES_JSON`,
  `..._FILE`, including empty values), from `.env`, from a config file, or passed
  as CLI options.
- Automatic cookie exports found in the effective transport home.
- A transport home or browser profile that differs from the pinned paths.
- Cookie synchronisation, copied profiles, attached or remote browsers.
- Saved-session recovery whose metadata does not prove manual login with cookie
  sync disabled, or whose saved request carries cookie configuration.
- Any option outside the documented allowlist (including `restart` and follow-ups).

- A project `.env` that sets runtime or browser controls (`NODE_OPTIONS`,
  `LD_*`/`DYLD_*`, `PATH`, `CHROME_PATH`, `ORACLE_CLIENT_FACTORY`, remote-debug
  ports, and similar). Other project dotenv keys outside the transport's `ORACLE_`
  namespace are dropped, never promoted into the transport environment.

Refusal is a setup blocker: do not bypass the guard, delete cookies, or edit the
user authentication configuration to get past it.

## Upload integrity

`plan` records a SHA-256 for every scoped file. Before sending, `run` re-checks
each manifest entry (plain repository-relative path, canonical containment, the
shared path policy, regular file, unchanged hash). Small scopes (up to 16 KiB
including the brief) use the verified bytes inline; larger scopes upload a
private snapshot as one text bundle (`===== FILE: <path> =====` per file, so
no repository filename reaches the transport's glob-expanding file interface),
removed after the run (also on a failed snapshot). The transport writes the reply
to a private file; `run` then publishes it to the report path with exclusive
create, so a pre-existing entry or link there is refused, never followed.
Project dotenv promotes only a short allowlist of `ORACLE_` tuning settings, and
prompt-mutating config (`promptSuffix`, `promptPrefix`, `systemPrompt`) is refused.
Every submission is pinned to a new chat (`--chatgpt-url https://chatgpt.com/`); a
configured `chatgptUrl`/`url` destination is refused, and the transport file-size
limit is set from the real bundle size. The
brief is bound the same way: it must be the regular file beside the manifest with
the hash the plan recorded, and `plan` output shows only its length and hash. A
file or brief that changed or became a link since planning is refused: re-plan
to approve the new content.

Transport discovery runs npm from your home directory and ignores candidates
inside the working project, so a reviewed repository's `.npmrc` cannot choose
the executable transport.

## Pinned selection

Every run is pinned to `--engine browser --model gpt-6-pro
--browser-model-strategy current --browser-hide-window`, with manual login, no
cookie sync and archiving off. Verified small scopes travel inline; larger
scopes use a bundled text attachment. The guard builds
those flags itself, so a caller cannot weaken them.

- `current`, not `select`: ChatGPT's picker menus changed after the transport
  was pinned, so the run keeps the profile's saved composer choice (set it once,
  by hand, to GPT-6 Latest with Pro effort). The adapter waits for the composer
  and reads the current model row from its menu. It requires exact `6Pro` /
  `6 Pro` evidence; a generic Pro chip cannot prove the generation. It never
  selects another model. Publication requires the same session's recorded
  `chatgpt-model-picker` evidence, not an optional verbose log line.
- `--browser-hide-window` (dropped only with `--keep-browser` for sign-in):
  Chrome runs off-screen, so a stray click or keystroke cannot land in it and an
  occluded window cannot swallow the trusted send click. Chrome may still be the
  frontmost application for ~10 s at launch; do not type during that window.
- `scripts/transport-shim.mjs` widens the model-button selector and adapts the
  new `div[data-turn-key]` wrappers to the pinned turn readers. It checks
  exact source anchors and refuses on drift, in both the guard process and
  detached worker. The adapter does not modify third-party package files.

## Compatibility status

The adapter covers the observed September 2026 turn and model-button changes.
If ChatGPT changes again, it fails closed; diagnose or request a human action
instead of switching engines. A real guarded submission and verified report
are required to claim current compatibility.

A run that fails with "Unable to locate the ChatGPT model selector button" has
one of two causes: the profile is signed out (the transport's login check
passes on a stale cookie and the anonymous page has no composer), or ChatGPT's
composer changed and the pinned transport's selector no longer matches it (the
shim covers the 2026-09 rename; check this section's status first). Never open `~/.pro-review/browser-profile` with a plain
Chrome launch: the transport runs Chrome with `--use-mock-keychain`, so a
normal launch cannot decrypt the profile's cookies and Chrome discards them
(that logs the profile out).

## First login

The dedicated profile is `~/.pro-review/browser-profile` (the guard points the transport's home there). An older `~/.oracle` home moves there by itself at the next `run`, `recover` or `status` while no Chrome holds its profile, leaving a symlink at `~/.oracle`; until then it keeps being used. Add `--keep-browser`
(the engine flag; the guard forwards it as `--browser-keep-browser`) on the first live run so the window stays open for sign-in, then drop the flag.
A `needs_login` failure happens before submission, so retrying after sign-in is
correct; a failure after possible submission means recovering the saved session,
not resubmitting.

A run without `--keep-browser` hides its window off-screen, so on a signed-out
profile it waits for a login nobody can see and fails with "Manual login mode
timed out" (nothing submitted). When the sign-in state is unknown, or after any
login failure, run with `--keep-browser` and tell the person a ChatGPT window
will appear for them. The sign-in then persists in the profile; later runs need
no login.

A Chrome holding the profile (`~/.pro-review/browser-profile`, or `~/.oracle/...` before the move) may be a person mid sign-in.
Never kill or close it, even after "DevTools client disconnected": ask the
person to finish and quit it themselves. `run` refuses to start while a live
Chrome holds the profile's `SingletonLock` on this host (exit 2, nothing sent),
which also covers a window kept open by an earlier `--keep-browser` run.

Why Chrome and not the default browser: ChatGPT Pro has no API, the pinned
transport drives Chrome through the DevTools protocol, and the guard refuses
attaching to a running everyday browser or copying its cookies. The dedicated
profile keeps the automation away from the person's normal sessions.

## Commands

```sh
# Build the exact invocation from a handoff manifest (no browser, no prompt):
node "$PRO_REVIEW_DIR"/scripts/pro-engine.mjs plan \
  --manifest "<manifest dir>/manifest.json" [--pass 1]

# Send it to ChatGPT Pro and save the reply as the report:
node "$PRO_REVIEW_DIR"/scripts/pro-engine.mjs run \
  --manifest "<manifest dir>/manifest.json" [--pass 1] [--keep-browser]

# The CLI died (Esc in the pane, closed terminal, killed monitor) while the
# transport's detached worker kept going: reattach and publish, never resubmit.
# Exit 4 = no answer yet (run it again later); exit 3 = no Pro evidence.
node "$PRO_REVIEW_DIR"/scripts/pro-engine.mjs recover \
  --session "<id from the 'Reattach via:' line>" \
  --manifest "<manifest dir>/manifest.json" [--pass N] [--harvest]

# Recent sessions, through the same guard (transportCli is the path `plan` prints;
# the older --oracle-cli/--oracle-home flags and scripts/oracle-guard.mjs still work):
node "$PRO_REVIEW_DIR"/scripts/transport-guard.mjs \
  --transport-cli "<transportCli from plan>" \
  --transport-home "$HOME/.pro-review" --profile-dir "$HOME/.pro-review/browser-profile" \
  status --hours 72
```

The manifest supplies the brief, the report path, and every scoped file, which the
engine uploads as an attachment. A brief-only invocation is refused unless
`--prompt-only` says the review genuinely needs no files, and a manifest whose
engine mode is not `pro` is refused too. `--keep-browser` is forwarded for
first-time sign-in.

Run `run` through the background command monitor with a deadline that covers the
20-minute response allowance, and wait for the report file rather than for
console text. A Pro answer usually takes 10-15 minutes.

## Evidence

On 2026-09-26, session `omo-pro-review-pass-1-17` submitted the pilot protocol
with recorded `6Pro` selection. The completed Pro answer was recovered from
that same conversation after adapting colon-delimited content units and the
response Copy control; its nonce-bound report passed handoff verification.
The verdict was REQUEST_CHANGES, not approval; both protocol definitions were
clarified before inference. No alternative reviewer was used. Missing original
fingerprint recovery requires the full saved prompt to match the visible latest
user turn, with its following assistant answer; it never sends another prompt.

Verified on the author's machine (the suites are not shipped with the skill):

- Guard boundary suite: 28/28, including a clean preview that reaches the real
  pinned transport and preserves the Pro selection.
- Engine wiring suite: 5/5.
- The last live Pro review run (session `pro-review-lease-race-closure`) returned
  an APPROVE verdict on the runtime repair under review at the time.

## Limits

Selection evidence (the picker showed `Latest` + `Pro`) is not independent proof
of the backend that served an answer. The transport is a third-party package: an
upgrade can break it, which is why the version is pinned and checked.
