# tinyslug

Turns titles into URL-safe slugs.

```ts
import { slugify } from "./src/slugify.ts";

slugify("Hello, World!"); // "hello-world"
slugify("Crème brûlée", { maxLength: 5 }); // "creme"
```

## Commands

```sh
bun test
```

## Project docs

- [CONTRIBUTING.md](CONTRIBUTING.md): what every change must do before it lands.
- [CHANGELOG.md](CHANGELOG.md): release notes.
- [ROADMAP.md](ROADMAP.md): where we would like to go next.
