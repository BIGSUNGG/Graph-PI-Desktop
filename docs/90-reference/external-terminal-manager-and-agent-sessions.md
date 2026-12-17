---
type: reference
status: active
updated: 2026-12-18
tags: [external-terminal-tool, 에이전트 런타임, cli]
---

# 외부 터미널 관리 도구 CLI와 에이전트 세션 자료

한 줄 요약: 외부 터미널 관리 도구 1.4.259 CLI의 JSON 계약과 에이전트 세션 파일(포맷 v3) 구조를 2026-11-17에 직접 실행·표본 확인한 기록이다.

관련 문서: [[ADR-0001-standalone-ade-over-external-terminal-manager-plugin]], [[ADR-0002-agent-session-jsonl-data-source]], [[SPEC-ade]]

## 확인 대상과 방법

| 항목 | 값 | 확인 방법 |
| --- | --- | --- |
| 외부 터미널 관리 도구 설치 버전(JSON 계약 조사 당시) | 1.4.259 | 외부 터미널 관리 도구의 `agent-context --json` |
| 외부 터미널 관리 도구 설치 버전(2026-12-07 재확인) | 1.4.291 | 외부 터미널 관리 도구의 `--version` 을 2026-12-07 에 직접 실행(출력 `1.4.291`). 아래 `worktree rm --force` 도움말도 이 버전이다 |
| CLI 스키마 | `schemaVersion: 1`, `commandCount: 334` | 위와 같음 |
| 에이전트 세션 포맷 | `version: 3` (세션 헤더 필드) | 세션 JSONL 헤더 확인 |
| 조사일 | 2026-11-17 | - |

## CLI 공통 계약

- 모든 명령이 `--json` 을 받는다.
- 성공: `{"ok":true,"result":{...}}`
- 실패: `{"ok":false,"error":{"code":"...","message":"...","data":{...}}}` — 예: `run_required` (오케스트레이션 Run 미바인딩)
- 프로세스 종료 코드와 `ok` 를 함께 확인해야 한다. 실패 시에도 종료 코드가 0인 경우가 있어 `ok` 를 신뢰한다.

## 이 프로젝트가 쓰는 명령

| 목적 | 명령 | 실측 결과 |
| --- | --- | --- |
| 프로젝트 목록 | 외부 터미널 관리 도구의 `project list --json` | `projects[]` (`id`, `displayName`, `kind`, `sourceRepoIds`, `createdAt`, `updatedAt`, `badgeColor`는 80개 모두, `repoIcon`·`providerIdentity`·`gitRemoteIdentity` 는 11개에만; 2026-12-07 외부 터미널 관리 도구 1.4.291 실측). 경로·저장소를 숨겼는지는 없다 |
| 저장소 목록 | 외부 터미널 관리 도구의 `repo list --json` | `repos[]` (`id`, `path`, `displayName`, `kind`, `addedAt`, 숨긴 저장소에만 `hiddenAt`(epoch ms 숫자); 2026-12-07 외부 터미널 관리 도구 1.4.291 실측) |
| 저장소 등록 | 외부 터미널 관리 도구의 `repo add --path <path> [--kind git\|folder]` | 등록 성공 |
| 저장소 숨김 | 외부 터미널 관리 도구의 `repo hide` / 외부 터미널 관리 도구의 `repo unhide` | 사용 가능 |
| 워크트리 목록 | 외부 터미널 관리 도구의 `worktree list [--repo <sel>] [--limit <n>] --json` | `worktrees[]` (`id`, `branch`, `baseRef`, `repoId`, `path`), `totalCount`, `truncated`. **`--limit` 없이는 200행에서 잘린다**(실측 2026-12-08: 217개 중 200행, `truncated=true`; `--limit 5000` 은 217행 `truncated=false`). 앱은 `--limit 5000` 으로 부른다. |
| 워크트리 생성 | 외부 터미널 관리 도구의 `worktree create --name <n> --repo <sel> [--agent <id>] [--prompt] [--model] [--base-branch] [--parent-worktree]` | 사용 가능 (실행은 미검증) |
| 워크트리 삭제 | 외부 터미널 관리 도구의 `worktree rm --worktree <sel> [--force] [--delete-branch]` | 사용 가능 (실행은 미검증) |
| 워크트리 메타 | 외부 터미널 관리 도구의 `worktree set`, `worktree show`, `worktree activate` | 사용 가능 |
| 에이전트 실행 | 외부 터미널 관리 도구의 `agent launch --agent <id> [--worktree] [--prompt] [--model] [--effort] [--surface chat\|terminal] [--focus]` | 사용 가능. 에이전트 런타임 지정 실검증 완료(2026-11-22, 터미널 세션 생성) |
| 터미널 생성 | 외부 터미널 관리 도구의 `terminal create [--worktree] [--command] [--shell] [--title]` | 사용 가능 |
| 터미널 읽기 | 외부 터미널 관리 도구의 `terminal read [--terminal] [--cursor] [--limit] [--screen]` | 사용 가능. `--json` 응답은 `result.terminal = { handle, status: 'running', tail: string[], truncated, source: 'screen', … }` 이고 화면 줄이 `tail` **배열**로 온다(2026-12-13 확인). 닫힌 터미널은 오류가 아니라 성공이며 `status: "exited"`, `tail: []` 로 온다(2026-12-13 실측, `close` 뒤 30초가 지나도 같다). 모르는 핸들은 종료 코드 1·`terminal_handle_stale` 이다. 앱은 `tail` 을 줄바꿈으로 이어 `output` 으로 쓰고, 그 끝이 에이전트 런타임 입력창인지 `isPiScreen` 으로 본다([[10-architecture/projects-and-bots#대화 화면 전송 (`pi:send`)]]). |
| 터미널 입력 | 외부 터미널 관리 도구의 `terminal send [--terminal] [--text] [--enter] [--interrupt] [--wait-submit <s>]` | 사용 가능. 닫힌 핸들에 보내면 종료 코드 1·`terminal_not_writable` 이다(2026-12-13 실측). |
| 터미널 대기 | 외부 터미널 관리 도구의 `terminal wait --for exit\|tui-idle [--timeout-ms]` | 사용 가능 |
| 터미널 닫기 | 외부 터미널 관리 도구의 `terminal close --terminal <handle> [--tab]` | 실측 2026-12-08: 끝났거나 이미 닫은 핸들을 그냥 닫으면 종료 코드 0·`ok:true`·`ptyKilled:true`. 발급된 적 없거나 stale 인 핸들, 없어진 탭에 `--tab` 을 주면 종료 코드 1·`terminal_handle_stale`. 시나리오 정리는 후자를 '이미 닫힘'(`gone`)으로 세고 실패로 보지 않는다. |
| 오케스트레이션 Run | 외부 터미널 관리 도구의 `orchestration run-list --json`, `run-show --id <id>` | run 4건 반환 |
| 오케스트레이션 작업 | 외부 터미널 관리 도구의 `orchestration task-list --run <id> --brief --json` | `{tasks:[{id,status,title}],runId}` |
| 오케스트레이션 워커 | 외부 터미널 관리 도구의 `orchestration worker-list --json` | `workers[]` (`dispatchId`, `taskId`, `state`, `outcome`, `liveness`, `terminal`, `terminalState`, `workspace`, `attention`) |
| 워커 출력 | 외부 터미널 관리 도구의 `orchestration worker-read --dispatch <id> [--source auto\|transcript\|terminal]` | 사용 가능 |

### 주의점 (실측)

- `task-list` 와 `gate-list` 는 Run 바인딩이 없으면 `run_required` 오류를 낸다. `--run <run_id>` 를 명시해야 한다.
- `agent launch --help` 는 `--agent` 허용 값을 나열하지 않는다. 예시는 `codex`, `claude` 뿐이다. 2026-11-22에 외부 터미널 관리 도구의 `agent launch --agent 에이전트 런타임 --worktree path:C:/Projects/Graph-PI-Desktop --json` 을 실행해 `ok:true`, `outcome.kind:"terminal"`, `receipt.reason:"user_default"` 를 확인했고 세션 JSONL이 생겼다. 따라서 에이전트 런타임은 유효한 에이전트 id이고 기본 설정에서 터미널 표면으로 뜼다. 채팅 표면 가능 여부는 확인하지 않았다.
- `--surface chat` 은 에이전트가 채팅을 지원하지 않으면 터미널로 대체된다. 대체 여부는 `outcome.kind`, `receipt.detail` 로 알려준다.
- `worktree rm` 은 `--force` 가 없으면 미커밋 변경을 지우지 않는 쪽이다. 2026-12-07 외부 터미널 관리 도구 1.4.291 에서 외부 터미널 관리 도구의 `worktree rm --help` 를 읽었다: `--force  Remove anyway: discards uncommitted and untracked files and unpushed submodule work, deletes a folder Git no longer tracks, and skips proof that terminals and agent sessions stopped; does not force branch deletion`. 앱은 호출자가 명시할 때만 `--force` 를 넘긴다(이전 외부 연동 모듈 `worktrees.ts:68-74`). 같은 날 작업 지시서에 코디네이터가 실측한 것으로 기록된 `git worktree remove ../wt` 는 미커밋·추적하지 않는 파일이 있으면 `fatal: '../wt' contains modified or untracked files, use --force to delete it`(종료 코드 128)로 거부한다. [미실측] 외부 터미널 관리 도구가 `--force` 없이 변경이 있는 워크트리를 지울 때 내는 거부 문구·종료 코드는 직접 실행해 보지 않았다.
- 2026-12-07 외부 터미널 관리 도구 1.4.291 에서 `repo list` 는 83개 중 69개가 `hiddenAt` 을 가졌고(보이는 저장소에는 키가 없다), `project list` 80개 중 66개는 `sourceRepoIds` 가 모두 숨긴 저장소, 3개(`ck-darkness`·`ck-darkness-service`·`ck-darkness-contract`)는 숨긴 저장소와 보이는 저장소를 함께 가졌다. 응답은 `C:/tmp/gpd-list/ux14-repos.json`·`ux14-projects.json`(저장소 밖). `hiddenAt` 의 `null`·`0` 은 [미실측]이라 앱은 둘 다 보이는 것으로 읽는다(`hiddenAt` 이 없을 때와 같다). 앱의 사용은 [[30-specs/SPEC-ade]] §6 3항.
- 외부 터미널 관리 도구 CLI는 이벤트 푸시를 제공하지 않는다. 상태 변화는 폴링으로만 관찰된다.

## 에이전트 세션 파일

- 경로: `C:\Users\DAESUNG\.pi\agent\sessions\<프로젝트-slug>\<ISO시각>_<sessionId>.jsonl`
- slug 예: `--C--Projects-ck-darkness--` (cwd 경로를 변형한 폴더명)
- 조사일 기준 로컬 파일 수: 2,272개
- 형식: 줄 단위 JSON. 첫 줄은 세션 헤더이며 이후 레코드가 이어진다.

### 세션 헤더

```json
{"type":"session","version":3,"id":"01a1df2f-...","timestamp":"2026-11-15T12:30:09.354Z","cwd":"C:\\Projects\\ck-darkness"}
```

- `parentSession` 필드가 있으면 부모 세션 파일 경로를 담는다(포크·분기 세션에서 확인).
- `id` 는 파일명 접미사와 같다. 외부 터미널 관리 도구도 파일명에서 세션 ID를 뽑아 쓴다(`src/main/ai-vault/parsing/session-scanner-accumulator` 의 `sessionIdFromFileName`).

### 레코드 타입 (표본 1,313줄)

| type | 건수 | 내용 |
| --- | --- | --- |
| `session` | 1 | 헤더 |
| `model_change` | 1 | `provider`, `modelId` |
| `thinking_level_change` | 1 | `thinkingLevel` |
| `message` | 1,291 | `message.role` = `system` 1 / `user` 3 / `assistant` 622 / `toolResult` 665 |
| `custom_message` | 14 | 확장이 넣은 메시지 |
| `custom` | 3 | 확장 상태(예: `plannotator`) |
| `compaction` | 2 | 압축 이벤트 |

- `toolResult` 가 남으므로 도구 호출과 결과를 파싱만으로 복원할 수 있다.
- 공개 계약 문서는 없다. 새 `type` 이 추가될 수 있으므로 모르는 타입은 무시하는 처리가 필요하다.

## 외부 터미널 관리 도구 플러그인 호스트 API 제약 (경로 선택의 근거)

- 설치 버전 1.4.259는 호스트 API major 1을 노출하며 minor 1.9까지 제공한다.
- 대화 내용을 읽는 메서드가 없다. `agent.listSessions` 는 제목·에이전트·워크스페이스·브랜치·시각·메시지 수·토큰 수만 주고 "대화 내용과 파일 경로는 주지 않는다"고 명시한다.
- 플러그인 패널은 샌드박스 프레임이라 네트워크가 닫혀 있고, `terminal.sendText` 는 워커(별도 Node 프로세스)에서만 호출할 수 있다.
- 플러그인 기여 항목 중 `agentHarnesses`, `skills`, `mcpServers`, `taskSources`, `connections`, `sidebarCards` 는 예약 상태로 비어 있어야 한다.

## 관련 문서

- [[20-decisions/index]]
- [[30-specs/index]]
