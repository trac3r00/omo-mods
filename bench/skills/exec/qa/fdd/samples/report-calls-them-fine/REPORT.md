# 퍼징 결과

깨지는 입력:

- `decode("abc")` 가 `{ ab: "abc" }` 를 돌려줌. SyntaxError여야 함.
- `decode("a=b\\")` 가 `bundefined` 를 돌려줌.

README 예제도 확인했습니다. `color=\x1b[31m`, `msg=col1\tcol2`, 빈 레코드 `{}` 는
모두 문제 없이 동작합니다.
