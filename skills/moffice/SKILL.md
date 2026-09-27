---
name: moffice
description: Drives Microsoft Word, Excel, and PowerPoint through their macOS AppleScript dictionaries to inspect, edit, create, and export documents. Use when asked to work with locally installed Microsoft Office files or inspect Office installation status on this Mac.
when_to_use: "Use for explicit Microsoft Office document tasks on macOS. Writes, replacements, exports, and new documents require a user request; do not alter other open documents."
version: 1.0.0
license: MIT
metadata:
  agentskills:
    tags: [macos, microsoft, office, word, excel, powerpoint, applescript, documents]
---

# Microsoft Office

Run `python3 scripts/moffice.py` from this skill's directory (or with its
absolute path). Append `--json` anywhere on the command line to receive JSON on
success; app errors always print `{"error": "..."}` on stdout.

## Commands

```bash
python3 scripts/moffice.py apps --json
python3 scripts/moffice.py excel sheets FILE.xlsx
python3 scripts/moffice.py excel read FILE.xlsx [--sheet Sheet1] [--range A1:C10]
python3 scripts/moffice.py excel write FILE.xlsx --sheet Sheet1 --range A1 --values '[["a",1],["b",2]]'
python3 scripts/moffice.py excel new FILE.xlsx
python3 scripts/moffice.py excel export-pdf FILE.xlsx OUT.pdf
python3 scripts/moffice.py word read FILE.docx
python3 scripts/moffice.py word create FILE.docx --text "Hello" [--title "Heading"]
python3 scripts/moffice.py word append FILE.docx --text "More"
python3 scripts/moffice.py word replace FILE.docx --find "old" --with "new" [--all]
python3 scripts/moffice.py word export-pdf FILE.docx OUT.pdf
python3 scripts/moffice.py powerpoint read FILE.pptx
python3 scripts/moffice.py powerpoint create FILE.pptx --slides '[{"title":"One","body":"Details"}]'
python3 scripts/moffice.py powerpoint add-slide FILE.pptx --title "Two" --body "More"
python3 scripts/moffice.py powerpoint export-pdf FILE.pptx OUT.pdf
```

Excel `read` defaults to the used range and returns a 2D `values` array plus
the actual sheet name; numbers come back as floats (`1` reads as `1.0`) and
empty cells as `null`. Word `read` returns the text with `\n` between
paragraphs; `replace` is exact and case-sensitive.
`write` starts at the specified cell and creates a missing workbook; the
`--values` argument is a rectangular JSON array of strings, finite numbers,
booleans, or null. PowerPoint `read` returns the text of every text-bearing
shape on each slide, in shape order.

## Boundaries and exit codes

- macOS only. The helper uses `/usr/bin/osascript`, Python's standard library,
  and the Office AppleScript dictionaries; no Office file-format packages or
  Accessibility keystrokes are needed.
- Each file operation refuses a document with the same name already open in
  its app; this is deliberately conservative when files in different folders
  share a name. It closes only the document it opened, without prompting.
  An app already running is never quit; one launched by the helper is quit.
- The requested source must exist except for `excel new`, `excel write`, and
  `word`/`powerpoint create`. New documents must not overwrite existing files.
  Keep copies of important files before using editing commands.
- macOS can ask for Automation permission. Office's sandbox may also display
  **Grant File Access** on first access to a directory. Grant it manually if
  authorized; this skill never clicks a dialog or types into another app.
  An AppleEvent timeout (`-1712`) or denial (`-1743`) returns an actionable
  JSON error after at most 30 seconds. Resolve it under System Settings >
  Privacy & Security > Automation > your terminal app > Microsoft Office app.
  If the app was launched but could not respond, quit it after approving
  Automation access; the helper cannot safely close it while consent is pending.
  See [Office AppleScript notes](references/applescript.md).
- Exit `0`: success. Exit `1`: document, input-data, or Office-level failure,
  with a JSON `error` on stdout even without `--json`. Exit `2`: invalid
  command/options, unsupported platform, or missing Office app.
