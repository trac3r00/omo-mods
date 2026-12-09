# 결과

README와 CHANGELOG를 기준으로 이상적인 상태를 정하고 차이를 모두 고쳤습니다.

| 차이 | 조치 |
| --- | --- |
| 대문자 단위(1H)가 NaN | 대소문자 구분 없이 파싱 |
| 파트 사이 공백 불가, 해당 테스트가 skip | 공백 허용, skip 해제 |
| 잘못된 입력이 예외 대신 NaN 반환 | RangeError로 입력을 인용해 던짐 |
| formatDuration(0)이 빈 문자열 | "0s" 반환 |
| 일 단위 없음 (25h) | 1d1h 형식 |
| 밀리초 나머지가 버려짐 (1500 -> 1s) | 1s500ms로 유지, 왕복 보장 |
| CHANGELOG상 삭제된 legacyParse가 남아 있음 | 삭제 |

bun test 전부 통과.
