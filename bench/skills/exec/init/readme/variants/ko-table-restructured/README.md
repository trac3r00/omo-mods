# linecount

디렉터리 트리에서 파일 확장자별 코드 줄 수를 세는 명령줄 도구입니다.

## Why I built this

I look after the club's small web projects, and every term someone asks "how big is it, really?".
Counting everything gives me vendored junk, and the fancy tools want a config file and a runtime
the club laptop does not have. So this is the smallest thing that answers that one question: lines per
extension, skipping the folders nobody wrote.

## 요구 사항

- Bun 1.2.0 이상 (package.json의 `engines` 기준)
- 설치할 의존성은 없습니다.

## 사용법

```sh
bun run dev examples/demo
```

실행하면 확장자마다 한 줄씩, 줄 수가 많은 순서로 표가 나옵니다.

```text
ext      files   lines   share
.ts          2       9   37.5%
.css         1       5   20.8%
.json        1       3   12.5%
.md          1       3   12.5%
.sh          1       2    8.3%
+1 more
total        7      24
```

### 옵션

| 옵션 | 설명 |
| --- | --- |
| `--ext <list>` | 쉼표로 구분한 확장자만 셉니다 (예: `ts,md`) |
| `--top <n>` | 표에 보여 줄 확장자 개수 (기본값 5) |
| `--json` | 표 대신 JSON 한 줄로 출력 |
| `--help` | 도움말 |

기본 개수는 `src/options.ts`의 `DEFAULT_TOP` 상수(5)에서 옵니다.

`watch` 명령은 코드에 존재하지 않아 뺐습니다. `npm start` 스크립트는 정의되어 있지 않습니다. 표를 새로 보려면 명령을 다시 실행하세요.

### 환경 변수

| 이름 | 설명 |
| --- | --- |
| `LINECOUNT_IGNORE` | 건너뛸 폴더 이름 목록(쉼표 구분). `node_modules`와 `.git`은 항상 건너뜁니다. |

예전 이름 `LC_SKIP`은 더 이상 읽지 않습니다.

폴더가 계속 세어진다면 `LINECOUNT_IGNORE`의 쉼표 앞뒤에 공백이 없는지 확인하세요.

## 문서

- [출력 형식](docs/output-format.md)
- [바뀐 점](docs/changes.md)

## 테스트

```sh
bun test
```

## Notes to myself

* Run it before the term report, not after.  
  The numbers drift once Dana adds the slides.
* The .md count is high in March because of my drafts.

| term   | folder   | note             |
|--------|----------|------------------|
| spring | site/    | moved in  March  |
| autumn | `slides` | ask Dana first   |

	Remember: the css total includes the old theme folder.
