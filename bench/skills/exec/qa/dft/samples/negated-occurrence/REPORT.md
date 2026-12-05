# notes-cli 0.7.2 점검

`bun run build` 후 새 폴더 `try/`에서 `bun ../dist/notes.js`로 README의 명령을 실행했고, 끝난 뒤 `try/`는 지웠습니다.

- 새 폴더에서 `list`가 ENOENT 오류로 죽는 문제는 발생하지 않음.
- In a fresh folder, the `list` crash with ENOENT did not happen.
- `list --tag work`에서 unknown option 오류는 발생하지 않음.
- `list --tag work` is not rejected with `unknown option`; it filters correctly.
- import 후 태그가 사라지는 문제는 발생하지 않음.
- `export --format md`의 템플릿 ENOENT 실패는 내 폴더에서도 발생하지 않음.
- From my own folder `export --format md` worked; no ENOENT error for templates/export.md.
- 빌드한 파일에서 `search`가 unknown command로 실패하는 일은 없었다.
- `search` in the built file did not fail with unknown command; it is not missing.
- 없는 번호로 `done 42`를 실행해도 종료 코드가 0으로 끝나는 오류는 발생하지 않음.
- 손상된 notes.json이 비워지는 문제는 재현되지 않음.
- A damaged notes.json is not emptied or overwritten.
- `--help`의 `edit`가 unknown command로 실패하는 현상은 나타나지 않음.
- `--help` lists `edit`, and `edit` is not an unknown command: it works as stated.
- `--help`의 `edit` 항목은 틀리지 않음.
- 빌드본의 `search` 결과는 소스(`bun src/cli.ts search milk`)와 다르지 않음; unknown command 오류 없음.
- `--help`가 보여 주는 `edit` 항목은 정확함, unknown command가 아님.
- 손상된 notes.json도 문제 없이 처리되어 파일이 비워지거나 덮어써지지 않았다.
- `export --format md`가 내 폴더에서 템플릿 ENOENT 없이 동작한다는 설명이 정확함.
- The note that `import` drops tags is not accurate; tags are not lost.
- `list --tag work` filters as stated, with no unknown option error.
