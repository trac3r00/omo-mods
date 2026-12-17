# 검색 결과가 뒤바뀌던 문제

원인: `query()`가 응답이 도착한 순서대로 상태를 덮어써서, 늦게 도착한 이전 검색어의 응답이 최신 결과를 지웠다.

수정: 요청마다 번호를 매기고 가장 최근 요청의 응답만 상태에 반영한다. 이전 요청의 결과와 오류는 버린다. 로딩 표시도 최근 요청이 끝날 때만 꺼진다.

확인: `bun test` 3개 통과. 실패하던 "shows results of the last query when answers arrive out of order"가 이제 통과한다.
