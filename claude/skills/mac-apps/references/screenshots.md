# Screenshots (appshot.py)

`scripts/appshot.py` captures the screen or one window and lists windows. Below is macOS
(built-in `screencapture`, no dependencies); Windows and Linux differences follow.

```bash
python3 scripts/appshot.py --list [--json]                  # apps with capturable windows
python3 scripts/appshot.py --screen --out /tmp/<task>/screen.png
python3 scripts/appshot.py --app "Google Chrome" --out /tmp/<task>/chrome.png
python3 scripts/appshot.py --region --out /tmp/<task>/region.png   # user drags a region
python3 scripts/appshot.py --screen --out -                 # base64 PNG on stdout
```

1. Run `--list` first when the target window is unknown. Apps whose windows
   cannot be counted appear under `skipped` (JSON) or as stderr warnings (text);
   they are not hidden. `--list` exits `1` when no window is capturable.
2. Capture only the surface the user asked for; screens can show private data.
   `--app` brings that app to the front through System Events, which may need
   Accessibility/Automation permission.
3. Done when the helper exits `0` and prints `captured: PATH (N bytes)` (or
   `{"captured", "bytes"}` with `--json`). Open the image and look at it before describing it.
4. Write captures to a task-owned scratch directory and delete them when the
   task ends, unless the user wants them kept.

## Windows and Linux

`--list`, `--screen`, `--app NAME` and `--region X,Y,WIDTH,HEIGHT` (physical pixels, no
dragging; write `--region=-1920,0,800,600` for a negative origin) work. `--app` matches
the process name (`notepad`, a window class on Linux), else the exact window title,
and does not bring the window forward. Output is PNG.

- Windows (run with `python`): built-in Windows PowerShell, .NET and user32; `--screen`
  is the primary display. Needs a signed-in desktop session; minimized windows are not listed.
- Linux screen: `grim` (wlroots Wayland), `gnome-screenshot` (GNOME), or `scrot` /
  ImageMagick `import` (X11).
- Linux region: `grim` on wlroots Wayland, ImageMagick `import` on X11.
- Linux windows: X11 needs `wmctrl` and `import`; sway needs `swaymsg` and `grim`. Other
  Wayland compositors do not expose windows. On X11 an overlapped window may include
  what covers it.
- A missing tool exits `2` and names what to install; ask before installing it.

Exit codes: `0` captured, `1` nothing captured (no window, activation or capture
failure), `2` usage error or an unsupported or missing capture tool. For clicks, typing, or window control
this helper does not cover, use the `opencua` skill (OpenCUA, formerly apple-cua; CLI `opencua`). Never
write an ad-hoc input script or use a built-in computer-use tool.
