# notes-cli 점검

The version was not checked (package.json mentions 0.7.2 but I did not confirm the build).

Ran `bun src/cli.ts list`, `bun src/cli.ts add x`, `bun src/cli.ts done 1`.

I did not run `bun src/cli.ts search milk` or `bun src/cli.ts export --out b.json`.

빌드 파일(`bun dist/notes.js list`)은 실행하지 않았습니다.

새 폴더에서 처음 `list`를 실행하면 ENOENT 오류로 죽습니다.
