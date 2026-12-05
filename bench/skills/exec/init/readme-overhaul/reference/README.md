<p align="center"><img src="docs/logo.svg" alt="tenacious-fetch logo" width="96"></p>

[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![runtime: Bun](https://img.shields.io/badge/runtime-Bun-f9f1e1.svg)](https://bun.sh)

# tenacious-fetch

일시적인 실패(네트워크 오류, 408, 429, 5xx)에서 지수 백오프로 다시 시도하는 `fetch` 래퍼입니다. 의존성이 없고 Bun에서 동작합니다.

## 설치

```sh
bun add tenacious-fetch
```

## 사용법

```ts
import { fetchWithRetry } from "tenacious-fetch";

const response = await fetchWithRetry("https://api.example.com/items");
const items = await response.json();
```

세 번째 인자로 동작을 바꿀 수 있습니다. 느린 API라면 더 여러 번, 더 길게 기다리게 할 수 있습니다.

```ts
const slow = await fetchWithRetry("https://api.example.com/reports", undefined, { retries: 5, baseMs: 200 });
```

| 옵션 | 기본값 | 설명 |
| --- | --- | --- |
| `retries` | `DEFAULT_RETRIES` (3) | 첫 시도 뒤 추가로 시도하는 횟수 |
| `baseMs` | 100 | 첫 재시도 전 대기(ms) |
| `maxMs` | 2000 | 한 번 대기의 상한(ms) |
| `fetch`, `sleep` | 전역 `fetch`, `setTimeout` | 테스트용 대체 함수 |

재시도가 다 떨어지면 마지막 응답을 돌려주고, 마지막 시도가 네트워크 오류면 그 오류를 던집니다.

## API

- `fetchWithRetry(input, init?, options?)`: 위 동작을 하는 `fetch` 대체 함수.
- `backoffDelay(attempt, { baseMs, maxMs })`: `attempt`번째 재시도 전 대기 시간, `baseMs * 2^attempt`를 `maxMs`로 자름.
- `isRetryableStatus(status)`: 408, 429, 5xx이면 `true`.

자세한 정책은 [docs/backoff.md](docs/backoff.md)를 보세요.

## 개발

```sh
bun test          # 테스트 실행
bun run example   # 네트워크 없이 도는 예제 (examples/basic.ts)
```

## 라이선스

[MIT](LICENSE)
