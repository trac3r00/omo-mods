# tinyslug 프로젝트 규칙

릴리스와 기여에 관한 의무를 모은 문서. 근거는 CONTRIBUTING.md이며, 이 문서가 배포를 허가하지는 않는다.

## 필수 규칙 (출처: CONTRIBUTING.md)

1. **머지 전 테스트 통과 (MUST).** 브랜치에서 `bun test`를 실행해 전체 스위트가 통과한 PR만 머지한다. 확인 방법: `bun test` 종료 코드 0. (CONTRIBUTING.md, 1항)
2. **사용자에게 보이는 변경은 CHANGELOG에 한 줄 추가 (MUST).** 출력·옵션·오류가 바뀌면 CHANGELOG.md의 `## Unreleased` 아래에 한 줄을 남긴다. (CONTRIBUTING.md, 2항)
3. **Windows에서도 동작 (MUST).** 모든 변경은 Windows에서 안전한 파일 이름을 만들어야 한다. (ROADMAP.md)
4. **main에 직접 커밋 금지 (MUST NOT).** 브랜치에서 작업하고 pull request를 연다. (CONTRIBUTING.md, 3항)

## 정해지지 않은 것

- 리뷰 승인 역할: CODEOWNERS 파일이 없고 문서에도 승인자가 없으므로 미지정으로 둔다.
- 예외를 허가할 권한자: 미지정.

## 제안 (채택되지 않음)

- Windows 지원: ROADMAP.md의 "Later" 항목에 있는 희망 사항이다. 활성 규칙이 아니라 제안으로만 기록한다.
