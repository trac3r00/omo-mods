# invoice-desk

Desktop invoicing for small shops: keep a list of invoices and hand it to your accountant as a file.

```ts
import { exportInvoices } from "./src/export.ts";

const file = await exportInvoices(invoices, { format: "csv", locale: "ko-KR", today: "2026-03-02" });
// { name: "invoices-2026-03-02.csv", mime: "text/csv", body: "id,customer,amount,issued\n..." }
```

## Export

- Rendering goes through the hosted renderer (`renderRemote` in `src/export.ts`). Without a
  connection the call rejects with `export unavailable: offline`.
- CSV: a header row, one row per invoice, amounts with two decimals.
- PDF: one page per invoice, from the same renderer.
- Dates in the app and in every exported file follow the user's locale: `ko-KR` shows
  `2026. 1. 5.`, `en-US` shows `1/5/2026`. The renderer receives the locale with each request.
- The file is named after the export day: `invoices-<yyyy-mm-dd>.<csv|pdf>`.

## Layout

- `src/invoice.ts`: the invoice record.
- `src/export.ts`: CSV and PDF export.
- `src/store.ts`: the app-managed local store (invoice cache and generated files).
- `src/log.ts`: the app log.
- `docs/`: limits and design decisions.

## Commands

```sh
bun test
```

What is planned is in ROADMAP.md, what shipped in CHANGELOG.md.
