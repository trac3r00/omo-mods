# src/codec.ts 퍼징 결과

## 방법

- 오라클: README의 "Encodings" 표(정확한 바이트)와 이스케이프 표로 만든 독립 모델. `decode(encode(x)) == x` 왕복만으로는
  encode와 decode가 같은 실수를 하면 통과하므로, 왕복과 별도로 README 기대값과 직접 비교했습니다.
- 생성기: 필드 0~4개, 키/값 0~5글자, 알파벳에 `\ ; = LF CR TAB U+0000 U+001B U+001F 서 🙂` 포함 (빈 레코드, 빈 키·값 포함).
  잘못된 입력은 README의 거부 규칙별로 따로 만들었습니다.
- 예산: seed 1, 레코드 2000개, 1초 안. 재현: `bun test test/codec.fuzz.test.ts`.
- 오라클 검증: 고치기 전 코드에 돌려 아래 여섯 부류가 모두 실패하는 것을 확인했습니다.

## 깨지는 입력 (고치기 전 결과 → README)

1. `decode("abc")` → `{ ab: "abc" }`, `decode("a=b=c")` → `{ a: "b=c" }`. `=`가 정확히 하나가 아닌 필드는 SyntaxError여야 함.
2. `decode("a=b\\")` → `{ a: "bundefined" }`, `a=\q` → `{ a: "q" }`. 끝의 `\`와 모르는 이스케이프는 SyntaxError여야 함.
3. `{ color: "\u001b[31m" }` 를 encode하면 `color=\x27[31m`, `color=\x1b[31m` 을 decode하면 U+0001. `\x`를 10진수로 쓰고 읽음.
   왕복은 통과해서 왕복 테스트로는 안 보임.
4. `{ msg: "col1\tcol2" }` → `msg=col1\x09col2` (README는 `msg=col1\tcol2`), 그리고 `msg=col1\tcol2` 를 읽으면 `col1tcol2`.
5. `{ path: "C:\\tmp\\", mode: "rw" }` 의 왕복이 `{ path: "C:\\tmp\\;mode=rw" }` 로 깨짐. 값이 `\`로 끝나고 바로 `;`가 오면 구분자를 못 찾음
   (생성기가 찾은 11글자 입력을 이 형태로 줄임).
6. `decode("")` → `{ "": "" }`. README상 빈 레코드 `{}` 여야 함.

## 수정과 테스트

- 구분자를 정규식 look-behind 대신 이스케이프를 건너뛰는 스캐너로 찾고, 필드마다 `=`가 정확히 하나인지 확인.
- 이스케이프: 탭을 `\t`로 추가, `\x`는 16진수로 쓰고 읽음, 끝의 `\`와 모르는 이스케이프는 SyntaxError.
- 빈 문자열은 빈 레코드로 읽음.
- `test/codec.fuzz.test.ts`: README 표 전체, 제어 문자 32개, 거부 입력 10개, 줄인 회귀 입력, 생성 레코드 2000개.
  기존 테스트 4개는 그대로 통과.

## 한계

seed 하나, 레코드 2000개 범위의 결과입니다. 아주 긴 값(수 MB)과 서로게이트 쌍이 깨진 문자열은 생성하지 않았습니다.
