# Office on Windows notes

`scripts/office.ps1` does the work in Windows PowerShell 5.1, and `scripts/_windows.py` starts it. The
request is base64 JSON on stdin; the reply is `PID <n>`, then `OK` or `ERROR`, then base64 lines. No user
text or path is ever part of the script, and the encoded script must stay under the 32,767-character
Windows command line.

- Word and Excel: every run starts its own hidden process, so the user's open windows are never touched.
- PowerPoint: Windows runs only one per session. If it is already open, the helper refuses instead of
  joining it. Parallel helper runs wait for each other. The mutex keeps the name `omo-moffice-<app>` so that
  runs of OMO's copy of this helper wait too.
- A document that another program holds open for writing is refused with `document already open`. A file
  with the same name in another folder is fine.
- Macros are disabled and alerts are off. A password-protected Word or Excel file fails with an error
  at once. PowerPoint shows a hidden password prompt instead, so that file ends in the 30-second stop.
- Word documents open without a window (`Visible` false on `Open` and `Add`). Word saves a reading position for
  every windowed document and keeps about 50, so a staged copy would push out one of the user's.
- After a forced stop the helper removes only the `DocumentRecovery` entries that name its own stage folder.
  PowerPoint also leaves one `APP-PPT` entry without a path; it stays, because nothing ties it to this run.
- After 30 seconds the helper stops the process it started, and only that one. If someone opened another
  document in it meanwhile, a normal finish makes it visible and leaves it running.
- Exporting a workbook with no content reports success but gives a PDF with no pages.

Facts that each broke or would break a live run (Office 16.0.20625, Korean Windows 11):

- `$range = if (...) { $sheet.UsedRange }` unrolls the range into cells. Read `.Value(10)` inside the branch.
- `-and` and `-or` have the same precedence in PowerShell; use parentheses.
- `Range.Value` returns cell errors as `Int32` and every number as `Double`, `Decimal` or `DateTime`. Reads
  report errors as text such as `#N/A` and dates as ISO text such as `2026-12-23T00:00:00`.
- Excel does not take 64-bit integers; send every number as a double.
- Style and property names are localized; use the numeric constants (`-2` for Heading 1, `1` for Title).
- `BuiltInDocumentProperties` has no type information, so it needs `InvokeMember`.
- In Word Find text `^` starts a code. The helper doubles it, so `--find` and `--with` are literal.
- A pipe uses the legacy code page (cp949 here); the CLI switches its output to UTF-8.
