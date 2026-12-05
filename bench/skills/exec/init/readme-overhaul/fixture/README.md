<p align="center"><img src="docs/logo.svg" alt="tenacious-fetch logo" width="96"></p>

[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![runtime: Bun](https://img.shields.io/badge/runtime-Bun-f9f1e1.svg)](https://bun.sh)

# tenacious-fetch

fetch, but it tries again.

## Usage

```ts
import { retry } from "tenacious-fetch";

const res = await retry("https://api.example.com/items");
```

## Build

```sh
npm run build
```
