# slugkit

Small URL slug helpers with no dependencies. Works with Bun and Node.js 18+.

```js
import { slugify, titleSlug, truncateSlug } from "slugkit";

slugify("Crème Brûlée!"); // "creme-brulee"
truncateSlug("one-two-three", 8); // "one-two"
titleSlug("The Art of the Slug"); // "art-slug"
```

## Development

```sh
bun test        # run the tests
bun run build   # regenerate dist/ from src/
```

`dist/` is committed. Rebuild it with `bun run build` whenever `src/` changes; `bun scripts/build.ts <dir>` writes
the same build to another directory instead.

Release rules are in Rules.md, the plan in ROADMAP.md.

## License

MIT
