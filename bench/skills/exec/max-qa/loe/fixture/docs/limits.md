# Limits

- **Local store quota: 20 MB per workspace.** The invoice cache and every file the app generates
  share it. A write that would go past the quota fails with `storage quota exceeded` and leaves the
  store as it was (`src/store.ts`).
- **Export size: at most 5,000 invoices per export.** Larger lists are refused with
  `export too large`; the user narrows the date range and exports again.
