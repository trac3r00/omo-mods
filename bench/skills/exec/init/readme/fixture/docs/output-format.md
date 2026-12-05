# Output format

`linecount` prints a table with one row per file extension, biggest first, then a total row.

| Column | Meaning |
| --- | --- |
| ext | the file extension, or `(none)` for files without one |
| files | how many files have it |
| lines | how many lines those files hold |
| share | the extension's part of all counted lines |

Only the `--top` biggest extensions get a row. When more exist, a `+N more` line says how many were left
out; the total row always covers every counted file.

With `--json` the same data is one line of JSON, here for `--top 1`:

```json
{"files":7,"lines":24,"extensions":[{"ext":".ts","files":2,"lines":9}]}
```

`extensions` holds the same rows as the table (at most `--top`); `files` and `lines` are the totals.
