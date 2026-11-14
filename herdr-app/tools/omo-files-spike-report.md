# Files references and OSC 8 spike

Verified on November 2, 2026.

## Implemented

- `mods/omo-files/main.js` consumes `omo-files.open:<path>` through
  `nextCommand()`. CLI commands refer to this machine. It reveals `panel`,
  selects `files` in `panel-body`, expands the file's parent folders, and
  previews the file. Files outside the current root get their own parent
  folder as the tree root until terminal context changes.
- Shared state `omo.files.open = {path, machine?, at}` uses the same opening
  path. Omitted machine follows the terminal; null explicitly means local.
  Change `at` to reopen the same path. Mentioned rows carry their machine.
- `mods/omo-files/mentions.js` extracts absolute, home-relative, cwd-relative,
  and quoted paths with extensions. It removes surrounding punctuation,
  preserves `:line:column`, resolves and checks candidates in one shell
  invocation on the target machine, deduplicates resolved files, and keeps
  the newest 30 existing files.
- The top-of-panel Mentioned list previews files in place. Scanning starts
  on focus changes and checks the latest 300 terminal-history lines every
  three seconds while Files is visible. Herdr exposes no terminal output
  revision: one bounded screen read detects updates; unchanged snapshots
  skip extraction and filesystem checks. There are no hidden-panel reads.
- Line hints are displayed. This Herdr editor exposes only `value`,
  `set_value`, event listeners, and `release`, not cursor or scroll APIs;
  jumping to a source line is unavailable.

## Herdr delivery limitation

`/Users/cminseo/Developer/herdr-app-private/src/mods.rs:625` dispatches
commands only to shown mod copies. A hidden Files panel therefore cannot
receive a bare `omo-files.open` command. Reveal it first:

```sh
herdr-app do layout.select '{"stack":"panel-body","child":"files"}'
herdr-app do layout.show '{"id":"panel"}'
herdr-app do 'omo-files.open:/absolute/file.ts:42:3'
```

The applet does that sequence. A previously initialized hidden Files copy
can consume shared requests through its timer; a never-shown copy does not
exist yet, so other mods should reveal Files before publishing a request.

## OSC 8 evidence

The owned terminal `t24j`, in throwaway space `omo-files-spike-20261102`,
printed both the requested file URL and an `omo-open` URL. 
Binary strings contain `osc_hyperlink`, `start_hyperlink`, and Ghostty
hyperlink storage symbols. Symbols include `TerminalView::link_at`,
`Vt::link_at`, `links::resolve`, and `links::open`. Disassembly of the
installed `links::open` shows `std::process::Command::new`, `.arg`, and
`.spawn`.

The matching local source establishes the rest:

- `terminal.rs:559`: OSC 8 targets bypass text detection and pass through
  `links::resolve`.
- `terminal.rs:658`: macOS link activation requires Command without
  Control, Option, or Shift.
- `terminal.rs:1227`: modified left mouse-down opens an external target;
  ordinary clicking follows terminal selection or program mouse handling.
- `links.rs:77`: any syntactically valid scheme resolves to a URL.
- `links.rs:115`: macOS opens targets with `open`, as a single argument.

Shipped mod JavaScript contained no terminal link interception; the custom
Files mod's Markdown links use `cx.open_url` for web links only. Parser
support alone was not used as proof of activation. No mouse click was
performed, so end-to-end Cmd-click activation remains untested.

## Unregistered handler candidate

`omo-open.applescript` and the ad-hoc-signed `OmoFileOpen.app` are retained
here as a spike, not enabled integration. The bundle identifier is
`local.omo-mods.file-open`; CFBundleURLTypes declares `omo-open`, and
LSUIElement keeps it out of the Dock. It accepts local absolute paths,
decodes percent escapes using NSURLComponents, rejects hosts/query/
fragments, and quotes the whole CLI argument rather than interpolating
path text into shell code.

Both source and compiled script were exercised with `osascript`, including
an encoded `package%2Ejson` URL and opening from a hidden panel. Compilation,
plist lint, and strict signature verification passed.

No `open` invocation or Launch Services registration was performed for this
applet. The whole-package installer also mirrors these tools under
`~/.config/herdr-app/tools`. Those copies reappeared after cleanup from a
concurrent install; they are retained deliverables, not enabled integration.
If later registered, unregister the exact bundle that was registered with:

```sh
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister \
  -u "$PWD/herdr-app/tools/OmoFileOpen.app"
```

## Recommended OmO integration

Use Mentioned and the command/shared-state entry points now. To add native
terminal Cmd-click opening later, register and manually verify the candidate,
then emit OSC 8 around displayed paths, with the local absolute path
percent-encoded segment by segment:

```js
const url = "omo-open://" + absolutePath.split("/").map(encodeURIComponent).join("/");
const link = "\x1b]8;;" + url + "\x1b\\" + displayedPath + "\x1b]8;;\x1b\\";
```

For `/Users/me/file.ts` the URL is `omo-open:///Users/me/file.ts`.
Do not use a `file://` target when sidebar opening is desired: that opens
the system file application. Remote-machine URLs need an explicit machine
contract before extending the local-only applet.

## Validation and cleanup

`herdr-app check ~/.config/herdr-app/mods/omo-files` passed; the final
`herdr-app status` had `errors: []`. Real-shell assertions covered
existence filtering, relative/home resolution, ordering, deduplication,
punctuation, line hints, and a 30-result cap using 40 distinct real files.
State probes exercised the production opening methods with native UI
boundaries substituted, checking parent expansion and shared-event
deduplication. The real native preview was separately inspected.

No full project test suite/typecheck or live remote-machine preview was
run. The existing untyped main.js style also produces strict editor
TypeScript diagnostics; native validation is not a clean TypeScript check.

The throwaway terminal was killed and removed. No `/tmp` fixture file was
created; the requested OSC file URL was printed literally. The rejected
capture was removed. Retained source deliverables are this report,
`omo-files-mentioned.png`, `omo-files-spike.zsh`, `omo-open.applescript`,
and `OmoFileOpen.app`; the installer-mirrored tools are described above.

The requested whole-package installer also picked up concurrent workers'
changes in `omo-plugins/main.js`, `omo-session/main.js`, `omo-bots/bots.js`,
and `omo-agent-view/mod.json`. Those source files were not edited here.
