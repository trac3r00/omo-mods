# Opening terminal links in Herdr

Ctrl-click (Cmd-click on macOS) uses the **clicked terminal**, not the focused
tab. Check the space's machine in Herdr before clicking. If the pane has
changed terminals, click again in the intended terminal. The Files switch
belongs to the computer displaying the Herdr window.

| Link | Files on | Files off |
| --- | --- | --- |
| Local path | Files panel | Herdr's usual opener; `omo-open:` uses the default application |
| Herdr remote path | Files panel on the original machine | Remote editor or read-only copy |
| Verified OmO SSH runner path | External, since the panel cannot address the second hop | External |
| Ordinary HTTP(S) URL | System browser | System browser |
| Remote HTTP(S) localhost URL | Temporary SSH forward to the system browser | Same |

Older Herdr versions without the switch behave as Files on. No embedded browser
or persistent forwarding service is installed. This handler runs on the viewing
computer. It needs Bun and `hc`; the mod installer supplies the helper files.
File names in OmO's output become `omo-open:` links once `omo-mods herdr link-handler install`
has registered the handler for your user (macOS, Windows, and Linux with `xdg-utils`).

**Remote files.** Only recognized source files such as `.ts`, `.py` and `.go`
are routed explicitly to VS Code. Web links go to the browser even when their
paths end in a source extension. Other application schemes pass through.
Markdown, logs, CSV and plain text use the system text viewer for a safe copy.
A direct POSIX source file opens with `code --remote` when VS Code
and Remote SSH are present and the configured SSH target is supported. Otherwise
the handler opens a private read-only snapshot, not a synchronized editor.
Copy out any changes before the file expires in ten minutes. Position hints
are passed to VS Code, not to the OS viewer. Text copies are limited to 1 MiB;
PNG, JPEG, GIF, BMP, WebP and PDF copies to 5 MiB. Other binary files, UNC
shares and final symlinks aren't copied. Reading uses Python 3 on POSIX or
PowerShell for Windows drive paths. A terminal on a custom non-SSH Herdr
transport can use a copy but cannot automatically forward a port.

**Localhost.** For an explicit remote machine, `localhost`, `127.0.0.1` and
`[::1]` use a fresh IPv4 loopback port on the viewing machine. The path,
query, fragment and HTTP(S) scheme stay intact. SSH must already work without
interaction and the host key must be trusted. The tunnel expires after ten
minutes without traffic. Click again to reconnect. The port changes, so
origin-sensitive apps, absolute redirects, hard-coded WebSocket URLs and
TLS certificates for a different host may need their own configuration.
No certificate check is disabled.

**If a link cannot open.** Reconnect the machine, check the service or file,
and click again. An OmO runner opened by the launcher must match the terminal,
space and recent handoff record on the launching host. A recognized SSH pane
without a matching record is refused. Herdr cannot identify an arbitrary
nested shell that still reports itself as a local shell; use a registered
Herdr machine or OmO runner for those links.

For a transport check, `bun scripts/herdr-link-qa.mjs bob-mini omo-runner-01`
uses two existing trusted SSH destinations. It creates short-lived loopback
servers and files, checks the editor arguments or actual copied bytes and the
forwarded HTTP response, and verifies expiry. It doesn't launch a GUI.
