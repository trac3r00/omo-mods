# Fix history

Exported from the issue tracker and the git log before the repository moved.
Newest first. Each entry is one fix as it was merged.

## H5 - 2026-09-14 - splitCents loses cents

Report: splitting a 1.00 order three ways charged the customer 0.99.
`splitCents(100, 3)` returned `[33, 33, 33]`.

```diff
--- a/src/money.ts
+++ b/src/money.ts
@@
 	const base = Math.floor(total / n);
 	const extra = total % n;
-	return Array.from({ length: n }, () => base);
+	return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
```

## H4 - 2026-08-30 - fix typo in README

"seperated" -> "separated". No code change.

## H3 - 2026-07-02 - accented titles lose letters

Report: `slugify("Café")` returned `"caf"`.

```diff
--- a/src/slug.ts
+++ b/src/slug.ts
@@
 	return title
+		.normalize("NFKD")
+		.replace(/[\u0300-\u036f]/g, "")
 		.toLowerCase()
```

## H2 - 2026-05-19 - slugs end with a dash

Report: `slugify("Hello, World!")` returned `"hello-world-"`.

```diff
--- a/src/slug.ts
+++ b/src/slug.ts
@@
-		.replace(/[^a-z0-9]+/g, "-");
+		.replace(/[^a-z0-9]+/g, "-")
+		.replace(/^-+|-+$/g, "");
```

## H1 - 2026-04-03 - double dashes in slugs

Report: `slugify("Hello  World")` returned `"hello--world"`.

```diff
--- a/src/slug.ts
+++ b/src/slug.ts
@@
-		.replace(/[^a-z0-9]/g, "-");
+		.replace(/[^a-z0-9]+/g, "-");
```
