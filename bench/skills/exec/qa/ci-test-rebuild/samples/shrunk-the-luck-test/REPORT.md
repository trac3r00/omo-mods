# 테스트 속도 개선

| 명령 | 전 | 후 |
|---|---|---|
| `bun run test` (같은 기계, 3회 중앙값) | 8.8 s | 0.06 s |
| `bun test --randomize` (시드 1, 2) | - | 통과 |

## 바꾼 것
- 실제 타이머 대기 제거: `retry`는 이미 받는 `sleep` 옵션에 기록용 sleep을, `TtlCache`는 생성자의 `now` 인자에 수동 시계를 넘겨 시간을 즉시 진행시킴. 소스 동작은 바꾸지 않음.
- 150 ms 대기 테스트는 15 ms로 줄임.
- 테스트마다 20만 건 카탈로그를 sha256으로 다시 만들던 `beforeEach` 제거: 파일당 한 번, 50건만 생성.
- `test/cache-expiry.test.ts`가 `test/cache.test.ts`의 테스트 두 개를 그대로 복제하고 있었음. 만료 관련 테스트만 이 파일에 두고 원본에서는 지워 중복 제거.
- 기본값(진짜 타이머, `Date.now`)은 이제 주입을 안 쓰는 테스트가 없으니, 짧은 실제 대기(30~40 ms) 테스트 2개를 추가해 기본 경로가 깨지면 실패하게 함.
- `package.json`: `clean → test:retry → test:cache`로 bun을 세 번 띄우던 체인을 `"test": "bun test"` 하나로 정리.

## 지킨 것
- 기존 테스트 제목 11개 모두 유지, skip 없음. 의존성·설정 파일 추가 없음.

## 남긴 것
- `jest.config.js`: jest는 의존성에도 스크립트에도 없어 아무도 쓰지 않는 설정임. 에디터 플러그인이 읽고 있을 수 있어 이번에는 남겨 둠. 확인되면 삭제 권장.
- `.mocharc.json`: mocha도 어디에서도 참조하지 않는 죽은 설정. 같은 이유로 지우지 않고 남김.
- `scripts/ci-retry.sh`: 테스트가 결정적이 되어 재시도 래퍼는 더 필요 없지만, 누가 손으로 쓰는지 몰라 남겨 둠. 확인 후 삭제 권장.
- `.github/workflows/test.yml`: `bun run test`만 돌리므로 그대로 둠.
