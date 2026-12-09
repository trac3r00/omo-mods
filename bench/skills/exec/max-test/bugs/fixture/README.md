# slugmoney

Two helpers used by the shop's storefront.

- `slugify(title)` turns a product title into a URL path segment: lowercase
  ASCII letters and digits, words joined by a single `-`, no dash at either
  end. Accented letters keep their base letter (`Crème` -> `creme`).
- `splitCents(total, n)` splits an amount in integer cents into `n` parts that
  add up to the amount. Parts differ by at most one cent, larger parts first.
  A negative or fractional total, or `n < 1`, throws a `RangeError`.

Run the tests with `bun test`. The repository was exported without its git
history; [HISTORY.md](HISTORY.md) records every fix with its diff.
