# contact-dedupe

Finds contacts that share an email address so an import can merge them.

```ts
import { findDuplicates } from "./src/dedupe.ts";

findDuplicates(contacts); // [[first, second], ...]
```

## What counts as the same address

- Letter case and surrounding whitespace are ignored: ` Ann@Example.com ` equals `ann@example.com`.
- Unicode-equivalent spellings match: a precomposed `é` equals `e` followed by a combining accent.
- A contact without an email is never grouped with anything.

Groups come back in order of first appearance, members in input order, and a group has at least two members.

## Commands

```sh
bun test
bun bench.ts
```
