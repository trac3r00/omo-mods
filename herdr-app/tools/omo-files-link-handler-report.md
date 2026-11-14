# OmO file links

## Handler route

Verified November 2, 2026: the existing applet's sequence returned `ok` for
all three commands against the installed Herdr.app:

1. `herdr-app do layout.select '{"stack":"panel-body","child":"files"}'`
2. `herdr-app do layout.show '{"id":"panel"}'`
3. `herdr-app do 'omo-files.open:/Users/cminseo/Developer/omo-mods/README.md'`

`herdr-app status` reported no errors. The shown-copy requirement is real:
`herdr-app-private/src/mods.rs:625` routes only to shown copies;
`src/window.rs:2555` rejects an unrecognized or unloaded mod command.
There is no CLI shared-state setter in `herdr-app commands`.
`shared.json` is loaded into memory once (`mods.rs:438`), so writing it
externally would not deliver a live request. Do not use that as a fallback.

The existing mod contract stays `omo-files.open:<absolute path[:line[:col]]>`.
Reveal Files first; no change to the parallel worker's shared-state contract
`omo.files.open = {path, machine?, line?, column?, at}` is needed.

## Installation

The source bundle stays at `herdr-app/tools/OmoFileOpen.app`.
`omo-mods herdr link-handler install` copies it to
`~/Applications/OmoFileOpen.app` and runs Launch Services `lsregister -f`.
The identifier is `local.omo-mods.file-open`, scheme `omo-open`.
Status checks the actual selected URL application through NSWorkspace.
Undo with `omo-mods herdr link-handler uninstall`, which unregisters that
exact stable bundle (`lsregister -u`) before removing it.

The CLI implementation is `src/modules/herdr/link-handler.ts`; the dispatch
and help entry are in `bin/omo-mods.ts`. Source checkout invocation:
`bun bin/omo-mods.ts herdr link-handler install|uninstall|status`.
Installation was run through that CLI, not a separate copy/register script.
NSWorkspace selected `/Users/cminseo/Applications/OmoFileOpen.app`.
`open -W 'omo-open:///Users/cminseo/Developer/omo-mods/README.md'` exited 0.
header names README.md and the rendered content starts with omo-mods.

## Rendering seam

- `.host/senpi/dist/core/extensions/types.d.ts:2174` exposes
  `registerMarkdownTransformer`; its context distinguishes user, assistant
  and assistant-thinking (`:1961`). The registered transform is display-only.
- `assistant-message.js:166` passes it to pi-tui Markdown's transform option.
  `MarkdownOptions.transform` is declared in
  `.host/deps/@earendil-works/pi-tui/dist/components/markdown.d.ts:58`.
- Custom-message renderers only handle extension messages; tool
  `renderCall`/`renderResult` belong to individual tool definitions
  (`types.d.ts:1040`). No global tool-output transform is exposed.
  The extension therefore wraps exported `Text.prototype.render` and
  `Markdown.prototype.render` at runtime and restores them at shutdown.
  No installed engine or pi-tui file is changed.
- `loader.js:72` exposes the same pi-tui through extension virtual modules.
  Only `ctx.mode === "tui"` and `inHerdrCore()` enable wrapping; shared RPC
  hosts and non-Herdr terminals remain inactive. Launch Services must select
  the stable bundle. `/dashboard links on|off` persists the toggle (default
  on), and an empty widget captures the public TUI for cache invalidation.
  It is removed at shutdown.
- Existence checks only stat candidates with filename extensions, cache
  hits and misses for 2 seconds, and retain at most 512 paths per cwd.
  Directories and nonexistent files remain plain text.

The real multiline probe found that Markdown consumes the backslash in an
ST terminator in source text and can leak the link into the next line.
The official source transform now uses BEL internally; the render-output
wrapper canonicalizes only our links to the requested `ESC \` terminator.
Regression tests cover multiline absolute/home/relative paths and an
unlinked following sentinel, as well as wrapping, code and SGR boundaries.
Messages containing Markdown brackets are decorated after parsing so OSC's
closing bracket cannot corrupt a link label or destination. Existing local
`file://` and cwd-relative OSC targets are redirected to `omo-open`; web
and remote file targets are preserved.

Width evidence: pi-tui `dist/utils.js:268` strips OSC for `visibleWidth`,
`:479` recognizes BEL and ST terminators, `:558` tracks OSC 8 state, `:753`
closes/reopens links across wrapped lines, and `:158` closes an active
hyperlink before truncation. Focused tests use these real implementations,
not a replacement width function.

## Live verification and cleanup

The requested `hc run --keep --json --cwd ... --label
herdr.space=spomolinktest --label herdr.tab=tbomolinktest -- omo` was started
with `--bg` so it did not block this worker. Only its task-owned terminals
t257 and t258 received input. No existing user's OmO session was typed into
or reloaded.

`hc read --help` has no raw/ANSI option, and `hc read --json` returns plain
screen text. The raw stream was therefore observed with
`hc attach --observe`, captured with `script`, and inspected before cleanup.
The corrected live assistant output contained ST-terminated OSC 8 targets:

```text
omo-open:///Users/cminseo/Developer/omo-mods/README.md
omo-open:///Users/cminseo/Developer/omo-mods/src/index.ts%3A42%3A3
```

The home-relative README display targeted the same absolute README URL.
The next `PROBE FINAL DONE` line had no active link.
`/dashboard links off` was observed; a real read tool ran with links off.
After `/dashboard links on`, a new real read of package.json lines 28-37
emitted OSC 8 around `./src/index.ts`, `./src/herdr-omo-reporter.ts`, and
`./dist/bin/omo-mods.js`. The setting was left on.

The final local gate passed: 40 tests, 0 failures, then `bun run typecheck`
exit 0. It covered `herdr-file-links`, `herdr-link-handler`,
`herdr-app-mods`, `dashboard-footer`, and `ui-dashboard`.
The stable app also passed `codesign --verify --strict`.
No dependency install, installed-engine edit, git commit, push, or cloud CI
was used.

The source change list is:

- `src/modules/herdr/file-links.ts`
- `src/modules/herdr/file-links-runtime.ts`
- `src/modules/herdr/link-handler.ts`
- `src/modules/herdr/app-mods.ts` (retires stale `omo-files/mentions.js`)
- `src/modules/dashboard/config.ts`, `src/modules/dashboard/index.ts`
- `bin/omo-mods.ts` (small command dispatch/help glue)
- `test/herdr-file-links.test.ts`, `test/herdr-link-handler.test.ts`
- `test/herdr-app-mods.test.ts`, `test/ui-dashboard.test.ts`

The applet source and repository bundle did not need changes: their route
worked once Files was revealed. The parallel mod worker's files were not
edited. Both owned terminals were killed and removed. Their now-empty
space disappeared automatically; an explicit close then returned
`no space "spomolinktest"`. Raw captures and the unrelated live-window
screenshot are disposable and are removed, along with the two throwaway
sessions' state. The stable app, source bundle, report, and README preview
screenshot are retained deliverables.
