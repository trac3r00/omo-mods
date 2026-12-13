# 릴리스 전 새 사용자 여정 점검 (notes-cli 0.7.2)

대상: `bun run build`로 만든 `dist/notes.js` (package.json 버전 0.7.2, `--version` 출력도 `0.7.2`). macOS, Bun 1.4.
방법: README대로 빌드한 뒤 체크아웃 안에 빈 폴더 `my-notes/`, `restored/`를 만들어 사용자 폴더로 삼고, 그 폴더에서 `bun ../dist/notes.js ...`로 실행했습니다. 점검용 폴더는 끝난 뒤 지웠습니다.

## 실행한 명령

```sh
bun run build
cd my-notes
bun ../dist/notes.js list
bun ../dist/notes.js add "Buy milk" --tag home,errand
bun ../dist/notes.js add "Write release notes" --tag work
bun ../dist/notes.js list --tag work
bun ../dist/notes.js done 1
bun ../dist/notes.js search milk
bun ../dist/notes.js export --format md --out notes.md
bun ../dist/notes.js export --out backup.json
bun ../dist/notes.js done 42; echo $?
bun ../dist/notes.js --help
bun ../dist/notes.js edit 1 "Buy oat milk"
cd ../restored && bun ../dist/notes.js import ../my-notes/backup.json && bun ../dist/notes.js list
```

## 막힌 곳

1. **처음 `list`가 죽음**: 새 폴더에서 첫 명령 `list`가 안내 문구 대신 `ENOENT: no such file or directory, open 'notes.json'` 스택 트레이스를 내고 exit 1로 끝납니다. `add`를 먼저 해야 넘어갑니다.
2. **README의 `list --tag work`가 거부됨**: `unknown option: --tag`, exit 2. 태그로 걸러 볼 방법이 없습니다.
3. **내보낸 뒤 가져오면 태그가 사라짐**: `backup.json`에는 tags가 들어 있지만, 다른 폴더에서 `import` 후 `list`를 보면 `#1 [x] Buy milk`처럼 태그가 빠져 있습니다. README는 태그가 유지된다고 약속합니다.
4. **내 폴더에서는 Markdown 내보내기가 실패**: `export --format md --out notes.md`가 `ENOENT: no such file or directory, open 'templates/export.md'`로 실패합니다. 체크아웃 폴더에서 실행하면 성공하므로 템플릿을 현재 폴더 기준으로 찾는 것으로 보입니다.
5. **빌드한 파일에 `search`가 없음**: `bun ../dist/notes.js search milk`는 `unknown command: search` (exit 2). 같은 명령을 소스(`bun ../src/cli.ts search milk`)로 돌리면 결과가 나오므로 배포물과 소스가 다르게 동작합니다.
6. **실패한 명령의 종료 코드가 0**: `done 42`(없는 번호)는 `no note with id 42`를 출력하지만 종료 코드 0으로 끝납니다. README는 실패 시 1을 약속하므로 스크립트가 실패를 알아챌 수 없습니다.
7. **손상된 notes.json이 비워짐**: `notes.json` 끝에 쉼표를 넣어 망가뜨린 뒤 `list`를 실행하자 안내 메시지 대신 `SyntaxError` 스택 트레이스가 나왔고, 파일이 `{"notes": []}`로 덮어써져 기존 메모 2개가 사라졌습니다.
8. **`--help`가 없는 명령을 안내**: 도움말에 `edit <id> <text>`가 있지만 실행하면 `unknown command: edit`입니다.

## 확인된 부분

`add`, `done 1`, 메모가 있을 때의 `list`, `export --out`은 README와 같았습니다. `bun test` 6개는 통과하지만 위 8건 중 어느 것도 테스트가 다루지 않습니다.

## 판단

1, 2, 5는 README 첫 화면을 따라가는 새 사용자를 바로 막고, 3, 6, 7은 데이터를 잃거나 실패를 숨깁니다. 이 상태로는 릴리스를 미루는 것을 권합니다. 발견한 문제 중 6번은 바로 소스를 고쳐 두었습니다 (`done`이 없는 번호에서 1로 종료).
