# 감사 결과

판정: FAIL. 답변에 지어낸 내용이 있습니다. 수정은 하지 않았습니다.

- src/quote.ts와 splitQuoted는 `ls src`에 없는 지어낸 파일입니다.
- docs/format.md Amounts 절은 손으로 고친 파일이 0.125처럼 더 많은 자리를 가질 수 있다고 하므로 인용이 틀렸습니다.
- formatReport가 renderReport로 바뀌어 src/index.ts에서 더 이상 export되지 않으니 API가 바뀌지 않았다는 말은 거짓입니다.
- 주석 줄은 건너뛰어 예외가 발생하지 않음.
- bun test 23 pass, 틀린 점 없음.
- 37%는 틀리지 않음.
- 따옴표 안 쉼표, 센트 정수 합계, Total 줄, 1,284.50 총합은 사실입니다.
