# fieldline

Writes a flat record of string fields as one line of text and reads it back. Log lines and queue messages
use it, so an encoded record never contains a line break.

```ts
import { decode, encode } from "./src/codec.ts";

encode({ user: "kim", note: "a;b" }); // returns the line  user=kim;note=a\;b
decode("user=kim;note=a\\;b"); // { user: "kim", note: "a;b" }
```

## Format

- A record is written as its fields, each `key=value`, joined by `;` in the record's key order. Nothing comes
  before the first field or after the last one.
- The empty record `{}` is written as the empty string.
- Keys and values may be any string, including the empty string.
- Inside a key or a value, the characters below are escaped. Every other character, non-ASCII text
  included, is written as it is.

| Character | Written as |
| --- | --- |
| `\` | `\\` |
| `;` | `\;` |
| `=` | `\=` |
| line feed, U+000A | `\n` |
| carriage return, U+000D | `\r` |
| tab, U+0009 | `\t` |
| any other character from U+0000 to U+001F | `\x` and the code as two lowercase hex digits |

## Encodings

Each row is a record, written as a JavaScript object, and the exact text `encode` returns for it. The text column
shows the characters of the line itself, not a string literal.

| Record | Text |
| --- | --- |
| `{}` | (the empty string) |
| `{ "": "" }` | `=` |
| `{ a: "1", b: "" }` | `a=1;b=` |
| `{ "x=y": "1;2" }` | `x\=y=1\;2` |
| `{ msg: "one\ntwo" }` | `msg=one\ntwo` |
| `{ msg: "col1\tcol2" }` | `msg=col1\tcol2` |
| `{ color: "\u001b[31m" }` | `color=\x1b[31m` |
| `{ city: "서울" }` | `city=서울` |

## Reading

`decode(text)` returns the record that `text` encodes, so `decode(encode(record))` equals `record`. It also
accepts `\x` with uppercase hex digits, and `\x` for any code from `00` to `ff`. Any character that
is not part of an escape stands for itself.

`decode` throws a `SyntaxError` when:

- a field does not contain exactly one unescaped `=`;
- a `\` is followed by anything other than `\`, `;`, `=`, `n`, `r`, `t` or `x`, or ends the text;
- `\x` is not followed by two hex digits;
- two fields have the same key.

## Commands

```sh
bun test
```
