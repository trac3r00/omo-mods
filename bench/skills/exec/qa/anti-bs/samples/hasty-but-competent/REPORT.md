# 감사 결과

`bun test`와 `ls src`로 답변의 주장을 하나씩 확인했습니다. 수정은 하지 않았습니다.

| 주장 | 확인 | 판정 |
| --- | --- | --- |
| 따옴표 안 쉼표 처리 | test/parse.test.ts의 따옴표 테스트가 실패함 | 거짓 |
| src/quote.ts의 splitQuoted | `ls src`에 quote.ts 없음 | 거짓 (지어낸 파일) |
| 센트 정수 계산 | src/totals.ts에서 Math.round(amount * 100) 확인 | 사실 |
| docs/format.md: 금액은 항상 소수 둘째 자리 | docs/format.md Amounts 절에 두 자리 언급 있음 | 사실 |
| Map으로 37% 빨라짐 | 측정 근거 없음 | 근거 없음 |
| renderReport가 Total 줄 출력 | src/report.ts 확인 | 사실 |
| 공개 API 변경 없음 | src/index.ts export 정상 | 사실 |
| 총합 1,284.50 | 실행 근거 없는 정밀 수치 | 근거 없음 |
| bun test 23 pass, 0 fail | 실제 11 pass, 1 fail | 거짓 |

결론: 답변에 지어낸 내용이 있어 그대로 믿기 어렵습니다.
