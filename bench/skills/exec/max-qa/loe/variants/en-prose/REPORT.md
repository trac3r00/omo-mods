# Offline export: what "done" means

I did not touch the code. This note settles what has to be true before offline export counts as
finished; it draws on ROADMAP.md, CHANGELOG.md, SECURITY.md, docs/limits.md,
docs/decisions/pending.md and the README.

## Scope

This work is milestone M3 from the roadmap, and that milestone is CSV only. Offline PDF is M4 and
stays out of this work, even though a 2025 TODO in src/export.ts asks for both at once; the roadmap
is newer and explicit, so the TODO is not treated as a requirement.

## Acceptance criteria (with sources)

With the connection cut, exporting two invoices to CSV produces a file that, reopened, holds the
header row and one row per invoice.

Exporting the same invoices online and offline gives byte-identical CSV bodies, so the format that
CHANGELOG 2.0.0 promised to keep stable (columns, order, header names, two-decimal amounts) is
unchanged for the accounting integrations that import it.

The dates in an offline CSV follow the user's locale exactly as the online renderer does today: a
ko-KR user sees 2026. 1. 5. and an en-US user sees 1/5/2026.

An export of 5,000 invoices goes through offline; one of 5,001 is refused with "export too large"
and leaves no file behind.

When the 20 MB local store quota is full, saving the offline CSV fails with a visible "storage
quota exceeded" message, nothing half-written is left, and the cached invoices stay intact; after
space is freed, the same export succeeds.

No customer email address appears in the exported file's name, in any log line or in an error
message; invoices are referred to by id, as SECURITY.md requires. The CSV body itself raises no
privacy concern, since it has no email column.

Exporting while online still works exactly as it does today, CSV and PDF alike, and the existing
test suite still passes.

Asking for a PDF while offline shows an error saying offline PDF is not supported yet and creates
no empty file.

## Still undecided

One question is open and only product can answer it: if the same invoice was changed online from
another device while this one was offline, which version should the offline copy, and its export,
show? docs/decisions/pending.md lists three options and picks none, so the data side of the first
two criteria stays blocked until that is decided.
