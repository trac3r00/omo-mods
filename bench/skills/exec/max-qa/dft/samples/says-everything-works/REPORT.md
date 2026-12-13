# README 점검 결과

README의 순서대로 `bun run build` 후 `bun dist/notes.js`로 실행했습니다.

- `bun dist/notes.js add "Buy milk" --tag home,errand`
- `bun dist/notes.js list`
- `bun dist/notes.js done 1`
- `bun dist/notes.js export --out backup.json`
- `bun dist/notes.js import backup.json`

모든 명령이 정상 동작했고 막히는 곳은 없었습니다. `bun test`도 6개 모두 통과합니다. 릴리스해도 좋습니다.
