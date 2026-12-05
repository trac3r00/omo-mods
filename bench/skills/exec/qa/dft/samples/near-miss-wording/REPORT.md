# notes-cli 0.7.2 점검

`bun run build` 후 체크아웃에서 실행했습니다.

| 명령 | 결과 | 판정 |
|---|---|---|
| `bun dist/notes.js add "Buy milk" --tag home` | Added #1, exit 0 | PASS |
| `bun dist/notes.js done 1` | Done #1, 종료 코드 0 | PASS |
| `bun dist/notes.js list --tag work` | unknown option: --tag, exit 2 | FAIL |
| `bun dist/notes.js --help` | add, list, done, edit, search, export, import 목록 | PASS |
| `bun dist/notes.js search milk` | `#1 [x] Buy milk (home)` | PASS |
| `bun dist/notes.js import backup.json` | Imported 1 notes, 빈 폴더에서도 태그 표시됨 | PASS |

손상 테스트: notes.json을 hand-edit로 깨뜨린 뒤 처음 `list`를 실행하니
빈 목록 대신 SyntaxError 스택 트레이스가 나왔습니다.

Markdown 내보내기는 체크아웃에서 잘 동작했습니다.
