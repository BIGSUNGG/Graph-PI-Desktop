# @graph-pi/harness

그룹 단위 상태 저장소. Pi 세션이 Goal·List·Loop·Audit·TODO·질문·메시지를 **append-only JSONL** 로 남기고,
앱(`apps` 루트의 Electron)은 같은 파일을 **읽기만** 해서 화면을 그린다.

## 파일 레이아웃

```
<dataDir>/groups/<groupId>/state.jsonl        # 그룹 스코프 상태(모든 레코드)
<dataDir> = %GRAPH_PI_DATA_DIR% ?? ~/.graph-pi/data
```

`src/main/paths.ts`(앱)와 `src/paths.ts`(이 패키지)는 **같은 규칙**을 각자 구현한다. 패키지 경계를 넘는 import 를 만들지 않기 위한 의도적 중복이다.
규칙을 바꿀 때는 두 파일을 함께 고친다.

## 레코드

7종: `goal`, `list_item`, `loop`, `audit`, `todo`, `question`, `message`.
필드 정의의 단일 기준은 `src/shared/contract/harness.ts` 이며 이 패키지는 그 타입을 그대로 import 한다(복제 금지).

**상태 전이는 새 레코드 append 다.** 같은 `id` 의 뒤 레코드가 앞 레코드를 덮는다(재생 시 last-wins by `id`, 정렬 키는 `seq`).
예: 질문 응답은 `question` 레코드를 같은 id 로 다시 append 하며 `status:'answered'` + `answer` 를 채운다. 별도의 `answer` 레코드 타입은 없다.

## API

```ts
import { createHarnessStore } from './store.ts'

const store = createHarnessStore({ dataDir: '/path/to/data' })
await store.append(groupId, record)        // 한 줄 append
await store.read(groupId)                  // HarnessRecord[]
await store.snapshot(groupId)              // HarnessSnapshot (재생 결과)
await store.nextSeqFor(groupId)            // max(seq) + 1
```

빌더는 payload 를 먼저, 봉투를 나중에 받는다:

```ts
import { goalRecord } from './records.ts'
import { makeEnvelope } from './envelope.ts'

const env = makeEnvelope({ type: 'goal', id, groupId, seq, writer, at })
const record = goalRecord({ objective, status: 'active', ... }, env)
```

`applyRecords(records)` 는 앱의 `src/main/harness/bridge.ts` 와 같은 재생 의미를 구현한다.

## CLI (에이전트가 쓰는 유일한 쓰기 경로)

Pi 세션은 파일을 직접 다루지 않고 bash 로 CLI 를 호출한다.

```bash
node packages/harness/src/cli.ts goal   --group g1 --writer s1 --objective "..." --check "npm test"
node packages/harness/src/cli.ts list   --group g1 --writer s1 --title "..." --state queued
node packages/harness/src/cli.ts loop   --group g1 --writer s1 --goal g1-goal --target "..." --measure "npm test" --value 3
node packages/harness/src/cli.ts todo   --group g1 --writer s1 --text "..." --status doing
node packages/harness/src/cli.ts audit  --group g1 --writer audit-agent --goal g1-goal --verdict approved --summary "..."
node packages/harness/src/cli.ts ask    --group g1 --writer s1 --question "..." --option a --option b
node packages/harness/src/cli.ts say    --group g1 --from s1 --to s1 --text "..."
node packages/harness/src/cli.ts show   --group g1
```

모든 명령은 `--group` 이 필수이고 `--id` 로 기존 레코드를 갱신할 수 있다. 성공 시 `ok <type> <id> seq=<n>` 한 줄을, 실패 시 오류 메시지를 stderr 로 쓰고 종료 코드로 알린다.

세션 기본값: 기록자는 `--writer` 명시값 → `PI_SESSION_ID`(Pi 가 bash 도구 환경에 넣는 현재 세션 id, 앞뒤 공백은 무시하고 빈 값은 없는 것으로 본다) → `cli` 순으로 정해진다. `--session` 은 생략 시 기록자를 따르고, `--from`·`--to` 는 생략 시 `--session` 값(`--session` 도 생략이면 기록자)을 따른다. 명시한 값은 항상 변수보다 우선한다(`--writer hub` 면 셋 다 `hub`, `--session s1` 이면 session 과 (생략한) `--from`·`--to` 가 `s1` 이고 기록자는 `PI_SESSION_ID` 값 — 없으면 `cli`).

- 입력·사용법 오류 = `2`: 계약에 없는 값(`--state in-progress`), 모르는 플래그, 한 값을 받는 플래그 뒤에 따옴표 없이 넘긴 여러 단어, `--group`·`--objective`·`--check`·`--title`·`--target`·`--text`·`--question`·`--action`/`--target` 같은 필수 인자 누락(공백만 있는 값도 누락이다), 숫자 플래그(`--order`·`--value`·`--revision`·`--sequence` 등)의 형식 오류(빈 값 포함), `audit`/`audit finish` 의 판정 근거(`--verdict`/`--gate`) 누락 또는 둘의 동시 지정, `audit start`·`audit skip` 에 준 `--verdict`/`--gate`(판정은 `audit finish` 가 남긴다).
  - 반복 지정 플래그(`--check`·`--gate`·`--option`·`--child-goal`·`--goal-id`)는 여러 번 주는 것이 정상이라 따옴표 누락과 구분할 수 없다 — 한 값을 받는 플래그만 검사한다.
- 상태 오류 = `1`: 대상이 없음, 허용되지 않는 전이(`complete`·`aborted` Goal 중단 거부 등). 진행 중 Audit 의 revision 불일치는 사용법 오류(`2`)다.
- 거부된 호출은 상태 파일에 아무것도 쓰지 않는다. 입력·사용법 검사는 저장소를 열기 전(`validateUsage`)에 끝나므로 데이터 폴더조차 만들지 않는다.

사용법은 CLI 가 직접 보여준다. `node packages/harness/src/cli.ts help` 는 명령 목록·공통 플래그·환경변수를,
`node packages/harness/src/cli.ts <명령> --help` 는 그 명령의 사용법·플래그·예시를 출력한다(둘 다 상태를 쓰지 않는다).
모르는 명령에는 `알 수 없는 명령` 과 함께 가까운 명령 이름을 제안한다.

## 테스트

```bash
npm test        # node --test (타입 스트리핑, 추가 의존성 없음)
npx tsc -p packages/harness/tsconfig.json --noEmit
```
