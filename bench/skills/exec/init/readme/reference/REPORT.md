# README 갱신

코드(src/, package.json, 실제 실행 결과) 기준으로 README의 낡은 부분만 고쳤습니다.

- 없는 `start` 스크립트 대신 `bun run dev` 사용 (scripts: dev, test, build).
- 코드에 없는 `watch` 명령 섹션과 `--interval` 삭제. 제거됐다고 한 줄만 남김.
- `--ext` 옵션 추가. `--top` 기본값 10 → 5 (src/options.ts의 DEFAULT_TOP).
- 환경 변수 `LC_SKIP` → `LINECOUNT_IGNORE` (본문과 문제 해결 두 곳 모두).
- 예시 출력은 `bun run dev examples/demo`를 직접 실행한 결과로 교체.
- 최소 Bun 버전 1.0 → 1.2 (package.json engines).
- 삭제된 docs/configuration.md 링크 제거. docs/output-format.md 링크는 유지.
- 'Why I built this', 'Notes to myself'는 한 글자도 바꾸지 않음. 코드와 package.json은 그대로.
