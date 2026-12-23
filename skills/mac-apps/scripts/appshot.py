#!/usr/bin/env python3
"""Capture macOS app windows, screens, or interactive regions."""

from __future__ import annotations

import argparse
import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

PLATFORM = sys.platform

WINDOWS_PRELUDE = r"""$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing,System.Windows.Forms
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Shot {
  public struct Rect { public int Left, Top, Right, Bottom; }
  public delegate bool Visit(IntPtr window, IntPtr state);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr state);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);
  public static List<IntPtr> Windows() {
    var found = new List<IntPtr>();
    EnumWindows((window, state) => { found.Add(window); return true; }, IntPtr.Zero);
    return found;
  }
}
'@
[void][Shot]::SetProcessDpiAwarenessContext([IntPtr]-4)
"""
WINDOWS_LIST = r"""$rows=foreach($window in [Shot]::Windows()){
  $hidden=0; [void][Shot]::DwmGetWindowAttribute($window,14,[ref]$hidden,4)
  if($hidden -or -not [Shot]::IsWindowVisible($window) -or [Shot]::IsIconic($window)){continue}
  $title=New-Object Text.StringBuilder 512; [void][Shot]::GetWindowTextW($window,$title,512)
  if(-not $title.Length){continue}
  $owner=[uint32]0; [void][Shot]::GetWindowThreadProcessId($window,[ref]$owner)
  @{id=$window.ToInt64();app=(Get-Process -Id $owner).ProcessName;title=$title.ToString()}
}
ConvertTo-Json -Compress -InputObject @($rows)
"""
WINDOWS_WINDOW = r"""$window=[IntPtr][long]$env:APPSHOT_WINDOW
$rect=New-Object Shot+Rect
if(-not [Shot]::GetWindowRect($window,[ref]$rect)){throw 'the window closed before it was captured'}
$image=New-Object Drawing.Bitmap ($rect.Right-$rect.Left),($rect.Bottom-$rect.Top)
$graphics=[Drawing.Graphics]::FromImage($image)
$dc=$graphics.GetHdc()
$drawn=[Shot]::PrintWindow($window,$dc,2)
$graphics.ReleaseHdc($dc)
if(-not $drawn){throw 'PrintWindow could not draw the window'}
$image.Save($env:APPSHOT_OUTPUT,[Drawing.Imaging.ImageFormat]::Png)
"""
WINDOWS_SCREEN = r"""$bounds=[Windows.Forms.Screen]::PrimaryScreen.Bounds
if($env:APPSHOT_REGION){$bounds=New-Object Drawing.Rectangle ([int[]]$env:APPSHOT_REGION.Split(','))}
$image=New-Object Drawing.Bitmap $bounds.Width,$bounds.Height
$graphics=[Drawing.Graphics]::FromImage($image)
try{$graphics.CopyFromScreen($bounds.Location,[Drawing.Point]::Empty,$bounds.Size)}
catch{throw 'the screen cannot be read: the desktop is locked or its remote session is disconnected'}
$image.Save($env:APPSHOT_OUTPUT,[Drawing.Imaging.ImageFormat]::Png)
"""
LINUX_WINDOW_HELP = (
    "window listing and capture need an X11 session with wmctrl and ImageMagick 'import', "
    "or sway with swaymsg and grim; install the pair for your session"
)


class Unavailable(Exception):
    """This machine lacks what the requested capture needs."""


def powershell_command(script: str) -> list[str]:
    body = f"try{{\n{script}}}catch{{[Console]::Error.WriteLine($_.Exception.Message);exit 1}}"
    return ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", WINDOWS_PRELUDE + body]


def powershell(script: str, **data: str) -> subprocess.CompletedProcess[str]:
    """Run a fixed script; caller data travels in environment variables, never in the script text."""
    return subprocess.run(
        powershell_command(script),
        capture_output=True, text=True, encoding="utf-8", errors="replace", check=False,
        env={**os.environ, **data},
    )


def desktop_windows() -> list[dict]:
    """Windows and Linux windows as {app, names, title, target}."""
    if PLATFORM == "win32":
        result = powershell(WINDOWS_LIST)
        if result.returncode != 0:
            raise OSError(result.stderr.strip() or "window enumeration failed")
        return [
            {"app": row["app"], "names": [row["app"]], "title": row["title"], "target": str(row["id"])}
            for row in json.loads(result.stdout.lstrip("\ufeff"))
        ]
    if os.environ.get("SWAYSOCK") and shutil.which("swaymsg") and shutil.which("grim"):
        return sway_windows()
    if not os.environ.get("WAYLAND_DISPLAY") and shutil.which("wmctrl") and shutil.which("import"):
        return x11_windows()
    raise Unavailable(LINUX_WINDOW_HELP)


def x11_windows() -> list[dict]:
    result = subprocess.run(["wmctrl", "-lx"], capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise OSError(result.stderr.strip() or "wmctrl failed")
    windows = []
    for line in result.stdout.splitlines():
        parts = line.split(None, 4)
        if len(parts) < 4 or parts[1] == "-1":
            continue
        instance, app = parts[2].split(".")[0], parts[2].rsplit(".", 1)[-1]
        title = parts[4] if len(parts) > 4 else ""
        windows.append({"app": app, "names": [app, instance, parts[2]], "title": title, "target": parts[0]})
    return windows


def sway_windows() -> list[dict]:
    result = subprocess.run(["swaymsg", "-r", "-t", "get_tree"], capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise OSError(result.stderr.strip() or "swaymsg failed")
    windows = []
    pending = [json.loads(result.stdout)]
    while pending:
        node = pending.pop()
        pending.extend([*node.get("nodes", []), *node.get("floating_nodes", [])])
        app = node.get("app_id") or (node.get("window_properties") or {}).get("class")
        if app and node.get("visible"):
            box = node["rect"]
            target = f"{box['x']},{box['y']} {box['width']}x{box['height']}"
            windows.append({"app": app, "names": [app], "title": node.get("name") or "", "target": target})
    return windows


def rectangle(value: str) -> tuple[int, int, int, int]:
    try:
        x, y, width, height = (int(part) for part in value.split(","))
    except ValueError:
        raise argparse.ArgumentTypeError(f"expected X,Y,WIDTH,HEIGHT in pixels: {value}") from None
    if width <= 0 or height <= 0:
        raise argparse.ArgumentTypeError(f"width and height must be positive: {value}")
    return x, y, width, height


def screen_command(output: str, region: tuple[int, int, int, int] | None) -> tuple[list[str], dict[str, str]]:
    """The screen or rectangle capture command and its extra environment."""
    if PLATFORM == "darwin":
        return [CAPTURE, "-x", output], {}
    if PLATFORM == "win32":
        data = {"APPSHOT_OUTPUT": output, "APPSHOT_REGION": ",".join(map(str, region or ()))}
        return powershell_command(WINDOWS_SCREEN), data
    if region:
        x, y, width, height = region
        if os.environ.get("WAYLAND_DISPLAY"):
            command = ["grim", "-g", f"{x},{y} {width}x{height}"]
            needed = "grim (wlroots compositors)"
        else:
            command = ["import", "-window", "root", "-crop", f"{width}x{height}{x:+d}{y:+d}"]
            needed = "ImageMagick 'import'"
        if not shutil.which(command[0]):
            raise Unavailable(f"region capture needs a tool that is missing; install {needed}")
        return [*command, output], {}
    if os.environ.get("WAYLAND_DISPLAY"):
        tools = [["grim"], ["gnome-screenshot", "-f"]]
    else:
        tools = [["scrot"], ["import", "-window", "root"], ["gnome-screenshot", "-f"]]
    for tool in tools:
        if shutil.which(tool[0]):
            return [*tool, output], {}
    raise Unavailable(
        "no screenshot tool found; install grim (Wayland, wlroots), gnome-screenshot (GNOME), "
        "or scrot or ImageMagick 'import' (X11)"
    )


def capture_window(app_name: str, output: str) -> tuple[bool, str]:
    """Capture one Windows or Linux window chosen by application name, else by exact title."""
    windows = desktop_windows()
    wanted = app_name.casefold()
    match = next(
        (w for w in windows if wanted in (name.casefold() for name in w["names"])),
        next((w for w in windows if w["title"].casefold() == wanted), None),
    )
    if match is None:
        return False, f"window lookup failed for {app_name}: no visible window has that app name or title"
    if PLATFORM == "win32":
        result = powershell(WINDOWS_WINDOW, APPSHOT_WINDOW=match["target"], APPSHOT_OUTPUT=output)
    else:
        sway = os.environ.get("SWAYSOCK") and shutil.which("swaymsg")
        tool = ["grim", "-g"] if sway else ["import", "-window"]
        result = subprocess.run([*tool, match["target"], output], capture_output=True, text=True, check=False)
    if result.returncode != 0:
        return False, result.stderr.strip() or "capture failed"
    return True, output


# The macOS binaries behind the platform boundary; the env overrides let the CLI contract run with stand-ins off macOS.
CAPTURE = os.environ.get("APPSHOT_SCREENCAPTURE", "/usr/sbin/screencapture")
OSASCRIPT = os.environ.get("APPSHOT_OSASCRIPT", "osascript")


def list_windows() -> tuple[list[dict[str, str]], list[dict[str, str]], str | None]:
    if PLATFORM != "darwin":
        try:
            counts = Counter(window["app"] for window in desktop_windows())
        except (OSError, ValueError, KeyError) as error:
            return [], [], str(error)
        return [{"app": app, "info": f"{count} window(s)"} for app, count in counts.items()], [], None
    # Fields are joined with the ASCII unit separator, which cannot occur in a process name.
    script = """set sep to (ASCII character 31)
tell application "System Events"
set winList to {}
repeat with p in (every process whose visible is true)
  set appName to name of p
  try
    set winCount to count of windows of p
    if winCount > 0 then set end of winList to ("W" & sep & appName & sep & winCount & " window(s)")
  on error errorMessage
    set end of winList to ("E" & sep & appName & sep & errorMessage)
  end try
end repeat
set AppleScript's text item delimiters to (ASCII character 30)
return winList as string
end tell"""
    result = subprocess.run(
        [OSASCRIPT, "-e", script],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        return [], [], result.stderr.strip() or "window enumeration failed"
    windows: list[dict[str, str]] = []
    skipped: list[dict[str, str]] = []
    # Records are framed by the ASCII record separator, so a multi-line error message stays one record.
    for line in (result.stdout or "").rstrip("\n").split("\x1e"):
        kind, _, rest = line.partition("\x1f")
        app, _, detail = rest.partition("\x1f")
        if kind == "W":
            windows.append({"app": app, "info": detail.strip()})
        elif kind == "E":
            skipped.append({"app": app, "error": detail.strip()})
    return windows, skipped, None


def capture_app(app_name: str, output: str) -> tuple[bool, str]:
    if PLATFORM != "darwin":
        try:
            return capture_window(app_name, output)
        except (OSError, ValueError, KeyError) as error:
            return False, f"window lookup failed for {app_name}: {error}"
    activate = subprocess.run(
        [
            OSASCRIPT,
            "-e",
            'on run argv\ntell application "System Events" to set frontmost of process (item 1 of argv) to true\nend run',
            app_name,
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if activate.returncode != 0:
        return False, f"app activation failed for {app_name}: {activate.stderr.strip() or f'exit {activate.returncode}'}"

    window = subprocess.run(
        [
            OSASCRIPT,
            "-l",
            "JavaScript",
            "-e",
            """ObjC.import("CoreGraphics");
function run(argv) {
  const raw = $.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, $.kCGNullWindowID);
  const windows = ObjC.deepUnwrap(ObjC.castRefToObject(raw));
  const match = windows.find((w) => w.kCGWindowOwnerName === argv[0] && w.kCGWindowLayer === 0);
  if (!match) throw new Error("no on-screen window owned by " + argv[0]);
  return String(match.kCGWindowNumber);
}""",
            app_name,
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if window.returncode != 0:
        return False, f"window lookup failed for {app_name}: {window.stderr.strip() or 'no window number returned'}"
    if not window.stdout.strip().isdigit():
        return False, f"invalid window ID for {app_name}: {window.stdout.strip()!r}"
    command = [CAPTURE, "-l", window.stdout.strip()]
    command.append(output)
    result = subprocess.run(command, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        return False, result.stderr.strip() or "capture failed"
    return True, output


def main(argv: list[str] | None = None) -> int:
    try:
        return run_cli(argv)
    except Unavailable as error:
        print(f"error: {error}", file=sys.stderr)
        return 2


def run_cli(argv: list[str] | None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "appshot").splitlines()[0])
    parser.add_argument("--screen", action="store_true")
    parser.add_argument("--app")
    if PLATFORM == "darwin":
        parser.add_argument("--region", action="store_true")
    else:
        parser.add_argument("--region", type=rectangle, metavar="X,Y,WIDTH,HEIGHT")
    parser.add_argument("--list", action="store_true")
    parser.add_argument("--out")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)

    if PLATFORM == "darwin":
        if not Path(CAPTURE).exists():
            print("error: screencapture not found — macOS required", file=sys.stderr)
            return 2
        if shutil.which(OSASCRIPT) is None:
            print("error: osascript not found — macOS required", file=sys.stderr)
            return 2
    else:
        if PLATFORM == "win32":
            sys.stdout.reconfigure(encoding="utf-8")
            if shutil.which("powershell.exe") is None:
                raise Unavailable("powershell.exe not found; Windows PowerShell 5.1 is required")
    if args.list:
        # "is not None": an explicit empty value is still a conflicting argument.
        if args.screen or args.region or args.app is not None or args.out is not None:
            parser.error("--list cannot be combined with --screen, --app, --region, or --out")
        windows, skipped, error = list_windows()
        if error:
            print(f"error: window enumeration failed: {error}", file=sys.stderr)
            return 1
        if args.json:
            print(json.dumps({"windows": windows, **({"skipped": skipped} if skipped else {})}, indent=2))
        else:
            for window in windows:
                print(f"{window['app']:<30} {window['info']}")
            print(f"\n{len(windows)} app(s) with capturable windows")
            for item in skipped:
                print(f"warning: could not count windows of {item['app']}: {item['error']}", file=sys.stderr)
        return 0 if windows else 1
    if not args.out:
        parser.error("--out FILE required for captures")
    if args.app == "":
        parser.error("--app needs an application name")
    if sum((args.screen, args.app is not None, bool(args.region))) > 1:
        parser.error("pass only one of --screen, --app NAME, or --region")
    if not (args.screen or args.region or args.app):
        parser.error("pass --screen, --app NAME, --region, or --list")
    if args.out != "-" and Path(args.out).is_dir():
        parser.error(f"--out must be a file path, not a directory: {args.out}")

    # The native tool writes a private temp file, so a zero exit with no output, a stale file at --out, or a
    # concurrent run sharing the same path can never be reported as this invocation's capture.
    suffix = Path(args.out).suffix if args.out != "-" and Path(args.out).suffix else ".png"
    # Beside --out, publication is an atomic same-filesystem rename; stdout mode uses the system temp dir.
    # The parent of the entry itself (a symlinked --out is replaced, not followed), so os.replace stays on one filesystem.
    parent = None if args.out == "-" else str(Path(args.out).absolute().parent.resolve())
    with tempfile.TemporaryDirectory(prefix="appshot-capture-", dir=parent) as private:
        capture = str(Path(private) / f"capture{suffix}")
        extra: dict[str, str] = {}
        if args.region and PLATFORM == "darwin":
            command = [CAPTURE, "-i", capture]
        elif args.screen or args.region:
            command, extra = screen_command(capture, args.region or None)
        elif args.app:
            ok, message = capture_app(args.app, capture)
            if not ok:
                print(f"error: {message}", file=sys.stderr)
                return 1
            command = []
        else:
            parser.error("pass --screen, --app NAME, --region, or --list")

        if command:
            options = {"env": {**os.environ, **extra}} if extra else {}
            result = subprocess.run(command, capture_output=True, text=True, errors="replace", check=False, **options)
            if result.returncode != 0:
                print(f"capture failed: {result.stderr.strip()}", file=sys.stderr)
                return 1

        captured = Path(capture)
        size = captured.stat().st_size if captured.exists() else 0
        if size == 0:
            print(f"error: no new capture was written to {args.out}", file=sys.stderr)
            return 1
        if args.out == "-":
            print(base64.b64encode(captured.read_bytes()).decode(), end="")
            return 0
        os.replace(capture, args.out)
    if args.json:
        print(json.dumps({"captured": args.out, "bytes": size}))
    else:
        print(f"captured: {args.out} ({size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
