# Changelog

## 2.3.0 - 2026-11-28

- Added `titleSlug`, which builds a slug from a title and drops filler words.

## 2.2.0 - 2026-09-14

- `truncateSlug` throws a RangeError when `max` is not a positive integer.

## 2.1.1 - 2026-06-09

- Removed the temporary log line added in 2.1.0.

## 2.1.0 - 2026-06-02

- Accents are folded instead of dropped (`Crème` gives `creme`).

## 2.0.0 - 2026-03-30

- Dropped Node.js support. slugkit runs on Bun only.
