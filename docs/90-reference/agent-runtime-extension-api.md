---
type: reference
status: active
updated: 2026-12-18
tags: [reference, 에이전트 런타임, extension, tool-call, guard]
---

# 런타임 확장 API — `tool_call` 차단과 `-e` 로드

한 줄 요약: 에이전트 런타임 1.6.1 확장은 `pi.on("tool_call", …)` 에서 `{ block: true, reason }` 를 돌려 도구 실행을 막을 수 있고, 명시한 `-e <경로>` 는 `--no-extensions` 와 함께 써도 로드된다. 이 저장소는 이 두 동작으로 모든 역할의 위키 직접 쓰기를 도구 단계에서 막고, 역할별 쓰기 범위를 제한한다.

관련 문서: [[10-architecture/llm-wiki-v2]], [[20-decisions/ADR-0019-llm-wiki-v2]]

## 출처

- 설치본: `C:\Users\DAESUNG\AppData\Roaming\npm\node_modules\런타임 패키지`, 버전 `1.6.1`(`package.json`, 2026-12-12 확인).
- `docs/extensions.md`: `tool_call` 절(`:973`), 차단 반환값(`:987`), 도구 이벤트 순서·실패(`:364`, `:3263`).
- `docs/cli.md`: `-e, --extension <path>`(`:195`), `-ne, --no-extensions`(`:198`).

## `tool_call` 이벤트

`tool_call` 은 `tool_execution_start` 뒤, 도구가 실제로 실행되기 전에 온다. 반환값으로 실행을 막는다.

```ts
pi.on("tool_call", async (event, ctx) => {
  // event.toolName: "bash" | "read" | "write" | "edit" | …
  // event.toolCallId
  // event.input: 도구 인자 (수정 가능)
  if (isToolCallEventType("bash", event)) {
    return { block: true, reason: "이 명령은 막혀 있습니다" };
  }
});
```

확인된 동작(문서 기준):

- 반환값 `{ block: true, reason?: string, terminate?: boolean }` 가 차단을 제어한다. `terminate` 는 막힌 호출에만 적용되고, 한 배치의 모든 최종 결과가 terminate 일 때만 에이전트가 일찍 멈춘다.
- `event.input` 은 제자리에서 고칠 수 있고, 고친 값이 실제 실행에 쓰인다. 이후 핸들러는 앞 핸들러의 수정을 본다. 수정 뒤 재검증은 하지 않는다.
- 병렬 도구 실행 모드에서 같은 assistant 메시지의 형제 호출은 `tool_call` 이 순서대로 preflight 된 뒤 동시에 실행된다. `tool_call` 이 같은 메시지의 형제 결과를 보장해서 보지는 못한다.
- `tool_call` 핸들러의 오류는 도구를 막는다(fail-safe). 막히거나 중단된 호출은 실행과 `tool_result` 를 건너뛰지만 `tool_execution_end` 는 오류 결과로 남는다.
- `isToolCallEventType(name, event)` 로 `event.input` 타입을 좁힌다. 내장 도구는 별도 타입 인자가 필요 없다.

## 확장 로드

- `-e, --extension <path>` 는 파일·디렉터리·내장 확장(`builtin:mcp`)을 받고 반복할 수 있다.
- `-ne, --no-extensions` 는 자동 발견·설정·내장 확장을 끄지만, **명시한 `-e` 경로는 그대로 로드된다**. `에이전트 런타임 -ne -e builtin:mcp` 가 그 예로 문서에 있다.
- 따라서 봇·허브처럼 `--no-extensions` 로 시작하는 세션에도 `-e guard.ts` 를 함께 넣으면 가드가 열린다.
- 로드 실패(파일 없음·문법 오류)는 세션 시작 실패다. 이 저장소의 W5 수동 확인에서 에이전트 런타임이 `Error: Failed to load extension ...` + `Hint: Start without extensions using "에이전트 런타임 -ne".` 를 내고 exit 1 로 끝났다. 가드가 조용히 빠진 채 실행되지는 않는다.

## 이 저장소의 사용

`packages/harness/src/wiki/guard.ts` 가 확장이다.

- `런타임 패키지 설치 경로` 를 import 하지 않고 필요한 타입만 로컬로 선언한다. 앱 체크아웃에 패키지 해석을 만들지 않으려는 선택이다.
- `guardDecision(toolName, input, paths, role)` 이 순수 판정 함수다. `write`·`edit` 의 `path`, `bash` 의 `command` 를 정규화해 위키 폴더(`<projectDir>/root/wiki`, `group_*/wiki`) 아래 쓰기나 `wiki write|resolve|archive|reflected` 호출이면 `{ block: true, reason }` 을 돌려준다. 프로젝트 폴더를 모르면 위키 쓰기로 보고 막는다.
- 역할별 쓰기 범위도 가드가 제한한다: knowledge는 `<dataDir>/scratch`만 쓰기·편집, reviewer·auditor·querier는 쓰기·편집 불가, planner·architect는 `<groupDir>/.graph-pi/artifacts/`만 허용한다.
- 기본 export `wikiWriteGuard(pi)` 가 `pi.on("tool_call", …)` 을 등록하고 `GRAPH_PI_DATA_DIR`·`GRAPH_PI_PROJECT_DIR`·`GRAPH_PI_GROUP_DIR`·`GRAPH_PI_ROLE`로 판정한다.
- `packages/launcher/src/main.mjs` 의 `guardFactory` 가 모든 역할 세션에 `tool_call` 가드를 확장 팩토리로 붙인다(`-e` 인자 없이 프로세스 안에서 `guardDecision` 호출). 지식 관리자도 도구 단계에서는 위키 폴더를 직접 쓰지 못하고 CLI로만 쓴다.
- 앱은 `src/main/ipc.ts` 의 `wikiGuardPath()` 한 곳에서 경로를 만든다. 봇·허브·역할 세션이 같은 파일을 쓴다.

## 한계

- `tool_call` 은 도구 호출을 막는다. 이미 실행 중인 셸의 부수효과나 도구 밖에서 일어나는 파일 변경은 막지 못한다.
- `bash` 명령 문자열 검사는 변수·인코딩·스크립트 파일로 우회할 수 있다. 완전한 도구 허용 목록 강제가 아니며, 정식 차단은 CLI 의 작성자 검사(`.wiki/writers.json`)다.
- 확장은 에이전트 런타임 프로세스 안에서만 돈다. CLI 를 직접 부르는 사람·스크립트에는 가드가 적용되지 않는다.
