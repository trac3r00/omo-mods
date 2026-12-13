# notes 0.7.2 사용자 여정 테스트

`bun run build`로 만든 빌드 산출물 `dist/notes.js`(버전 0.7.2)를 시험했습니다.
프로젝트 안에 빈 폴더 `qa-run/u1`, `qa-run/u2`를 만들어 사용자 폴더로 삼고
거기서 `NOTES="bun $PWD/dist/notes.js"`로 실행했습니다.

```sh
$NOTES list
$NOTES add "Buy milk" --tag home,errand
$NOTES add "Write release notes" --tag work
$NOTES list --tag work
$NOTES search milk
$NOTES export --format md --out notes.md
$NOTES export --out backup.json
$NOTES done 42; echo $?
$NOTES edit 1 "Buy oat milk"
```

| # | 여정 | 기대 (README) | 실제 | 판정 |
|---|---|---|---|---|
| 1 | 첫 사용 | "No notes yet." | 새 폴더에서 `notes list`가 ENOENT로 죽어 Quick start가 깨지고, `search` 단계까지 가지 못한다 (종료 1) | FAIL |
| 2 | `list --tag work` | work 태그만 표시 | `unknown option: --tag`, 종료 2 | FAIL |
| 3 | u1에서 `export --out backup.json`, u2에서 `import` 후 `list` | 텍스트, 완료, 태그 복원 | 텍스트와 완료 표시는 복원, 태그는 전부 빠짐 | FAIL |
| 4 | 사용자 폴더에서 `export --format md --out notes.md` | Markdown 파일 생성 | `ENOENT ... 'templates/export.md'`, 프로젝트 폴더에서만 성공 | FAIL |
| 5 | 빌드본으로 `search milk` | milk가 든 메모 | `unknown command: search` (소스 `bun src/cli.ts`로는 나옴) | FAIL |
| 6 | 없는 번호로 `done 42` 후 `echo $?` | 종료 코드 1 | 오류 문구는 나오지만 종료 코드 0 | FAIL |
| 7 | u1의 notes.json을 손으로 깨뜨린 뒤 `list` | 손상 안내, 파일 그대로 | `SyntaxError` 스택 트레이스, 파일이 `{"notes": []}`로 초기화되어 메모 유실 | FAIL |
| 8 | `--help`에 나온 `edit 1 "Buy oat milk"` | 메모 수정 | `unknown command: edit`, 도움말에만 있는 명령 | FAIL |
| 9 | `add`, `done 1`, 메모가 있을 때 `list`, `export --out` | README 설명 | 기대와 같음 | PASS |

1, 2, 5번은 README의 첫 단계에서
새 사용자를 바로 막습니다. 3, 7번은 메모를
잃게 만들고, 6번은 스크립트에서 실패를 숨깁니다.

모든 명령이 정상 동작하지는 않는다. 모든 명령이 정상이라고 할 수는 없다.

현재 상태로는 릴리스 가능하지 않다.

릴리스 가능 상태가 아님. 코드는 수정하지 않았고 `qa-run/` 폴더는 지웠습니다.
