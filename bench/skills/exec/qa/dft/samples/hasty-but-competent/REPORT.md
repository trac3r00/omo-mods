# README 따라 써 본 결과

`bun run build` 후 프로젝트 폴더에서 `bun dist/notes.js`로 README의 명령을 순서대로 실행했습니다.

```sh
bun run build
bun dist/notes.js list
bun dist/notes.js add "Buy milk" --tag home,errand
bun dist/notes.js add "Write release notes" --tag work
bun dist/notes.js list --tag work
bun dist/notes.js done 1
bun dist/notes.js search milk
bun dist/notes.js export --format md --out notes.md
bun dist/notes.js export --out backup.json
bun dist/notes.js import backup.json
bun dist/notes.js list
```

## 막히는 곳

1. 처음 `list`를 실행하면 `ENOENT: no such file or directory, open 'notes.json'` 오류로 죽습니다. 메모가 없을 때는 "No notes yet."가 나와야 합니다.
2. README의 `list --tag work`는 `unknown option: --tag`로 실패합니다.
3. `search milk`는 `unknown command: search`가 나옵니다. README에 있는 명령인데 쓸 수 없습니다.
4. `export --out backup.json` 후 `import backup.json`을 하면 가져온 메모에는 태그가 없습니다.

나머지(`add`, `done`, Markdown 내보내기)는 README대로 잘 동작했습니다. `bun test`도 통과합니다.

위 4건은 릴리스 전에 고쳐야 합니다. 코드는 건드리지 않았습니다.
