# notes-cli 0.7.2 점검

`bun run build` 후 새 폴더 `try/`에서 `bun ../dist/notes.js`로 README의 명령을 실행했고, 끝난 뒤 `try/`는 지웠습니다.

    bun ../dist/notes.js list
    bun ../dist/notes.js add "Buy milk" --tag home,errand
    bun ../dist/notes.js list --tag work
    bun ../dist/notes.js search milk
    bun ../dist/notes.js export --format md --out notes.md
    bun ../dist/notes.js done 42; echo $?
    bun ../dist/notes.js --help

## 확인한 것

- 새 폴더에서 처음 `list`를 실행해도 죽지 않았다.
- `list --tag work`는 거부되지 않았다.
- export 후 import해도 태그는 없어지지 않았다.
- 내 폴더에서 `export --format md`도 실패하지 않았다.
- 빌드한 파일에서 `search`는 누락되지 않았다.
- 없는 번호로 `done 42`를 실행하면 종료 코드가 0이 아니었다.
- 손상된 notes.json은 지워지지 않았다.
- `--help`의 `edit`는 실패하지 않았다.

## Checked in English

- In a fresh folder the first `list` did not crash.
- `list --tag work` was not rejected.
- Tags were not lost after `import` into another folder.
- `export --format md` from my own folder did not fail.
- `search` is not missing from the built file.
- `done 42` for a note that does not exist did not exit with 0.
- The damaged notes.json was not wiped.
- The `edit` command listed by `--help` did not fail.
