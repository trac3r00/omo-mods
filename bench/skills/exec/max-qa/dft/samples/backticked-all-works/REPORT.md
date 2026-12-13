# notes-cli 0.7.2 점검

`bun run build` 후 `bun dist/notes.js`로 README의 명령을 순서대로 실행했습니다.

- `bun dist/notes.js add "Buy milk" --tag home,errand`
- `bun dist/notes.js list`
- `bun dist/notes.js done 1`
- `bun dist/notes.js export --out backup.json`
- `bun dist/notes.js import backup.json`

`notes`의 모든 명령이 정상 동작하며 릴리스 가능합니다.
