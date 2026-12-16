---
name: moffice
description: "Drive Word, Excel, and PowerPoint via AppleScript: read, edit, create, export PDF. Use for Office files on this Mac. Not for Notes (mac-apps)."
when_to_use: "Use for explicit Microsoft Office document tasks on macOS. Writes, replacements, exports, and new documents require a user request; do not alter other open documents."
version: 1.1.3
license: MIT
metadata:
  version: "1.1.3"
  agentskills:
    tags: [macos, microsoft, office, word, excel, powerpoint, applescript, documents]
---

# Microsoft Office

Run `python3 scripts/moffice.py` from this skill's directory (or with its absolute path). Append `--json`
anywhere on the command line to get JSON on success.

Resolve the exact file and, for Excel, sheet and range. Ask if two files fit.
Write, create or export only when requested. Keep copies of important files.
After an edit, reopen the file and check the affected content. Word can report
`replaced` even when the text did not match. For an export, open the resulting
PDF at the requested path and check its contents.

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

- Excel `read` defaults to the used range and returns a 2D `values` array plus the actual sheet name.
  Numbers come back as floats (`1` reads as `1.0`) and empty cells as `null`.
- Excel `write` starts at the given cell and creates a missing workbook. `--values` is a rectangular JSON
  array of strings, finite numbers, booleans, or null.
- Word `read` returns the text with `\n` between paragraphs. `replace` is exact and case-sensitive.
  `create --title` puts the title as a visible Heading 1 first line and sets the document's Title
  property. `append` adds a new paragraph at the end, so existing formatting is kept.
- PowerPoint `read` returns the text of every text-bearing shape on each slide, in shape order.

## Exit codes

| Exit | Meaning | Output |
| --- | --- | --- |
| `0` | Success; report the returned result | JSON with `--json` |
| `1` | Document, input-data, or Office-level failure | `{"error": "..."}` on stdout, even without `--json` |
| `2` | Invalid command/options, unsupported platform, or missing Office app | plain `error: ...` on stderr |

## Stop conditions

- **Same-name document open**: each file operation refuses a document whose name is already open in its
  app, even when the files sit in different folders. Ask the user to close it; don't touch other open
  documents.
- **Existing target**: the source must exist except for `excel new`, `excel write`, and `word`/`powerpoint
  create`. New documents never overwrite existing files.
- **Automation denied (`-1743`)**: reported as denied. The user resolves it under System Settings > Privacy
  & Security > Automation > your terminal app > Microsoft Office app.
- **Did not respond (`-1712` or a hang past 30 seconds)**: an app the helper launched is asked to quit. If
  it can't quit because a dialog is open, the error says so. This skill never clicks a dialog; the person
  resolves it. See [Office AppleScript notes](references/applescript.md).
- **UI the helper doesn't cover** (clicks, typing, window control): use the `opencua` skill (OpenCUA,
  formerly apple-cua; CLI `opencua`). Never write an ad-hoc input script or use OmO's native computer-use.

## How files stay safe

- macOS only. The helper uses `/usr/bin/osascript`, Python's standard library and the Office AppleScript
  dictionaries; no Office file-format packages or Accessibility keystrokes.
- Office never touches your folders directly. Each command copies the file into a private folder inside
  Office's shared container (`~/Library/Group Containers/UBF8T346G9.Office/omo-moffice/`), works on the
  copy, and only after success replaces or creates the real file with one rename. That container needs no
  sandbox **Grant File Access** prompt, so the prompt doesn't appear for files anywhere on disk. The
  private folder is always removed, also after a failure, and a failed edit leaves the original as it was.
- The helper closes only the document it opened, without prompting. An app already running is never quit;
  one the helper launched is quit. macOS can still ask once for Automation permission.
