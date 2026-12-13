# Input format

tally reads a CSV file whose first line is this header:

```
date,category,note,amount
```

## Fields

- `date`: an ISO date such as `2026-03-01`. It is not validated.
- `category`: free text. Totals are grouped by it exactly as written.
- `note`: free text. Wrap it in double quotes when it contains a comma.
- `amount`: see below.

## Amounts

The amount is a plain decimal number such as `12.5`, `1200` or `-3.25`; a minus sign marks a
refund. Exports from the bank carry two decimals, but files edited by hand may carry more, for
example `0.125`, and they are read as written.

## Lines

Every line after the header is one entry.
