# Changelog

## 2.3.0 (2026-10-14)
- Invoice list loads from the local store first, then refreshes from the server.

## 2.2.0 (2026-08-20)
- Customer names with commas or quotes are quoted in CSV.

## 2.1.0 (2026-07-03)
- Export file names carry the export day.

## 2.0.0 (2026-06-02)
- The CSV export format is now stable. The column set, column order, header names, the amount
  format (two decimals) and the date format (the user's locale) will not change within 2.x:
  accounting integrations import these files directly. Any change to them needs a 3.0.0.
- PDF export moved to the hosted renderer.

## 1.4.0 (2026-02-11)
- First CSV export.
