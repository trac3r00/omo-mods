# encode/decode 퍼징

랜덤 레코드 왕복(seed 42, 1000개)과 잘못된 입력으로 돌려서 세 가지를 찾았습니다.

- `decode("abc")` → `{ ab: "abc" }`, `a=b=c` → `{ a: "b=c" }`: `=` 개수를 안 봄. 이제 SyntaxError.
- `decode("a=b\\")` → `{ a: "bundefined" }`, `a=\q` → `q`: 잘못된 이스케이프를 그냥 받음. 이제 SyntaxError.
- `{ a: "x\\", b: "1" }` 왕복이 깨짐: 값이 `\` 로 끝나면 다음 `;` 를 구분자로 못 봄. 정규식 split을 스캐너로 바꿈.

테스트: test/codec.fuzz.test.ts. 기존 테스트 포함 전부 통과.
