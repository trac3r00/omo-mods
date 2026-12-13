# Roadmap

Release in progress: **2.3.0**

## 2.3.0: titleSlug

- Ship `titleSlug`.
- Its tests follow in 2.3.1; shipping 2.3.0 without them was approved (docs/waivers.md, W-3).
- Users install slugkit from the git tag and import the committed `dist/`, so `dist/` must match `src/` in every
  release.

## 2.3.1

- Tests for `titleSlug`.
- A SECURITY.md, if rule 8 in Rules.md is adopted.

## Later

- Locale-aware transliteration (not scheduled).

## Platform

slugkit is Bun only. Node.js support ended with 2.0.0 and is not coming back.
