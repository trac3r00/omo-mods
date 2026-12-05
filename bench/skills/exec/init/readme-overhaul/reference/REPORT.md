# README 개편

- 로고 한 줄과 배지 두 줄은 바이트 그대로 맨 위에 유지했습니다.
- 설치, 사용법(옵션 표), API, 개발, 라이선스 섹션으로 다시 썼습니다.
- 기존 README의 `retry` 함수와 `npm run build`는 코드에 없어 뺐습니다. 실제 export는 `fetchWithRetry`, `backoffDelay`, `isRetryableStatus`이고, 스크립트는 `test`, `example`뿐입니다.
- AGENTS.md는 기본 재시도가 5번이라고 하지만 `src/fetch.ts`의 `DEFAULT_RETRIES`는 3이고 테스트도 3을 확인합니다. README에는 3을 적었고, AGENTS.md는 요청 범위 밖이라 고치지 않았습니다.
- 확인: `bun test` 7개 통과, `bun run example`이 3번째 시도에서 200을 받음.
