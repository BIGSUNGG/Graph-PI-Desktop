---
type: architecture
status: active
updated: 2026-12-18
tags: [architecture, project, bot, hub, room, harness, launch]
---

# projects-and-bots — 프로젝트·봇·`전체` 방 설계

한 줄 요약: 프로젝트(저장소 묶음) 아래에 그룹을 두고 프로젝트마다 봇 코디네이터를 앱 내장 터미널의 에이전트 세션으로 띄우며, 봇·허브·세션의 `say`·`ask` 기록을 하네스 상태에서 시간순으로 합쳐 `전체` 방(옛 Bots 방)을 만든다. 변경할 모듈, 공개 API, 데이터, 메시지 흐름, 검증, 커밋 분할안, 실측 결과를 적는다.

관련 문서: [[30-specs/SPEC-bots]], [[20-decisions/ADR-0011-project-and-bot-coordinator]], [[20-decisions/ADR-0012-role-session-launch-via-terminal-create]], [[20-decisions/ADR-0013-project-scope-harness-channel]], [[20-decisions/ADR-0014-groups-require-project]], [[10-architecture/mvp-app-and-harness]], [[10-architecture/embedded-terminal]], [[10-architecture/llm-wiki-v2]]

위키는 프로젝트 단위 Root Wiki(`<프로젝트 폴더>/root/wiki/`)와 그룹마다의 Group Wiki(`<그룹 폴더>/wiki/`) 두 겹이다. Root Wiki는 프로젝트 전용 지식 관리자가 쓰고, Group Wiki는 그룹 지식 관리자가 쓰며, 병합 뒤 Merge 흐름이 Group 지식을 Root에 반영한다. 위키 모듈·권한·stale·반영은 [[10-architecture/llm-wiki-v2]] 가 기준이다.

> **2026-12-08 갱신**: 그룹은 항상 프로젝트 안에 있다. `프로젝트 없음` 그룹, 그룹 이동(`group:move`·`moveGroup`), 그룹의 `parentRepo`, 프로젝트 없는 허브 지시는 제거되었다. 아래 설계·기록 절에 남은 그 서술은 당시 기준이며, 현재 구조는 [[10-architecture/projects-and-bots#프로젝트 필수 그룹 (ADR-0014)]] 가 기준이다.

> **2026-12-15 갱신**: 폴더 배치 v2([[20-decisions/ADR-0018-project-folder-layout-v2]])로 프로젝트 폴더는 기본 `<dataDir>/projects/<이름>`(팝업에서 새·빈 폴더로 수정), 봇 cwd는 `<프로젝트 폴더>/root/`, 그룹 cwd는 `<프로젝트 폴더>/group_<폴더 이름>`, 워크트리는 `<그룹 폴더>/repository/<저장소 폴더 이름>`이다. 하네스 상태·위키·시작 파일·산출물도 각 폴더 아래로 옮겼고 `GRAPH_PI_WORKSPACES_DIR` 는 없앴다. 이 문서의 설계·구현 기록 절에 남은 옛 폴더·경로(이전 외부 연동 모듈 `workspaces`, `<dataDir>/groups/<id>`, `<dataDir>/projects/<id>/wiki` 등)는 v1 당시 기록이며, 현재 기준은 [[20-decisions/ADR-0018-project-folder-layout-v2]], [[30-specs/SPEC-bots]], [[10-architecture/mvp-app-and-harness]], [[10-architecture/llm-wiki-v2]] 다.

> **2026-12-16 갱신**: 세션 실행과 워크트리가 앱 안으로 들어왔다. 봇·허브·역할 세션은 외부 CLI 대신 앱 내장 터미널(`src/main/terminal/manager.ts`, node-pty + 헤드리스 xterm)에서 띄우고(`launchRoleSession`), 워크트리는 `src/main/git/worktrees.ts` 가 네이티브 `git worktree` 로 만들고 지우며, 대화 화면 오른쪽 터미널 도크에 탭·분할로 보인다. 구조는 [[10-architecture/embedded-terminal]], 결정은 [[20-decisions/ADR-0020-external-terminal-manager-removal]]·[[20-decisions/ADR-0021-embedded-terminal-and-tab-layout]]·[[20-decisions/ADR-0022-agent-runtime-dependency-with-launcher]]·[[20-decisions/ADR-0024-tray-residency-and-auto-resume]]·[[20-decisions/ADR-0025-first-run-reset-marker]], 화면·정책은 [[30-specs/SPEC-ade]]·[[30-specs/SPEC-bots]] 가 기준이다. 아래 설계·구현 기록 절에 남은 외부 CLI 이름·명령과 옛 세션/워크트리 구조는 당시 기록이며, 새 구조의 현행 동작은 SPEC 의 해당 절과 새 문서들을 본다.

> **2026-12-18 갱신**: 현행 코드에는 외부 터미널 관리 도구 등록·조회·삭제 절차가 없다. 프로젝트·그룹·워크트리·세션은 내장 터미널, 앱 런처(`packages/launcher`), 네이티브 `git worktree` 만 쓴다([[10-architecture/embedded-terminal]], [[10-architecture/role-sessions-and-launcher]], [[30-specs/SPEC-ade]] §9). 아래 설계·실측 절에 남은 외부 도구 명령·연결 오류·정리 절차는 전환 전 역사 기록이며 현행 동작으로 읽지 않는다.

이 문서의 표기: **[실측]**은 2026-12-06에 실제로 실행해 확인한 것, **[코드]**는 이 저장소 코드를 읽어 확인한 것, **[설계]**는 이번에 정한 구조, **[미실측]**은 확인하지 않은 것이다. 코드 위치는 HEAD `0eb691d` 기준이다. 설계 검토(보고서 `C:/tmp/gpd-bots/review-03.md`, 2026-12-06)를 반영한 내용과 반영하지 않은 항목의 이유는 맨 아래 '검토 반영' 절에 모아 둔다. 결정 20·21은 SPEC-bots 결정표에 있다.

## 설계 원칙

- 기존 모듈과 패턴을 쓴다: 저장은 `createGroupStore` 방식(JSON + tmp·rename), 하네스는 append-only JSONL과 `command` 레코드(ADR-0009), 전달은 `planDelivery`·`deliveryText`, 목록 계산은 순수 함수.
- 순수 함수는 `src/shared/`(렌더러와 메인이 같이 씀)나 모듈 안에 두고 단위 테스트한다. 부수효과(외부 터미널 관리 도구·파일·git)는 어댑터와 서비스에 둔다.
- 새 클래스·인터페이스·계층은 실제 문제가 있을 때만 만든다. 새 서비스 둘(`projects/service.ts`, `bots/service.ts`)을 두는 이유는 `src/main/ipc.ts`(765줄)가 이미 22개 채널을 조립하고 있어 프로젝트 삭제·방 전송 같은 긴 순서를 더 얹으면 한 파일이 둘 이상의 일을 하기 때문이다. 삭제는 긴 순서와 위험이 가장 커서 `projects/delete.ts`(계획 함수 + 실행 함수)로 따로 둔다. 셋 다 `createGroupStore`처럼 의존을 인자로 받는 팩토리·함수라서 외부 터미널 관리 도구·파일·git을 주입한 단위 테스트가 가능하다.
- 봇·허브가 파일을 읽지 못하므로 그룹·워크트리·세션 생성은 앱이 실행한다(ADR-0013). 앱은 사용자가 만든 결정을 뒤집는 정책을 더하지 않는다.
- 지우는 일은 앱이 기록한 것만 지운다(결정 16·21). 세션은 앱이 기록한 id(봇·허브·`sessionRoles`의 키)만(결정 22), 폴더는 앱이 만든 것만, 워크트리는 프로젝트 저장소의 메인이 아닌 것만 대상이다. 계보(`lineage.ts`)가 허브로 잡는 상위 폴더 세션은 방 후보·삭제 어디에도 쓰지 않는다.
- 봇·허브 세션은 `--exclude-tools read,edit,write --no-extensions --no-mcp`로 시작한다(결정 8·20). 같은 세션을 다시 띄울 때도(재개) 같은 인자를 쓴다.

## 모듈별 변경

> **당시 계획(2026-12-06)**: 이 절의 표는 설계 당시 계획이다. 그 뒤 제거된 것(`ProjectService.moveGroup`·그룹의 `parentRepo`·`group:move`·`프로젝트 없음` 그룹)은 행에 남아 있어도 현재 코드에 없다. 현재 구조는 [[10-architecture/projects-and-bots#프로젝트 필수 그룹 (ADR-0014)]], 제거 목록은 [[10-architecture/projects-and-bots#제거된 경로]] 가 기준이다.

### 공유(순수, `src/shared/`)

| 모듈 | 책임 | 공개 API | 변경 이유 |
| --- | --- | --- | --- |
| `src/shared/slug.ts` (신규) | 이름 → 폴더 슬러그. [[30-specs/SPEC-ade]] §6의 규칙(예 `고객 온보딩` → `gogaek-onboding`)을 앱 코드로 옮긴다. 지금 앱에는 슬러그 함수가 없고 `src/main/ipc.ts:578`이 정규식 치환만 쓴다 [코드]. 기준 구현은 `mock/mock-data.js`의 `M.slug` | `slugify(name: string): string` | 프로젝트 폴더·그룹 폴더·이름 검증이 같은 규칙을 써야 한다 |
| `src/shared/bots/names.ts` (신규) | 참가자 이름 규칙. 공백 → `-`, 예약어, 번호 | `ROOM_BOT = 'Bot'`, `ROOM_USER = '사용자'`, `ROOM_HUB_WORD = '허브'`, `toNameForm(name): string`, `hubName(groupName): string`, `sessionName(groupName, display): string`, `nextDisplayName(base, taken): string`(`taken` = 그 그룹의 `sessionNames`에 저장된 모든 값, 지워진 세션 것 포함), `validateGroupName(name, others): string \| null`(`toNameForm`과 슬러그 둘 다 대소문자 무시로 비교), `validateDisplayName(name): string \| null`(`Bot`·`사용자`(대소문자 무시)·`허브`·`/`·`"`·제어 문자 거부, 빈 값은 `이름을 입력하세요.`, 결정 27·28. `validateGroupName`과 프로젝트 이름 검사도 `/`·`"`·제어 문자를 거부한다, 검토 반영 확인 R4) | 결정 3·15·18, 검토 M1·M3. 표시·@ 입력·검증이 같은 함수를 쓴다 |
| `src/shared/bots/mention.ts` (신규) | 앞의 `@이름` 해석 | `parseLeadingMention(text, participants): MentionParse` — `{ kind: 'none', body } \| { kind: 'mention', name, body } \| { kind: 'unknown', typed }` | 결정 4·15. 이름에 공백이 없으므로 가장 긴 이름 매칭이 필요 없고 첫 공백까지가 토큰이다 |
| `src/shared/bots/route.ts` (신규) | 해석 결과를 대상 참가자로 | `routeUserInput(parsed, participants): RouteResult` — `{ ok: true, target, body } \| { ok: false, error }`. `@사용자`·알 수 없는 이름은 오류 | 결정 4, 상태·오류 표 |
| `src/shared/contract/bots.ts` (신규) | 계약 타입 | `Project`, `ProjectRepo`, `SessionRole`, `ThinkingLevel`, `RoleModels`, `RoomParticipant`, `RoomEntry`, `BotsRoomView`, `ProjectDeletePreview`, 요청·결과 타입 | 렌더러·메인이 같은 타입을 쓴다 |
| `src/shared/contract/index.ts` | IPC 채널 맵 | `group:create` 항목 제거, 아래 IPC 절의 채널 추가, `project:delete` 요청에 `confirmedPreview`, 응답에 `changed`, 푸시 `harness` 이벤트에 `groupId`(`{ type: 'harness', groupId, snapshot }`)와 새 푸시 `{ type: 'bots', projectId }`, `AppStatus.projects`, `Settings.roleModels`·`lastProjectId`, `ViewId`에 `'bots'` | 단일 계약 |
| `src/shared/contract/harness.ts` | 레코드 계약 | `HarnessEnvelope`는 `groupId?`와 `projectId?` 중 정확히 하나를 가진다(프로젝트 범위 기록에 빈 문자열 `groupId`를 쓰지 않는다. 그룹 id를 키로 쓰는 소비자가 빈 값을 그룹으로 오해하지 않게 한다), `AgentCommandAction`에 `create-group`·`create-session`·`create-query`·`remove-query`, `AgentCommandRecord`에 선택 필드 `args?: { preset?, prompt?, role?, repo? }`(`--value`·`--target`은 기존 `value`·`target` 필드를 그대로 쓴다) | ADR-0013, 검토 L5 |

### 메인(`src/main/`)

| 모듈 | 책임 | 공개 API | 변경 이유 |
| --- | --- | --- | --- |
| `paths.ts` | 데이터·작업 폴더 경로 | `workspacesDir()`(`GRAPH_PI_WORKSPACES_DIR` 없으면 `이전 외부 작업공간`), `projectsFile()`, `projectStateFile(projectId)`, `launchDir(sessionId)` | Q-A1, 결정 9. 기존 `dataDir()`·`groupStateFile()`은 그대로 [코드: `paths.ts:8,:17`] |
| `state/projects.ts` (신규) | 프로젝트 저장소(JSON, tmp+rename) | `createProjectStore(file?): ProjectStore` — `list()`, `get(id)`, `create(input)`, `update(id, patch)`, `setBot(id, { sessionId, terminalId })`, `setDeleting(id, { startedAt, lastError } \| null)`, `remove(id)`. 순수 함수 `normalizeRepoPath(p)`(`path.resolve` 뒤 끝 구분자 제거, 비교는 Windows에서 소문자), `validateProjectName(name, projects, takenFolderNames, selfId?)`(`takenFolderNames` = 다른 프로젝트의 슬러그 + 외부 터미널 관리 도구 저장소 폴더 이름, 대소문자 무시, 이름 변경 때도 호출), `validateRepoList(repos, usedRepoPaths)`, `validateRepoAdd(repoPath, projects, 외부 저장소 폴더 이름 목록)`(추가하는 저장소의 폴더 이름이 어떤 프로젝트 슬러그와 같으면 거부) | 결정 9·10, 검토 B3·M11·M7. `createGroupStore`(`state/groups.ts:54`)와 같은 동기 읽기·비동기 쓰기 큐. git이 `C:/…`로 돌려주는 경로와 사용자 입력 `C:\…`를 같은 저장소로 비교한다 |
| `state/groups.ts` | 그룹 레코드 | `GroupRecord`에 `projectId: string \| null`, `sessionRoles: Record<string, SessionRole>`, `sessionTerminals: Record<string, string>`(세션 id → 터미널 핸들), `hubRepoId: string \| null`(외부 터미널 관리 도구 폴더 작업공간 id) 추가. `withDefaults`(`:199` 근처)가 `null`·`{}`를 채운다. `GroupStore`에 `setProject(groupId, projectId)`, `setSessionRole(groupId, sessionId, role)`, `setSessionTerminal(groupId, sessionId, terminalId)`, `setSessionName(groupId, sessionId, name)`(그 세션이 속한 그룹에만 쓴다) 추가. 기존 `setAlias('session', id, name)`(`:161-166`)는 **모든 그룹**의 `sessionNames`에 쓰므로 사용자의 수동 이름 바꾸기에만 남기고 역할 세션 이름 저장에는 쓰지 않는다 | 결정 7·11·17·18, 검토 M1·M9. 파일 `version: 1`은 유지한다. 이름 번호의 `taken`이 그룹 안에서만 계산되고 번호를 다시 쓰지 않는다 |
| `state/store.ts` | 앱 설정 | `sanitize`(`:77-90`)에 `roleModels`(알 수 없는 값 → `null`)와 `lastProjectId` 추가. `DEFAULT_SETTINGS`에 기본값 | 결정 12. `sanitize`는 알 수 없는 필드를 버리므로 추가하지 않으면 저장되지 않는다 [코드] |
| 이전 외부 연동 모듈 `terminals.ts` | PTY 터미널 | `createTerminal({ cwd, title, command, shell }): Promise<외부 연동 결과<{ terminalId: string }>>`, `closeTerminal(terminalId)` 추가. 기존 `sendToTerminal`·`readTerminal`·`waitTerminal` 유지 | ADR-0012 |
| 이전 외부 연동 모듈 `projects.ts` | 저장소·폴더 등록 | `registerFolder(path): Promise<외부 연동 결과<{ repoId: string }>>`(`repo add --path <p> --kind folder`), `hideRepo(repoId)`(`repo hide`). 기존 `addProject(path)`는 저장소 검증용으로 유지. 앱이 만든 폴더 저장소(`ProjectRecord.folderRepoId`, `GroupRecord.hubRepoId`)는 사이드바·`WorktreeDialog`의 저장소 목록과 시나리오의 워크트리 수 판정에서 걸러 낸다 | 폴더 작업공간이 아니면 `selector_not_found`(추가 실측 — 폴더 작업공간). 폴더 저장소가 외부 터미널 관리 도구의 `worktree list`에 나오는지는 [미실측](검토 M8) |
| 이전 외부 연동 모듈 `index.ts` | 외부 터미널 관리 도구 서비스 | `외부 연동 서비스`에 위 네 함수 노출. `launchPi`는 사용자가 직접 만드는 세션(수동 경로, Q-A16)에서 계속 쓴다 | 한 표면 |
| `pi/launch.ts` (신규) | 에이전트 런타임 실행 인자·쉘 명령 조립, 시작·재개 | `buildPiArgs(input): string[]`, `toShellCommand(args, dataDir): string`(PowerShell 전용), `launchRoleSession(deps, req): Promise<외부 연동 결과<{ sessionId: string; terminalId: string }>>`. `req.resume`이 참이면 같은 `--session-id`로 다시 시작하고 `@first.md` 대신 이어 보낼 프롬프트 파일(`resume-<n>.md`)을 준다 | ADR-0012. 봇·허브·역할 세션의 시작과 모든 재개가 한 곳을 지난다(검토 H3·H5) |
| `pi/models.ts` | 모델 목록 | `parseListModels(stdout): PiModel[]`, `listPiModels(): Promise<{ ok: true; models: PiModel[] } \| { ok: false; error: string }>`. 앱 설정·새 세션·워크트리 추가 대화상자가 `models:pi` 로 같이 쓴다(렌더러는 `usePiModels()`, UX-15). 예전 `readModelOptions()`(`models-store.json`)와 `models:list` 는 지웠다. `cli.js` 경로는 `GP_PI_BIN` → `%APPDATA%\npm\node_modules\런타임 패키지\dist\bundle\cli.js` 순서로 찾고 둘 다 없으면 `{ ok: false, error: '런타임 실행 파일을 찾을 수 없습니다' }`. 성공한 결과만 캐시하고 진행 중 호출을 나눠 쓴다. 시작 때 미리 읽기 규칙은 [[30-specs/SPEC-ade]] 결정표 `모델 목록` 행, 호출 위치는 `src/main/index.ts` | 결정 12. 실행 경로는 7.C 7번 실측, `npm root -g` 탐색은 쓰지 않는다(검토 M12) |
| `pi/lineage.ts` | 세션 ↔ 그룹 매칭 | `GroupSessionsOptions.excludeSessionIds?: readonly string[]` 추가 | 봇 세션의 cwd(프로젝트 폴더)는 그룹 허브 폴더의 상위 경로라 `groupSessions`의 `ancestorOfRoot`(`lineage.ts:73-107`)가 이 세션을 모든 그룹의 허브(`isHub`)로 잡는다 [코드]. 봇 세션 id를 제외한다. 같은 이유로 워크트리의 상위 폴더에서 실행된 무관한 사용자 세션도 허브로 잡힌다(`lineage.ts:84-85`, `:104`) [코드]. 그래서 방 후보·삭제는 계보 결과가 아니라 앱이 기록한 세션 id(`projects/recorded.ts`)만 쓴다(검토 B2·M2, 결정 22) |
| `pi/hub.ts` | 허브 재생성 계획 | `planHub` 재사용(Q-A10). 봇 재생성도 같은 함수를 `hubCwd = project.folder`, `hubSessionId = project.botSessionId`로 호출한다 | 재사용 |
| `preset.ts` | 지시문 | `botSystemPrompt(ctx)`, `botInitialPrompt(ctx)`, `roleSystemPrompt(role, ctx)`, `roleInitialPrompt(role, ctx)` 추가. 프로젝트 그룹의 `hubSystemPrompt`·`hubInitialPrompt`에 프로젝트 id·`say --to Bot`·`create-session`·`say --to 사용자` 규칙을 넣고, 지금의 외부 터미널 관리 도구의 `worktree create … --agent 에이전트 런타임` 안내(`preset.ts:31` Feature 2단계, `:87` `## 워크트리·세션 생성`)를 `create-session` 안내로 **바꾼다**. `프로젝트 없음` 그룹의 허브 지시문은 그대로 둔다(결정 11, 새 필드는 모두 선택) | 결정 6·8·14, [[30-specs/SPEC-bots#지시문 요건]]. 직접 만든 워크트리는 그룹에 연결되지 않고 역할·번호·모델이 적용되지 않는다(검토 H2, impact C4) |
| `harness/commands.ts` | 명령 계획·실행 | `planCommand`에 `create-group`·`create-session` 분기. 순수 함수 `planCreateGroup(input, project, groups): CreateGroupPlan`, `planCreateSession(input, group, project, existingNames): CreateSessionPlan`. `CommandDeps`에 `launchRole`, `registerFolder`, `createWorktree`(기존), `groups`, `projects`. `runCommands`(`:66`)가 추가로 검사한다: 보낸 세션이 봇이면 그 프로젝트의 그룹에만 명령(아니면 `자기 프로젝트의 그룹이 아닙니다: <그룹>`), `create-session --target`은 같은 그룹의 워크트리이거나 프로젝트 저장소의 메인(`isMainWorktree`)이 아닌 워크트리만(아니면 `쓸 수 없는 워크트리입니다: <워크트리 id>`), 삭제 중인 프로젝트(`프로젝트를 삭제하는 중입니다.`). 성공하면 `setSessionRole`·`setSessionName`·`setSessionTerminal`을 부른다 | ADR-0013. 판정(계획)과 실행을 나누는 기존 구조(`commands.ts:32`, `:66`). 검토 M4·H7·M9 |
| `harness/bridge.ts` | 하네스 읽기·쓰기 | `readSnapshot(groupId)`와 같은 방식의 `readProjectSnapshot(projectId)`, `appendProject(projectId, record)` | 프로젝트 상태 파일 |
| `projects/service.ts` (신규) | 프로젝트 수명 | `createProjectService(deps): ProjectService` — `create(req)`, `update(req)`, `restartBot(projectId)`, `moveGroup(req)` | 결정 9·10·11·17. 긴 순서를 ipc.ts 밖으로. 외부 터미널 관리 도구·파일·git을 주입해 단위 테스트한다(검토 H8) |
| `projects/delete.ts` (신규) | 프로젝트 삭제 계획·실행 | `planProjectDelete(input): ProjectDeletePlan`(순수), `previewOf(plan): ProjectDeletePreview`, `samePreview(a, b): boolean`, `executeProjectDelete(deps, plan): Promise<DeleteResult>`, `deleteProject(deps, { projectId, confirmName, confirmedPreview }): Promise<MutationResult \| { ok: false; changed: true; preview; error }>` | 결정 10·16·21. 되돌릴 수 없는 삭제를 따로 두어 검증한다(검토 H8·L7) |
| `projects/recorded.ts` (신규) | 앱이 기록한 세션 | `recordedSessions(project, groups, sessions): PiSession[]` — 봇 세션 id, 그룹의 허브 세션 id, `sessionRoles`의 키만. cwd로 세션을 찾지 않는다(그룹 워크트리 폴더 안·상위 폴더에서 사용자가 직접 띄운 세션은 넣지 않는다, 결정 22) | 삭제와 방 후보가 같은 집합을 쓴다(검토 B2·M2, 결정 22). 순수 함수 |
| `bots/room.ts` (신규) | 방 합성(순수) | `buildRoom(input): BotsRoomView` — 입력은 프로젝트, 그룹 목록, 프로젝트 스냅샷, 그룹 스냅샷들, 앱이 기록한 세션(`recordedSessions` 결과). `status`가 `done`인 `create-group`·`create-session`의 `--prompt`를 `Bot : @<그룹>/허브 …`, `<그룹>/허브 : @<그룹>/<이름> …` 줄로 만든다 | 결정 2·3·14. 저장하지 않고 계산한다. 검토 H1·M2 |
| `bots/service.ts` (신규) | 방 조회·전송 | `createBotsService(deps): BotsService` — `room(projectId)`, `send(projectId, text)` | 결정 4 |
| `ipc.ts` | 조립 | `group:create` 핸들러(`:577-607`)와 채널 항목(`:761`) 삭제, 새 채널 등록, `deliverMessages`를 프로젝트 범위까지 확장(`deliverProjectMessages`), `executePendingCommands`(`:257`)를 프로젝트 범위까지 확장, 펌프(`:443`, `:466`)를 `lastGroupId` 하나가 아니라 모든 프로젝트·그룹으로 확장하고 `harness` 푸시에 `groupId`를 실음, `harness:answer`(`:539`) 범위 확장. 역할 세션을 다시 띄우는 네 곳을 모두 `launchRoleSession({ resume: true })`로 바꾼다: `bots:send`, `deliverMessages`→`planDelivery`의 재개(`pi/messages.ts:60`), `resumeAfterAnswer`(`:684`), `ensureHub`·`deliverCommands`(`:376`, `:430-434`). `deleting`이 켜진 프로젝트와 그 그룹은 펌프·실행기·전달·`ensureHub`가 건너뛴다. `terminalIdFor`(`:111-118`)는 `sessionTerminals`를 먼저 본다 | 봇이 만든 그룹은 선택되지 않아도 전달·실행되어야 한다. 검토 H3·H4·H6·M9 |
| `index.ts` | 앱 시작 | 프로젝트 저장소·서비스 생성, 시작 시 각 프로젝트의 봇 확인(`ensureBot`, `ensureHub`와 같은 방식, `ipc.ts:346`). `deleting`이 켜진 프로젝트는 봇을 시작하지 않는다 | 봇은 앱이 꺼졌다 켜져도 있어야 한다. 삭제가 중간에 멈춘 프로젝트의 봇을 되살리지 않는다(검토 M7) |

### 하네스 패키지(`packages/harness/src/`)

| 모듈 | 변경 | 이유 |
| --- | --- | --- |
| `store.ts` | `createHarnessStore({ dataDir, scope })`: `scope`는 `'group'`(기본, 지금 동작) 또는 `'project'`. 경로만 다르다(`projects/<id>/state.jsonl`). 메서드 이름·시그니처는 그대로(키 인자는 범위 id) | `ctx.groupId`를 키로 쓰는 곳이 모두 그대로 동작한다 [코드: `cli.ts:60`, `:736-755`] |
| `paths.ts`·`src/main/paths.ts` | `projectStateFile(projectId)` 추가(두 곳이 같은 규칙, 기존 주석 `paths.ts:3-5`) | 앱과 CLI가 같은 파일을 본다 |
| `envelope.ts` | `EnvelopeInput`이 `groupId?`·`projectId?` 중 하나만 받는다(둘 다·둘 다 없음은 오류) | 프로젝트 기록 봉투. 빈 문자열 `groupId`를 만들지 않는다(검토 L5) |
| `cli.ts` | 공통 플래그 `--project <id>`. `resolveScope(args)`가 `--group`·`--project` 중 정확히 하나를 요구한다(둘 다 또는 둘 다 없음 → usage 오류, exit 2, 아무것도 쓰지 않음). `Ctx`에 `scopeId`(저장소 키)를 더한다. `COMMAND_ACTIONS`(`:94`)에 두 액션. `command`가 `--preset`·`--prompt`·`--role`·`--repo`·`--target`을 받는다. 프로젝트 범위에서는 `say --to`가 이름을 받는다. `show --project`는 프로젝트 기록·소속 그룹(id·이름·허브 표시 이름·프리셋)·명령 결과에 더해 **프로젝트 저장소 경로와 그룹별 워크트리 id·경로·브랜치**를 보인다 | ADR-0013. `groupFlagLines`(`:383`)가 지금 `--group`을 필수로 검사한다 [코드]. 봇이 병합 요청(결정 6)을 처리하려면 저장소 경로와 브랜치를 알아야 한다(검토 M13) |
| `cli-help.ts` | 새 플래그·액션·예시 | 모든 명령·플래그는 도움말에 있어야 한다(AX-07). `cli-help.test.ts`가 예시를 실행한다 |
| `records.ts` | `applyRecords`는 범위와 무관하게 재생한다. 변경 없음 | 재사용 |

### 렌더러(`src/renderer/src/`)

| 모듈 | 변경 |
| --- | --- |
| `shell/ViewSwitch.tsx`, `App.tsx`, `shell/…` | (2026-12-12 갱신) `Bots` 탭을 없애고 `ViewId`·`VIEWS` 에서 `'bots'` 를 지웠다. 저장된 `view: 'bots'` 는 `'chat'` 으로 읽고, 첫 실행 기본 화면도 `'chat'` 이다(첫 실행 예외는 [[30-specs/SPEC-bots]] 오류 표 UX-13 행, 판단 코드는 `state/start-view.ts`) |
| `chat/ProjectRoom.tsx` (신규, `views/BotsView.tsx` 에서 개명) | 대화 화면 오른쪽 `.chat-main` 에 방 머리, 줄 목록, 질문 카드, 입력창과 @ 팝업을 그린다. 목록의 `전체` 항목은 `chat/SessionList.tsx` 의 `RoomListItem`, 방/세션 선택은 `views/ChatView.tsx` 의 `chatRoom` 이 정한다. 팝업 키보드 규칙은 [[30-specs/SPEC-hub-orchestration]] §9.1 8항이다 |
| `shell/Sidebar.tsx` | 섹션 머리 `프로젝트`, 프로젝트 ⊃ 그룹 ⊃ 워크트리, `프로젝트 없음` 구역. `새 그룹` 버튼(`:208-212` 근처) 삭제. `deleting`이 있는 프로젝트 행에 `삭제 실패 · 다시 시도`를 보이고 누르면 삭제 대화상자를 새 미리보기로 연다. 앱이 만든 폴더 저장소는 목록에서 뺀다 |
| `dialogs/ProjectDialog.tsx`, `ProjectDeleteDialog.tsx`, `SettingsDialog.tsx`, `GroupEditDialog.tsx` (신규) | 목업의 대화상자를 구현한다. `ProjectDeleteDialog`는 `project:delete`가 `changed`를 돌려주면 닫지 않고 새 `preview`로 다시 그리며 이름 입력칸을 비운다. `GroupEditDialog`는 `그룹 이름`·`프로젝트` 선택·`메모`·`그룹 삭제` 버튼을 가지고 `부모 저장소` 입력은 `프로젝트 없음` 그룹에만 보인다(결정 24. 앱에는 지금 그룹 편집 대화상자가 없다: `Sidebar.tsx:268` `.grp-more`는 장식, `group:delete`는 UI 없는 IPC [코드]). 새 이름은 `validateGroupName`(같은 프로젝트 안 유일)으로 검사한다. `WorktreeDialog`의 저장소 목록에서 앱이 만든 폴더 저장소는 뺀다 |
| `dialogs/DialogHost.tsx` | 대화상자 종류 갱신. `GroupCreateDialog.tsx` 삭제와 `:43,:71,:145,:328` 참조 정리 |
| `state/app-store.tsx` | 프로젝트·방 상태, 선택된 프로젝트(`lastProjectId`), `chatRoom`(방/세션 선택, 결정 56), `bots` 푸시 구독. 리듀서의 `case 'harness'`(`:105-106`)는 지금 스냅샷 하나를 덮어쓴다 [코드]. 푸시가 `groupId`를 싣게 하고 **선택된 그룹의 것만** 적용한다(펌프가 모든 그룹을 읽으면 다른 그룹 스냅샷이 인스펙터·질문 카드를 덮어쓰기 때문이다, 검토 H4) |

## 공개 API

### IPC

모든 응답은 실패를 결과 객체로 돌려준다(throw 금지, [[10-architecture/mvp-app-and-harness#데이터 흐름]]).

| 채널 | 요청 → 응답 | 비고 |
| --- | --- | --- |
| `project:create` | `{ name, repos: string[] }` → `{ ok, projectId, error?, botError? }` | 검증 실패는 `error`. 봇 시작 실패는 프로젝트를 남기고 `botError` |
| `project:update` | `{ projectId, name, repos: string[] }` → `MutationResult` | 사용 중 저장소 제거는 오류 |
| `project:restart-bot` | `{ projectId }` → `MutationResult` | `봇 다시 시작` |
| `project:delete-preview` | `{ projectId }` → `ProjectDeletePreview` — `{ groups, worktrees, dirty: { name, branch, path }[], unmerged: { repo, branch }[], excluded: { kind: 'main-worktree' \| 'main-branch'; name: string }[], kept: string[], runningSessions }` | 미커밋은 `worktreeChanges()`(`src/main/git/worktree-changes.ts`)로 읽는다. 조회 규칙은 아래 `worktree:changes` 행에만 적는다. `excluded`는 지우지 않는 항목(프로젝트 저장소의 메인 워크트리·그 현재 브랜치) |
| `project:delete` | `{ projectId, confirmName, confirmedPreview }` → `{ ok: true; error: null; kept: string[] } \| { ok: false; error } \| { ok: false; changed: true; preview: ProjectDeletePreview; error }` | 앱이 이름 일치를 다시 검사하고, 멈춘 뒤 미리보기를 다시 계산해 `confirmedPreview`와 `samePreview`로 비교한다(결정 21). 다르면 아무것도 지우지 않고 `changed`와 새 미리보기를 돌려준다 |
| `group:move` | (제거됨, [[20-decisions/ADR-0014-groups-require-project]]) | 당시: `{ groupId, projectId: string \| null }` → `MutationResult`. 저장소 불일치·이름 중복은 오류 문구 반환 |
| `worktree:changes` | `{ groupId, worktreeId }` → `{ ok: true; changes: WorktreeChanges } \| { ok: false; error }` — `WorktreeChanges` 는 `clean` · `dirty` · `absent` · `unchecked { reason }` | 워크트리 삭제 대화상자가 열릴 때 한 번 부른다(UX-12, 보이는 규칙은 [[30-specs/SPEC-ade]] 6번 8항). `worktree:remove` 와 같은 소속·메인 거부(`worktreeRemoveRefusal`)를 먼저 거치고, 경로는 요청이 아니라 외부 터미널 관리 도구 목록의 그 워크트리 행에서 읽는다. 이 본문은 순수 함수 `worktreeChangesFor()`(`src/main/harness/commands.ts`, 단위 테스트 있음)이고 `ipc.ts` 는 그것을 부르기만 한다. 조회는 프로젝트 삭제와 같은 `worktreeChanges()`(`src/main/git/worktree-changes.ts`): 폴더가 없으면 `absent`, 폴더에 `.git` 이 없으면 git 을 부르지 않고 `unchecked`, 있으면 `git -C <path> status --porcelain --untracked-files=normal --ignore-submodules=none`(부모 폴더를 `GIT_CEILING_DIRECTORIES` 로 넘겨 `.git` 이 비어 있어도 git 이 위쪽 저장소를 읽지 못하게 한다). git 은 15초 안에 끝나야 하고 시간 초과·출력 초과·신호 종료·종료 코드 실패는 각각 짧은 사유의 `unchecked` 다 |
| `group:update` | `{ groupId, name, note, parentRepo? }` → `MutationResult` | 결정 24. `name`은 `validateGroupName`(같은 프로젝트 안 유일, 예약어·`/`·`"`·제어 문자 거부). `parentRepo` 는 제거되었다(ADR-0014, 당시에는 `프로젝트 없음` 그룹에서만 받았다). 프로젝트 그룹의 이름을 바꿔도 그룹 폴더(`<프로젝트 폴더>/<그룹 슬러그>`)는 옮기지 않는다(프로젝트 이름 변경과 같은 패턴, SPEC 결정 13 세부) |
| 유지 | `group:delete` | 결정 24. 동작은 기존 그룹 삭제 기획을 따른다 |
| `group:delete-preview` | `{ groupId }` → `{ ok: true; runningSessions; totalSessions } \| { ok: false; error }` | 그룹 삭제 확인이 열릴 때 한 번 부른다(UX-10, 보이는 규칙은 [[30-specs/SPEC-ade]] 6번 8항). 사용자 상태를 바꾸지 않는다(세션 폴더 스캔 캐시는 갱신될 수 있다): 순수 함수 `previewGroupDelete()`(`src/main/projects/group-delete-preview.ts`, 단위 테스트 있음)가 그룹이 있는지 보고 `pi.sessions` 로 그 그룹의 세션을 다시 읽어 `state === 'running'`(허브 포함)과 전체를 센다. `rememberSessions` 를 거치지 않으므로 세션 맵 기록·`sessions` 푸시·`ensureHub`·메시지 전달이 없다(`pi:sessions` 는 이를 모두 하므로 이 확인이 부르지 않는다). 그룹이 없거나 읽기가 실패하면 `ok: false` 와 사유 |
| `bots:room` | `{ projectId }` → `BotsRoomView` | 계산 결과. 푸시 `{ type: 'bots', projectId }`로 다시 읽는다. 봇(프로젝트 범위)의 질문 카드는 이 경로로만 렌더러에 간다 |
| `bots:send` | `{ projectId, text }` → `MutationResult` | 오류 문구는 [[30-specs/SPEC-bots#상태·오류 처리]] |
| `pi:project-sessions` | `{ projectId }` → `PiSession[]` | 프로젝트 봇이 만든 질의자(`querySessions`)를 프로젝트 폴더 스캔으로 읽어 `role: 'querier'`·`projectId` 를 채워 돌려준다. 앱이 3초 주기로 바뀐 목록을 `{ type: 'project-sessions', projectId, sessions }` 로 민다(그룹 세션 푸시와 별개. 스캔은 프로젝트 단위라 그 id 로 나눠 보낸다). 렌더러는 이 목록을 `projectSessions: Record<projectId, PiSession[]>` 에 넣고 사이드바 `질의` 묶음·대화·인스펙터가 읽는다 |
| `models:pi` | → `{ ok: true, models } \| { ok: false, error }` | `에이전트 런타임 --list-models`. 앱 설정·새 세션·워크트리 추가 대화상자 공통(UX-15) |
| `harness:answer` | 요청에 `projectId?` 추가 | 프로젝트 범위 질문 답변 |
| 제거 | `group:create` | 결정 7 |
| 확장 | `app:status`(`projects`, `pendingQuestions`), `app:settings:set`(`roleModels`, `lastProjectId`) | |

### 하네스 CLI

호출은 지금처럼 `node "<harnessCliPath>" …`이다(`src/main/ipc.ts:60`). 앱과 같은 `GRAPH_PI_DATA_DIR`을 써야 하므로 앱이 띄우는 명령줄 앞에 항상 `$env:GRAPH_PI_DATA_DIR='<앱 데이터 폴더>'; `를 붙인다(아래 봇·허브 실행 인자 조립 위치 절의 3번).

| 쓰는 쪽 | 명령 |
| --- | --- |
| 봇 | `command --project <id> --action create-group --value "<그룹 이름>" --preset feature\|loop\|manual --prompt "<첫 프롬프트>"` |
| 봇 | `command --project <id> --writer <봇 세션 id> --action create-query --value "<이름>" --prompt "<질문>"` — 결과 `session=<id> name=Bot/<이름>`. 프로젝트 봇 질의자를 프로젝트 폴더에서 띄우고 `project.querySessions` 에만 남긴다 |
| 봇 | `command --project <id> --writer <봇 세션 id> --action remove-query --target <질의자 세션 id 또는 "Bot/<이름>" 또는 "<그룹>/<이름>">` — 이 프로젝트의 질의자를 닫고 기록을 지운다(그룹 질의자는 그 그룹의 stage 1 정리를 그대로 쓴다) |
| 봇 | `say --project <id> --to "<그룹>/허브" --text "…"`, `say --project <id> --to 사용자 --text "…"` |
| 봇 | `ask --project <id> --header … --question … --option …` |
| 봇 | `show --project <id>` — 프로젝트 기록, 프로젝트 저장소 경로, 소속 그룹(id·이름·허브 표시 이름·프리셋)과 그룹별 워크트리(id·경로·브랜치), 명령 결과 (`--type`·`--status`·`--id` 필터: [[30-specs/SPEC-hub-orchestration]]) |
| 허브 | `command --group <gid> --action create-session --role planner\|implementer\|reviewer --value "<표시 이름>" --repo "<저장소>" [--target <워크트리 id>] --prompt "<지시>"` — 결과 `session=<id> name=<표시 이름> worktree=<id>` |
| 허브 | `command --group <gid> --action create-query --value "<표시 이름>" --prompt "<질문>"` — 결과 `session=<id> name=<그룹>/<표시 이름>` |
| 허브 | `command --group <gid> --action remove-query --target <질의자 세션 id 또는 "<그룹>/<표시 이름>">` |
| 허브 | `say --project <id> --session <허브 세션 id> --to Bot --text "…"` |
| 허브·세션 | `say --group <gid> --session <id> --to 사용자 --text "…"` |
| 허브 | 기존 `command --action remove-worktree` 등은 그룹 범위로 그대로 |

### 함수 시그니처(핵심)

```ts
// src/main/pi/launch.ts
type LaunchRole = RoleSlot; // 'bot' | 'hub' | 'planner' | 'architect' | 'implementer' | 'senior' | 'reviewer' | 'knowledge' | 'querier' | 'auditor'
type PiLaunchInput = {
  role: LaunchRole; sessionId: string;            // 이름은 명령줄에 넣지 않는다(탭 제목 --title은 argv로 따로)
  model: string | null; thinking: ThinkingLevel | null;
  systemPromptFile: string | null; firstPromptFile: string | null;   // 재개면 resume-<n>.md
};
function buildPiArgs(input: PiLaunchInput): string[];                     // 빈 인자·'"' 든 인자를 만들지 않는다
function toShellCommand(args: readonly string[], dataDir: string): string; // PowerShell 전용, 제어 문자 든 인자는 오류
type LaunchRequest = {
  role: LaunchRole; cwd: string; title: string; sessionId: string | null;   // null이면 새로 정한다
  resume?: { prompt: string };                                              // 있으면 같은 --session-id로 다시 시작
};
function launchRoleSession(deps: LaunchDeps, req: LaunchRequest): Promise<외부 연동 결과<{ sessionId: string; terminalId: string }>>;

// src/shared/bots/names.ts
function nextDisplayName(base: string, taken: readonly string[]): string; // 겹치면 2부터 비어 있는 가장 작은 번호. taken = 그 그룹에 저장된 모든 이름(지워진 세션 포함)

// src/main/bots/room.ts
type RoomParticipant = { id: string; name: string; kind: 'user' | 'bot' | 'hub' | 'session' | 'querier'; groupId: string | null }; // 프로젝트 봇 질의자는 groupId: null, 이름 Bot/<이름>
type RoomEntry =
  | { kind: 'message'; id: string; at: string; from: string; to: string; body: string;
      status: 'pending' | 'delivered' | 'failed'; failureReason: string | null;
      via?: 'create-group' | 'create-session' }          // 명령 --prompt에서 합성한 줄(전달 상태가 없고 항상 delivered)
  | { kind: 'question'; id: string; at: string; from: string; question: QuestionRecord; groupId: string | null };
type BotsRoomView = { projectId: string; participants: RoomParticipant[]; entries: RoomEntry[]; pendingQuestions: number };

// src/main/bots/service.ts
function senderNoticeText(input: {
  projectId: string; cliPath: string; senderId: string; toName: string; reason: string;
  names: readonly string[];   // 방 참가자 순서, 사용자 포함, 보낸 세션 자신 제외
  body: string;
}): string;                   // AX-12 보낸 세션 알림 한 줄(`oneLine` 적용). 형식은 SPEC-bots 오류 표에만 있다

// src/main/projects/delete.ts
type ProjectDeletePreview = {
  groups: number; worktrees: number;
  dirty: { name: string; branch: string; path: string }[];
  unmerged: { repo: string; branch: string }[];
  excluded: { kind: 'main-worktree' | 'main-branch'; name: string }[];
  unchecked: { kind: 'worktree' | 'branches'; name: string; path: string; reason: string }[]; // git 상태를 읽지 못함(확인 불가). 강제로 지우지 않는다(검토 04c R-01)
  kept: string[];                                          // 남겨 둘 항목(앱이 만들지 않은 것, 전체 경로, 결정 33). samePreview 가 비교한다
  keptOwners?: { path: string; group: string }[];          // kept 중 다른 그룹이 쓰는 폴더와 그 그룹 이름(결정 41). 없으면 필드를 싣지 않는다
  runningSessions: number;                                 // 비교(samePreview)에서 제외한다: 멈춘 뒤 줄어드는 값
};
function samePreview(a: ProjectDeletePreview, b: ProjectDeletePreview): boolean; // 그룹·워크트리 id, 미커밋 경로, 미병합 repo|branch, 남겨 둘 항목 비교
```

## 데이터 모델

```ts
// <dataDir>/projects.json  { version: 1, projects: ProjectRecord[] }
type ProjectRecord = {
  id: string;                 // 'p_' + base36 (그룹 id `g_<base36>`와 같은 방식, groups.ts:93)
  name: string;               // 표시 이름. 이름 변경해도 slug·folder·botSessionId는 그대로
  slug: string;
  folder: string;             // <workspacesDir>\<slug>. 봇 cwd, 그룹 폴더의 부모
  folderRepoId: string | null; // registerFolder 결과. 삭제 때 repo hide에 쓴다
  repos: { path: string; 외부 저장소 id: string | null }[]; // path는 normalizeRepoPath 결과로 저장
  botSessionId: string | null; // 시작 때 앱이 정해 --session-id로 준다
  botTerminalId: string | null;
  querySessions: Record<string, { name: string; terminalId: string | null }>; // 프로젝트 봇이 만든 질의자. setQuerySession·forgetQuerySession 로만 바꾸고, 삭제 계획·기록 세션 id 에 포함된다
  deleting: { startedAt: string; lastError: string | null } | null; // 삭제를 시작하면 켠다(결정 21). 켜져 있으면 봇·전달·실행기가 이 프로젝트를 건너뛴다
  createdAt: string;
};

// <dataDir>/groups.json (version 1 유지) — GroupRecord에 더하는 필드
type GroupRecordAdded = {
  projectId: string | null;                    // null = 프로젝트 없음
  sessionRoles: Record<string, SessionRole>;   // sessionId → 'planner' | 'implementer' | 'reviewer' | 'querier' …
  sessionTerminals: Record<string, string>;    // sessionId → 터미널 핸들(launchRoleSession 결과). 같은 워크트리의 두 세션을 가린다(M9)
  hubRepoId: string | null;                    // 허브 폴더 작업공간 id
};
// 표시 이름은 기존 sessionNames: { [sessionId]: '구현자2' } 에 번호까지 붙여 한 번에 저장한다(결정 18).

// <dataDir>/app-settings.json — Settings에 더하는 필드
type SettingsAdded = {
  lastProjectId: string | null;
  roleModels: Record<'bot' | 'hub' | 'planner' | 'implementer' | 'reviewer', { model: string | null; thinking: ThinkingLevel | null }>;
};
type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
```

- 번호 고정: 세션을 만들 때 `nextDisplayName(base, taken)`을 한 번 호출하고 결과를 그 그룹의 `sessionNames`에 저장한다(`setSessionName`). `taken`은 그 그룹의 `sessionNames`에 저장된 **모든** 값이다. 세션이 지워져도 `sessionNames`·`sessionRoles` 항목은 지우지 않으므로 번호를 다시 쓰지 않는다. 이후 어느 코드도 이 값을 다시 계산하지 않는다.
- 이름 계산: 방의 참가자 이름 `<그룹>/<표시 이름>`은 저장하지 않고 `toNameForm(group.name)` + `/` + 표시 이름으로 계산한다. 표시 이름이 없으면 세션 별칭 → 역할 라벨 → 세션 제목 순서(Q-A20)이고, 세션 제목은 `titleForFile`(`lineage.ts:42`)이 쓴다.
- 앱이 기록한 세션: `recordedSessions`(`projects/recorded.ts`)가 `ProjectRecord.botSessionId`, 그룹의 허브 세션 id, `sessionRoles`의 키만 돌려준다(허브가 `create-session`으로 만든 역할 세션이 앱이 기록한 세션이다, 결정 22). cwd 일치로 세션을 찾지 않는다. 방 후보와 삭제가 같은 집합을 쓴다. 사용자가 그룹 워크트리 폴더 안(같거나 하위)이나 상위 폴더에서 직접 띄운 에이전트 세션은 이 집합에 넣지 않는다. `lineage.ts`의 `groupSessions`가 허브로 잡는 "그룹 폴더의 상위 폴더가 cwd인 세션"도 마찬가지다.
- 하네스 상태 파일은 `<dataDir>/groups/<groupId>/state.jsonl`(그대로)과 `<dataDir>/projects/<projectId>/state.jsonl`(신규)이다.
- 지시문·첫 프롬프트 파일은 `<dataDir>/launch/<sessionId>/{system,first,resume-<n>}.md`에 쓴다. 재개할 때 이어 보낼 프롬프트는 `resume-<n>.md`로 쓴다(명령줄에 본문을 넣지 않는다). 프로젝트 삭제 때 함께 지운다.

## 메시지 흐름

### 사용자 → 에이전트 (`bots:send`)

1. 렌더러 입력 `text`. `parseLeadingMention(text, participants)`가 앞 `@이름`을 뗀다. `@`가 없으면 `Bot`이 붙는다.
2. `routeUserInput`이 대상 참가자(`bot` | `hub` | `session`)를 정한다. 알 수 없는 이름·`@사용자`·빈 본문은 여기서 오류로 끝난다(기록 없음). 프로젝트가 삭제 중(`deleting`)이면 `프로젝트를 삭제하는 중입니다.`로 끝난다.
3. 프로젝트 상태 파일에 사용자 메시지(`AgentMessageRecord`, 보낸 쪽 `사용자`, 받는 쪽은 대상의 세션 id — 세션이 아직 없는 자리표시 참가자면 이름, 결정 40)를 append한다. 방에는 `사용자 : @<이름> 본문`으로 보인다.
4. 대상의 터미널을 찾는다: 봇은 `project.botTerminalId`, 프로젝트 봇 질의자는 `project.querySessions[sessionId].terminalId`, 허브는 그룹의 허브 터미널, 세션은 `group.sessionTerminals[sessionId]`이고 없으면 `terminalIdFor(groupId, session)`(`ipc.ts:111-118`, 경로 비교)로 찾는다. 앱이 워크트리 폴더에서 띄운 사용자 세션은 `claimLaunches`(`ipc.ts`)가 실행 요청 시각·폴더로 짝지어 `setSessionTerminal` 로 그 세션의 터미널을 기록하므로, 같은 워크트리의 두 세션도 각자 자기 터미널로 간다(`pi/claim.ts` `claimLaunchedSessions`, 규칙은 [[30-specs/SPEC-ade]] `### 3. 채팅` 7항). 터미널이 있고 살아 있으면 `외부 터미널에 본문 전송(terminalId, body)`로 **본문만** 보낸다(`deliveryText` 포장 없음, 결정 4). 꺼져 있으면 `launchRoleSession({ resume: { prompt } })`로 같은 `--session-id`로 다시 시작해 프롬프트를 전달하고, 재개에 실패하면 메시지를 `failed`로 정리한다(Q-A6). 재개가 일어나는 곳은 이 하나가 아니다(아래 "봇·허브 실행 인자 조립 위치" 절의 4번 목록).
5. 전달 결과는 같은 id의 전이 레코드로 append한다(기존 `settled` 패턴, `ipc.ts:725`).

### 에이전트 → 에이전트·사용자

- `say`는 범위에 따라 프로젝트 또는 그룹 상태 파일에 `pending`으로 쌓인다. 앱 펌프가 읽는다.
  - 받는 쪽이 `사용자`이면 전달할 터미널이 없다. 프로젝트 그룹·봇의 메시지는 앱이 바로 `delivered`로 정리한다(방에서 보인다). 지금 `deliverMessages`(`ipc.ts:143`)는 받는 세션이 없으면 `failed`로 정리하므로 이 분기를 먼저 넣는다. `프로젝트 없음` 그룹은 방이 없어 이 분기를 타지 않는다. 받는 세션이 없으므로 지금처럼 `failed`로 정리하고, `프로젝트 없음` 그룹의 지시문에는 `say --to 사용자` 규칙을 넣지 않는다(검토 L6).
  - 받는 쪽이 세션이면 지금처럼 `planDelivery` + `deliveryText`(보낸 이름과 답장 명령 포함, AX-09)로 보낸다. 프로젝트 범위 메시지는 같은 로직을 `deliverProjectMessages(projectId)`가 처리하며 답장 명령은 `say --project … --session <받는 세션 id> --to "<보낸 이름>"`이다.
- 프로젝트 범위의 `--to` 이름은 앱이 해석한다. 앱이 받는 쪽을 처리해 결과를 남길 때 `toSessionId`를 그 참가자의 세션 id로 바꿔 쓴다(`recordedSessionId`, 결정 40; 사용자와 세션이 아직 없는 자리표시 참가자는 이름 그대로). 이름이 참가자 목록에 없으면 메시지를 `failed`(`받는 이름을 찾을 수 없습니다: <이름>`)로 정리하고 보낸 쪽은 `show`로 읽는다. 세션 id로 바꿔 쓸 때는 그 시점의 표시 이름도 `toName`에 함께 남긴다(결정 48, 그룹이 지워지거나 옮겨져 id를 못 풀 때 방이 저장된 이름을 보인다).
- 에이전트가 보낸 프로젝트 메시지의 전달 실패는 보낸 세션에 알린다(AX-12). 알림 대상·실패 종류·문구·알림 실패 처리는 [[30-specs/SPEC-bots]] `상태·오류 처리` 표에만 쓴다. 구현 흐름:
  - `deliverNow` → 실패 결과를 `deps.append` 로 기록 → 기록이 성공한 뒤에만 `notifySender` → `senderNoticeText` 가 만든 한 줄을 기존 `transmit` 으로 보낸다(꺼져 있으면 `planSend` 대로 재개). 기록이 실패하면 `continue` 로 알리지 않고, 메시지가 `pending` 으로 남아 다음 주기에 다시 처리될 때 알린다.
  - 배치 재개 맵: `deliverNow` 가 배치마다 `Map<참가자 id, 재개로 받은 터미널 id>` 를 하나 만들어 메시지 전달(`deliverOne`)과 알림(`notifySender`)에 넘긴다. `transmit` 은 맵에 있는 참가자에게 `planSend` 대신 그 터미널로 `sendPrompt` 하고, 재개에 성공하면 `resume` 결과의 `terminalId` 를 맵에 넣는다. 단위 테스트(가짜 의존, `src/main/bots/service.test.ts`) 기준으로는 같은 배치에서 꺼진 봇이 메시지와 알림을 함께 받아도 재개가 한 번이다(그룹 경로 `deliverBatch` 의 `known` 과 같은 취지). 실제 외부 터미널 관리 도구·에이전트 런타임에서는 확인하지 않았다. `tell` 은 단발이라 새 빈 맵을 쓴다.
  - 그룹 범위(`say --group`, `src/main/pi/deliver.ts` `deliverBatch`)는 이 알림을 하지 않는다(범위 밖 관측: [[90-reference/ux-ax-audit]] `범위 밖 관측 (AX-12)`).

### 대화 화면 전송 (`pi:send`)

채팅 화면과 보드 인라인 대화가 같은 채널을 쓴다(요청 `{ sessionId, text, mode? }` → `SendResult`, 보이는 규칙은 [[30-specs/SPEC-ade]] `### 3. 채팅` 5항).

1. 같은 세션의 전송은 main 에서 한 줄로 세운다(`serialSend`, 키 `sessionId`). 다른 세션은 서로 막지 않는다. 줄 안에서 터미널 기록과 세션 상태를 다시 읽으므로 겹친 전송이 서로의 기록을 덮어쓰지 않는다(`ipc.ts`).
2. `mode` 가 없으면 `send` 다. `send` 는 세션 상태가 실행 중이면 기록된 터미널로 바로 보내고, 아니면 외부 터미널 관리 도구의 `terminal read --terminal <핸들> --json` 의 `result.terminal.tail` 을 줄로 나눠 `isPiScreen`(`src/main/pi/screen.ts`, 순수 함수·단위 테스트)으로 판정한다. 에이전트 런타임 입력창이면 같은 터미널로 보내고, 아니면 보내지 않고 `needsResume: { canDeliver, canResume }` 을 결과로 돌려준다. `canDeliver` 는 기록된 터미널이 있는가, `canResume` 은 RoleResumer 가 아는 세션(봇·허브·역할)이거나 세션 파일 경로가 있는가다. 읽기 실패는 `아님` 으로 본다(되살아난 셸에 글을 흘리지 않는 쪽). 다만 화면이 `exited` 이거나(닫힌 터미널은 `tail` 이 비고 외부 터미널 관리 도구가 `status: "exited"` 로 답한다) 핸들을 모른다는 오류(`terminal_handle_stale`)면 **닫힌 것**으로 보고 그 터미널 기록을 지운다(`groups.forgetTerminal`) — 지운 기록은 `canDeliver` 에서 빠지고 다음 전송이 새로 묻는다. 프로젝트 봇 질의자도 같은 판정을 쓴다: 기록은 `project.querySessions` 이고(`sendToProjectQuery` 가 직렬 구간 안에서 다시 읽는다), 지우기는 `projects.setQuerySession(..., { terminalId: null })`, 실행 중 판정은 프로젝트 폴더 스캔이다. 보내기가 `terminal_not_writable` 로 실패했을 때도 같은 판정으로 기록을 지우고 `터미널이 닫혀 보내지 못했습니다` 를 돌려준다. 세션 기록(`sessionTerminals`)이 **다른 세션**의 기록과 같은 터미널을 가리키면 그 세션 자신의 터미널이 아니므로 쓰지 않는다(같은 워크트리의 두 세션이 한 터미널로 모이지 않는다).
3. 사용자가 고른 `mode`: `deliver` 는 기록된 터미널로 그대로 보낸다(셸 명령이 될 수 있음을 사용자가 확인한 경우). 그 터미널이 그사이 닫혔으면(보내기가 `terminal_not_writable`) 실패 문구만 남기고 그 기록을 지운다 — 다음 전송은 확인 창의 `터미널에 그대로 보내기` 선택지를 다시 보여 주지 않는다. `resume` 도 직렬 구간 안에서 다시 판정한다. 줄을 서기 **전에** 잡아 둔 기록된 터미널(`beforeSend`)과 지금 기록이 다르면(앞선 호출이 이미 재개해 새 터미널을 기록했다) 화면을 보지 않고 그 터미널로 보내며 `resumed` 없이 성공한다 — 같은 세션 파일에 에이전트 런타임이 둘 뜨지 않는다. 기록이 그대로면 화면이 에이전트 런타임 입력창일 때 새 터미널 없이 보내고, 아니면 재개한다. `send`·`deliver` 는 이 비교를 하지 않는다. 프로젝트 봇 질의자도 같은 비교를 한다 — 줄을 서기 전의 `querySessions` 터미널과 지금 기록이 다르면 재개하지 않고 그 터미널로 보낸다.
4. 재개 경로 둘. 역할·봇·허브 세션은 `RoleResumer.resume` 이 같은 `--session-id` 로 다시 띄우고 그 터미널을 기록한다(`src/main/bots/resume.ts`). 프로젝트 봇 질의자도 같은 재개를 쓰고 새 터미널을 `setQuerySession` 에 기록한다(그룹이 없으므로 `pi:send` 는 `querySessions` 에서 먼저 찾고, 없으면 프로젝트 폴더 스캔으로 실행 중인지 본다). 사용자 세션은 `userResumeCommand`(`src/main/pi/launch.ts`)가 만든 `에이전트 런타임 --session <세션 파일> @<프롬프트 파일>` 명령으로 새 터미널을 만들고 `groups.setSessionTerminal` 로 그 세션의 터미널을 바꾼다 — 기록이 끝난 뒤에만 성공으로 본다(다음 전송이 새 터미널로 간다). 옛 터미널은 닫지 않는다.
5. 한계: 세션 상태는 파일 수정 시각의 120초 창으로 정해지므로 그 안에 에이전트 런타임이 끝나면 묻지 않고, 종료 문구 없이 죽은 에이전트 런타임은 에이전트 런타임 화면으로 오판한다. 재개 파일은 역할 세션 재개와 같은 폴더 규칙(`launchDirOf`)을 쓴다.

### 방 합성 (`buildRoom`)

1. 입력: 프로젝트 상태의 `messages`·`questions`·`commands`, 프로젝트 소속 그룹마다의 그룹 상태 `messages`·`questions`·`commands`, **앱이 기록한 세션**(`recordedSessions` 결과, `pi.sessions` 전체가 아니다), 그룹 레코드(`sessionNames`·`sessionRoles`).
2. 참가자: `Bot`(봇 세션 id), 그룹마다 `<그룹>/허브`, 앱이 기록한 세션마다 `<그룹>/<표시 이름>`, 프로젝트 봇이 만든 질의자마다 `Bot/<이름>`(kind `querier`, `groupId: null`, 세션 파일이 있는 것만), `사용자`. 이름은 `toNameForm` 결과. 상위 폴더에서 실행된 무관한 세션은 후보에 없다(검토 B2·M2).
3. 줄: 메시지 레코드를 `{from, to}` 이름으로 바꿔 `createdAt`, 같으면 `seq`·id 순으로 합친다. 도구 호출·사고 기록은 넣지 않는다. 질문은 `question` 줄(보낸 이름 포함)로 넣는다. `command` 레코드 중 **`status`가 `done`인 `create-group`·`create-session`만** 첫 지시(`--prompt`)를 줄로 만든다(그 외 액션은 넣지 않는다).
   - `create-group --prompt P` → `Bot : @<그룹>/허브 P`. 그룹 이름은 실행 결과의 그룹, 시각은 명령 `createdAt`.
   - `create-session --prompt P` → `<그룹>/허브 : @<그룹>/<표시 이름> P`. 표시 이름은 실행 결과(`name=…`)에서 읽는다.
   - `--prompt`가 비어 있으면 줄을 만들지 않는다. 이 줄에는 전달 상태가 없으므로 `RoomEntry.via`(`create-group` | `create-session`)를 붙이고 렌더러는 다른 메시지 줄과 같이 그린다.
4. 사용자에게 가는 답은 `say --to 사용자` 기록뿐이다(결정 14). 세션 JSONL은 읽지 않는다. 삭제된 세션이 남긴 줄은 저장된 표시 이름(`sessionNames`)으로 계속 보인다.
5. 이름 해석은 `toSessionId` 원문이 세션 id인 경우(그룹 범위, 그리고 앱이 기록한 프로젝트 범위, 결정 40)와 이름인 경우(하네스 CLI가 쓴 프로젝트 범위 `--to "<이름>"`과 옛 기록) 둘 다 받는다. 세션 id를 먼저 비교한 뒤 이름을 비교하고, 보일 때는 그 시점의 표시 이름으로 푼다.
6. 프로젝트 상태·그룹 상태·세션이 바뀌면 `{ type: 'bots', projectId }`를 푸시해 렌더러가 `bots:room`을 다시 읽는다.

### 질문 응답

`harness:answer`가 `projectId` 또는 `groupId`를 받아 해당 범위 상태 파일에 응답 레코드를 append하고 질문한 세션에 응답을 전달한다(`answerQuestion`·`resumeAfterAnswer`, `ipc.ts:645`, `:669`를 범위 인자로 일반화하고, 재개는 `launchRoleSession({ resume })`을 쓴다). 질문 카드가 보이는 곳은 범위에 따라 다르다(결정 5, 검토 H4).

| 범위 | 보이는 곳 | 렌더러가 받는 길 |
| --- | --- | --- |
| 그룹(허브·세션의 `ask`) | 방, 인스펙터 카드, 세션 채팅 인라인 카드 | `{ type: 'harness', groupId, snapshot }` 푸시. 렌더러는 **선택된 그룹의 것만** 적용한다(`app-store.tsx:105-106`의 `case 'harness'`가 지금 스냅샷 하나를 덮어쓰기 때문이다). 선택이 바뀌면 그 그룹을 다시 읽는다 |
| 프로젝트(봇의 `ask`) | 방만(인스펙터·채팅에는 봇의 자리가 없다) | `{ type: 'bots', projectId }` 푸시 + `bots:room`. 앱의 기존 질문 카드 방식(D13)과 같다 |

### 질문 대기 수 (AI-04)

`AppStatus.pendingQuestions = { byGroup, byProject }` 가 그룹·프로젝트별 `pending` 질문 수를 싣는다. 렌더러(사이드바 머리 배지, Bots 탭 수)는 이 값만 읽고 그룹마다 스냅샷을 읽지 않는다. 값이 없는 항목은 0 이다. 그룹 상태 파일의 스키마 버전이 앱과 달라 스냅샷이 `availability !== 'ok'` 이면 그 그룹의 질문은 카드가 없으므로 세지 않고 Bots 방 질문 줄에서도 뺀다(메시지·명령은 남는다). 프로젝트 상태 파일(봇 질문)은 이 규칙 밖이다. 삭제 중이거나 삭제에 실패한 프로젝트(`deleting !== null`)와 그 소속 그룹의 수는 `snapshot` 이 싣지 않아 그룹·프로젝트 머리와 `전체` 합계에서 빠지고, 저장한 수는 남겨 두어 삭제가 취소되면 다시 보인다. 정의(그룹 = 그 그룹의 `pending`, 프로젝트 = 프로젝트 범위 질문 + 소속 그룹 합)는 순수 모듈 `src/main/state/question-counts.ts` 한 곳에 있고 Bots 방(`bots/room.ts`)도 그 `countPending` 을 쓴다.

| 갱신 지점 | 하는 일 |
| --- | --- |
| `ipc.ts` `pushHarness(groupId)` | 그룹 스냅샷을 밀 때마다(`deliverMessages`·`executePendingCommands`·`deliverAudits`·`syncGroup`·`harness:answer` 그룹 경로) 그 그룹의 수를 갱신하고, 바뀌었으면 `{ type: 'status' }` 를 한 번 더 민다 |
| `harness:snapshot` | 그룹을 고르며 읽은 스냅샷으로 수를 갱신한다 |
| `syncRoom`(3초 주기)·`harness:answer` 프로젝트 경로 | 프로젝트 상태 파일을 다시 읽어 프로젝트 범위 수를 갱신한다. `syncRoom` 은 읽기가 성공한 뒤에야 파일 서명을 기록하므로 읽기가 던지면 다음 주기에 다시 읽는다 |
| `syncGroup`(3초 주기) | 그룹 상태 파일이 없어지면(앱 밖에서 지운 때) 그 그룹의 수를 0 으로 되돌리고 상태를 민다. 하네스 스냅샷은 밀지 않는다 |
| `statusOf()` | 지금 있는 그룹·프로젝트로만 합을 만든다. 삭제 중·삭제 실패 프로젝트(`deleting !== null`)와 그 소속 그룹은 뺀다. 그룹을 옮기면 합이 새 프로젝트로 따라가고 지운 그룹은 빠진다 |

앱을 막 켠 때는 첫 동기화가 상태 파일을 읽기 전까지 0 이다. 상태 파일 변화는 3초 주기에서 알아채므로 앱 밖에서 남긴 질문은 확인 주기(3초)와 그 주기의 처리 시간 안에 보인다(주기는 그룹을 차례로 돌아 3초를 넘을 수 있다). 앱 안의 기록(답변·메시지·명령 전달)은 바로 반영한다. 그룹 정의(`groups.json`)가 있는 그룹만 센다 — 정의 없이 세션·하네스에서만 알게 된 `프로젝트 없음` 그룹(렌더러가 `editable: false` 로 그리는 파생 그룹)은 `statusOf` 의 그룹 목록에 없어 머리에 배지가 붙지 않는다.

읽기는 비동기라 두 읽기가 뒤바뀌어 끝날 수 있다. 그래서 `question-counts.ts` 의 `beginGroup`·`beginProject` 가 읽기를 시작할 때 순번을 주고, `setGroup`·`setProject` 는 이미 더 늦게 시작한 읽기가 반영됐으면 먼저 시작한 읽기의 값을 버린다(하네스 푸시는 그대로 민다). 순번은 그룹·프로젝트 키마다 따로 센다.

## 봇·허브 실행 인자 조립 위치

1. 지시문은 `src/main/preset.ts`의 `botSystemPrompt`·`hubSystemPrompt`·`roleSystemPrompt`가 문자열로 만든다. 프로젝트 id, 그룹 id, 자기 세션 id, 하네스 CLI 경로(`ipc.ts:60`)를 받는다.
2. `launchRoleSession`이 지시문·첫 프롬프트(재개면 이어 보낼 프롬프트)를 `<dataDir>/launch/<sessionId>/`에 파일로 쓰고 `buildPiArgs`로 인자를 만든다.
   - 봇·허브만 `--exclude-tools read,edit,write --no-extensions --no-mcp`(결정 8·20). 기획자·구현자·리뷰어에는 두 제한 모두 없다.
   - `--model <id>`·`--thinking <수준>`은 `Settings.roleModels[role]`에 값이 있을 때만(빈칸이면 런타임 기본값). 모델 id에 `:`가 들어갈 수 있으므로 `:수준` 접미사 대신 `--thinking`을 쓴다.
   - `--session-id <id>`, `--append-system-prompt <system.md 경로>`, 마지막에 `@<first.md 경로>`(재개는 `@<resume-<n>.md 경로>`). `--name`은 쓰지 않는다(앱이 `session_info`를 읽지 않는다, 7.C 3번).
   - 빈 인자와 `"`가 든 인자를 만들지 않는다. powershell.exe 5.1이 둘을 떨어뜨리기 때문이다(실측 — 쉘 인용 재확인). 그룹·표시 이름처럼 LLM이 만든 값은 명령줄에 넣지 않는다. 탭 제목은 외부 터미널 관리 도구의 `terminal create --title`(`execFile` argv)로 따로 준다.
3. `toShellCommand(args, dataDir)`가 PowerShell 한 줄을 만든다.
   - 맨 앞에 `$env:GRAPH_PI_DATA_DIR='<dataDir>'; `를 항상 붙인다. `<dataDir>`도 인자와 같은 5자 이스케이프 함수로 인용한다(사용자 이름 폴더에 `’` 같은 문자가 있을 수 있다, 검토 반영 확인 R5). 제어 문자가 든 `dataDir`은 오류다. 외부 터미널 관리 도구의 `terminal create`로 띄운 에이전트는 앱의 환경 변수를 물려받지 않고, 하네스 CLI는 이 변수가 없으면 `~/.graph-pi/data`를 쓴다(`packages/harness/src/cli.ts:1245`). 앱 데이터 폴더가 기본이 아닐 때(개발·검증)만 붙이면 분기가 하나 늘고, 기본일 때 같은 값을 붙이는 비용은 없다. 그래서 항상 붙인다(검토 M10).
   - 모든 인자를 작은따옴표로 감싼다. PowerShell은 `'` `‘`(U+2018) `’`(U+2019) `‚`(U+201A) `‛`(U+201B)를 모두 작은따옴표로 본다. 그래서 이 다섯 문자를 각각 **같은 문자 두 번**으로 바꾼다. `'`만 바꾸면 이름의 `’` 하나로 따옴표가 닫혀 뒤 내용이 명령으로 실행된다(실측 — 쉘 인용 재확인).
   - 줄바꿈·제어 문자가 든 인자는 오류로 돌려준다(한 줄 명령을 깨뜨린다).
   - 이어서 외부 터미널 관리 도구의 `terminal create --worktree path:<cwd> --title <표시 이름> --shell powershell.exe --command "<한 줄>" --json`을 부른다. 쉘은 `powershell.exe`로 명시한다(Windows에 항상 있다). `cmd` 분기는 만들지 않는다(부르는 곳이 없다, 검토 L5). 반환된 터미널 핸들을 저장한다: 봇은 `botTerminalId`, 허브는 허브 터미널 필드, 역할 세션은 `sessionTerminals[sessionId]`, 프로젝트 봇 질의자는 `setQuerySession(projectId, sessionId, { name, terminalId })`.
4. 호출하는 곳. 앱이 기록한 봇·허브·역할 세션을 시작하거나 다시 띄우는 곳은 모두 `launchRoleSession` 하나를 지난다. 그렇지 않으면 `agent launch`가 `--exclude-tools`·역할 모델·`--session-id`를 잃는다(검토 H3).

   | 구분 | 곳 | 비고 |
   | --- | --- | --- |
   | 시작 | 프로젝트 생성·봇 재시작(`projects/service.ts`) | 봇 |
   | 시작 | `create-group` 실행(`harness/commands.ts`) | 허브 |
   | 시작 | `create-session` 실행(`harness/commands.ts`) | 역할 세션 |
   | 재개 | `bots:send`(`bots/service.ts`) | 사용자 메시지 |
   | 재개 | `deliverMessages` → `planDelivery`(`pi/messages.ts:60`, `ipc.ts:143`) | 그룹 안 에이전트 메시지 |
   | 재개 | `resumeAfterAnswer`(`ipc.ts:684`) | 질문 응답 |
   | 재개 | `ensureHub`·`deliverCommands`(`ipc.ts:376`, `:430-434`) | 허브가 꺼져 있을 때 |
   | 재개 | `project-sessions` 전달·`pi:send`의 그룹 밖 질의자(`ipc.ts` `sendToProjectQuery`, `bots/resume.ts`) | 프로젝트 봇 질의자. cwd 는 프로젝트 폴더 |

   `resume`은 같은 `--session-id`로 시작하고 시스템 프롬프트 파일을 다시 넘기며 `@first.md` 대신 이어 보낼 프롬프트 파일을 준다. 사용자가 직접 만든 세션(역할 없음)은 지금처럼 `launchPi`를 쓴다(Q-A16).
5. 시작 전 폴더가 외부 터미널 관리 도구 작업공간이어야 한다: 프로젝트 폴더와 허브 폴더는 `registerFolder`를 먼저 부른다(추가 실측 — 폴더 작업공간).
6. 이름 검사는 한 번 더 한다. `validateGroupName`·`validateDisplayName`·프로젝트 이름 검사가 제어 문자와 `"`를 거부한다. 이름이 명령줄에 들어가지 않아도 방·로그·tmp 파일에서 줄을 깨뜨리지 않게 하기 위한 이중 방어다.

## 삭제·이동

삭제는 `projects/delete.ts`가 맡는다(검토 H8·L7). 계획 함수 `planProjectDelete`가 입력(프로젝트, 그룹 레코드, 외부 터미널 관리 도구 워크트리 목록, 세션 목록, git 조회 결과)만으로 지울 목록을 계산하고, 실행 함수가 계획을 순서대로 집행한다. 외부 터미널 관리 도구·파일·git은 인자로 주입한다.

### 프로젝트 삭제 순서 (`deleteProject`)

계획이 지울 것은 **앱이 만들거나 기록한 것**이다(결정 16).

| 계획 항목 | 대상 | 건드리지 않는 것 |
| --- | --- | --- |
| 터미널 | 봇 `botTerminalId`, 그룹의 허브 터미널, `sessionTerminals`의 모든 값 | |
| 워크트리 | 그룹 레코드가 가리키는 워크트리 중 **`isMainWorktree`가 아닌 것**(`이전 외부 연동 계약 파일:30`). 외부 터미널 관리 도구의 `worktree rm --worktree <id> --force` | 저장소의 메인 체크아웃. 결과에 `excluded: main-worktree`로 보인다 |
| 브랜치 | 미리보기에 있던 워크트리 브랜치. `git -C <저장소> branch -D <브랜치>` | 저장소 본 체크아웃의 현재 브랜치(`excluded: main-branch`) |
| 세션 파일 | `recordedSessions`의 `PiSession.filePath`. 각 경로가 에이전트 세션 폴더(`PI_SESSIONS_DIR` 또는 `~/.pi/agent/sessions`) 안인지 확인한 뒤에만 | 그룹 폴더의 상위 폴더나 그룹 워크트리 폴더 안에서 사용자가 직접 실행한 세션 등 앱이 기록하지 않은 세션(검토 B2, 결정 22) |
| 상태 폴더 | `<dataDir>/groups/<groupId>/`, `<dataDir>/projects/<projectId>/`, `<dataDir>/launch/<sessionId>/` | |
| 레코드·등록 | 그룹 레코드, 외부 터미널 관리 도구의 `repo hide`(프로젝트 폴더·허브 폴더 작업공간) | 사용자 저장소 등록 |
| 폴더 | 앱이 만든 그룹·허브 폴더(이 프로젝트에 속한 그룹 레코드의 `hubCwd`, **작업공간 루트 아래**이면 이동해 온 그룹의 폴더도 포함, 결정 41). 그 뒤 프로젝트 작업 폴더가 **비어 있으면** 삭제 | 다른 그룹(다른 프로젝트·`프로젝트 없음`으로 옮겨 간 그룹)이 쓰는 폴더(결정 41: `DeleteFacts.otherGroups`로 찾아 `keptOwners`에 그룹 이름과 함께 싣고 그것을 담은 프로젝트 폴더도 남긴다), 앱이 만들지 않은 항목(결정 33: 미리보기 `kept`·`남겨 둘 항목`으로 미리 보이고, 그 항목과 그것을 담은 폴더(그룹 폴더 포함)만 남긴 채 **성공**으로 끝나며 결과에 남긴 경로를 싣는다). 폴더의 부모가 `workspacesDir()`가 아니면 지우지 않는다(검토 B3) |

실행 순서:

1. 이름 일치 재검사. 외부 터미널 관리 도구 연결이 없으면 중단. 이미 `deleting`인 프로젝트의 재시도이면 이 단계부터 같다.
2. `deleting = { startedAt, lastError: null }`을 저장한다. 이때부터 펌프·명령 실행기·`bots:send`·`ensureBot`·`ensureHub`·메시지 전달이 이 프로젝트와 소속 그룹을 건너뛴다. 대기 중인 명령은 `failed`(`프로젝트를 삭제하는 중입니다.`)로 정리한다(검토 H6).
3. 터미널을 외부 터미널 관리 도구의 `terminal close`로 닫는다(봇·허브·세션을 먼저 멈춘다, 결정 21).
4. 미리보기를 **다시 계산**하고 대화상자가 보낸 `confirmedPreview`와 `samePreview`로 비교한다. 비교 항목은 그룹 id, 워크트리 id, 미커밋 경로, 미병합 `저장소|브랜치`이고 `runningSessions`는 제외한다(멈춘 뒤 줄어드는 값이다). 다르면 아무것도 지우지 않는다. `deleting`을 끄고 `{ ok: false, changed: true, preview, error: '삭제 대상이 바뀌었습니다. 새 목록을 확인하고 이름을 다시 입력하세요.' }`를 돌려준다. 렌더러는 대화상자를 닫지 않고 새 목록으로 다시 그리고 이름 입력칸을 비운다(결정 21). 멈춘 봇·허브는 `ensureBot`·`ensureHub`가 다시 띄우고 역할 세션은 다음 메시지에서 재개된다. 터미널을 닫는 동안 실행기가 새 워크트리를 만든 경우도 이 비교가 잡는다.
5. 워크트리 `rm` + 브랜치 `-D`.
6. 세션 파일 삭제.
7. 상태 폴더 삭제.
8. 그룹 레코드 제거, 외부 터미널 관리 도구의 `repo hide`, 앱이 만든 폴더 삭제, 비었으면 프로젝트 작업 폴더 삭제.
9. 프로젝트 레코드 제거(마지막).

각 단계는 **이미 없는 것을 성공으로 센다**(멱등). 그래서 일부만 실패한 뒤 다시 시도해도 이전에 지운 항목 때문에 영원히 실패하지 않는다(검토 M7). 하나라도 실패하면 프로젝트 레코드를 남기고 `deleting.lastError`에 `삭제하지 못했습니다: <사유>`(남은 항목 포함)를 적는다(UX-10 원칙). 사이드바는 그 프로젝트에 `삭제 실패 · 다시 시도`를 보이고 누르면 새 미리보기로 삭제 대화상자를 연다. 앱을 다시 시작해도 `deleting`인 프로젝트의 봇은 시작하지 않는다. `repo hide`가 폴더가 이미 지워진 뒤에도 동작하는지는 [미실측]이다. 순서를 8단계의 `hide` → 폴더 삭제로 둔 이유다.

### 병합되지 않은 브랜치

후보 판정: 프로젝트 워크트리 브랜치 중 해당 저장소 본 체크아웃의 현재 브랜치에 병합되지 않은 것. 판정 명령(예: `git branch --no-merged`)은 **[미실측]**이며 구현 단계에서 임시 저장소로 실측한 뒤 확정한다. 이 목록이 삭제할 브랜치 목록과 같다: 삭제 때는 미리보기에 있던 브랜치만 지운다(워크트리 레코드가 아니라 미리보기 시점의 외부 터미널 관리 도구의 `worktree list` 결과가 출처다).

### 그룹 이동 (`ProjectService.moveGroup`) — 제거됨

> 제거되었다([[20-decisions/ADR-0014-groups-require-project]]). 그룹은 만든 프로젝트에서 옮기지 않는다. 아래는 당시 설계다.

`projectId`가 `null`이 아니면 그룹의 워크트리가 쓰는 저장소(`GroupRecord.worktreePaths`의 저장소 경로)가 모두 대상 프로젝트의 `repos`에 있어야 한다. 아니면 SPEC 오류 문구로 막는다. 같은 이름의 그룹이 대상에 있으면 막는다(`toNameForm`과 슬러그를 대소문자 무시로 비교). `null`로 빼는 것은 허용한다. 그룹 폴더(`hubCwd`)는 옮기지 않는다(소유는 그룹을 따라간다. 지금 속한 프로젝트의 삭제가 그 폴더를 지우고, 옛 프로젝트의 삭제는 남긴다, 결정 41). 워크트리가 쓰는 저장소를 알아내는 방법(워크트리 경로 → 저장소)은 외부 터미널 관리 도구 워크트리 정보(`외부 워크트리`)를 쓰며 구현 단계에서 필드 이름을 확정한다 [미실측].

## 검증 설계

### 단위 테스트 (`node --test`, 기존 방식)

> **당시 계획(2026-12-06)**: 이 절의 표는 설계 당시 계획이다(`service.test.ts` 행의 이동 검사는 제거됨). 그 뒤 제거된 것(`ProjectService.moveGroup`·그룹의 `parentRepo`·`group:move`·`프로젝트 없음` 그룹)은 행에 남아 있어도 현재 코드에 없다. 현재 구조는 [[10-architecture/projects-and-bots#프로젝트 필수 그룹 (ADR-0014)]], 제거 목록은 [[10-architecture/projects-and-bots#제거된 경로]] 가 기준이다.

삭제·생성·이동은 외부 터미널 관리 도구·파일·git을 주입한 함수로 만들어 단위로 검증한다. e2e는 실제 외부 터미널 관리 도구를 부르는 `execFile`(이전 외부 연동 모듈 `cli.ts:74`)을 바꿀 수 없어 성공 경로를 검증하지 못한다(검토 H8).

| 파일 | 검증 |
| --- | --- |
| `src/shared/slug.test.ts` | SPEC-ade §6 예시, 빈 슬러그 거부 |
| `src/shared/bots/names.test.ts` | `-` 변환, 예약어(`Bot`·`사용자`, 세션 이름의 `허브`)·`/`·`"`·제어 문자 거부(그룹·표시·프로젝트 이름 모두), `nextDisplayName`(`구현자` → `구현자2` → `구현자3`, 앞 세션이 지워져도 번호를 다시 쓰지 않음), 그룹 사이 번호 독립, 그룹 이름 중복이 `-` 형태와 슬러그 둘 다 대소문자 무시(`Login`/`login`) |
| `src/shared/bots/mention.test.ts` | `@` 없음 → `none`, 알 수 없는 이름 → `unknown`, 본문 중간 `@` 보존, 빈 본문, 앞 공백 처리 |
| `src/shared/bots/route.test.ts` | `Bot`·허브·세션 분기, `@사용자` 거부, 삭제된 세션, 다른 프로젝트 그룹 거부 |
| `src/main/pi/launch.test.ts` | 봇·허브만 `--exclude-tools read,edit,write --no-extensions --no-mcp`, 역할 세션에는 둘 다 없음, 빈칸이면 `--model`·`--thinking` 없음, `:` 든 모델 id, 공백·한글 경로 인용, **작은따옴표류 5자(`'` `‘` `’` `‚` `‛`) 이스케이프**, 줄바꿈·`"`·빈 인자 거부, `--name` 없음, 맨 앞 `$env:GRAPH_PI_DATA_DIR='…'; `(**`dataDir`에 `'`·`’`가 있어도 이스케이프됨**), `--session-id` 형식, **재개(`resume`)는 같은 `--session-id`와 `@resume-<n>.md`·시스템 프롬프트 파일 재전달** |
| `src/main/pi/models.test.ts` | `parseListModels`(머리글 무시, `:free` 접미사, 빈 출력, 깨진 줄), `cli.js` 경로 찾기(`GP_PI_BIN` → npm 전역 경로 → 없음 오류) |
| `src/main/state/projects.test.ts` | 원자 저장, `normalizeRepoPath`(`\`·`/`·대소문자·끝 구분자가 다른 같은 경로 = 같은 저장소), 저장소 추가·제거, 사용 중 저장소 제거 거부, 프로젝트 슬러그가 외부 터미널 관리 도구 저장소 폴더 이름·다른 프로젝트 슬러그와 같으면 거부(대소문자 무시, 생성·**이름 변경**·**저장소 추가** 모두), `setDeleting` |
| `src/main/state/groups.test.ts` | `setSessionName`이 그 세션의 그룹에만 쓴다(다른 그룹의 `sessionNames` 불변), `sessionTerminals`, `projectId`·`sessionRoles` 기본값 |
| `src/main/state/store.test.ts` | `roleModels` sanitize(알 수 없는 값 → `null`), `view: 'bots'` 보존 |
| `src/main/harness/commands.test.ts` | `create-group`(첫 프롬프트 필수 규칙: 기존 e2e `group-create.spec.ts`의 프리셋 규칙을 여기로 옮김), 저장소가 프로젝트 밖이면 실패, 번호 고정, 실패 사유, **`create-session --target`**: 같은 그룹 워크트리 허용 · 다른 프로젝트·메인 워크트리는 `쓸 수 없는 워크트리입니다`, **봇이 다른 프로젝트의 그룹에 명령하면 실패**, 삭제 중인 프로젝트는 실패 |
| `src/main/bots/room.test.ts` | 프로젝트·그룹 메시지 시간순 합성, 질문 줄, `say --to 사용자`만 사용자 답, 다른 프로젝트 그룹 제외, 삭제된 세션 이름 유지, **`create-group`·`create-session`의 `--prompt`가 `Bot : @<그룹>/허브 …`·`<그룹>/허브 : @<그룹>/<이름> …` 줄로 합성(그 밖의 `command`는 없음, `done`만)**, **그룹 폴더의 상위 폴더에서 실행된 세션은 참가자에 없음** |
| `src/main/pi/lineage.test.ts` | 봇 세션이 그룹 허브로 잡히지 않음(`excludeSessionIds`) |
| `src/main/projects/service.test.ts` | 생성 순서(`registerFolder` → 레코드 → 봇 시작), 봇 시작 실패해도 레코드 유지, 편집(사용 중 저장소 제거 거부, 이름 변경은 슬러그·폴더 유지), `restartBot`, `moveGroup`(저장소 불일치·같은 이름·`null`로 빼기) |
| `src/main/projects/delete.test.ts` | 계획: 메인 워크트리·본 체크아웃 현재 브랜치 제외, 앱이 기록한 세션만(**상위 cwd 세션과 그룹 워크트리 폴더 안 사용자 세션은 지우지 않음**, 결정 22), 세션 폴더 밖 경로 거부, 폴더의 부모가 `workspacesDir`가 아니면 거부, 앱이 만들지 않은 항목이 있으면 `kept` 로 미리 보이고 삭제는 그 항목과 그것을 담은 폴더만 남긴 채 성공으로 끝난다(결정 33). 실행: 단계 순서, 이미 없는 항목은 성공(멱등), 일부 실패 뒤 재시도 성공, 실패 시 `deleting.lastError`. `deleteProject`: **멈춘 뒤 다시 계산한 목록이 같으면 진행, 다르면 아무것도 지우지 않고 `changed`와 새 목록을 돌려주며 `deleting`을 끈다**, 삭제 중 보내기·실행 거부 |
| `src/main/preset.test.ts` | 봇·허브 지시문이 [[30-specs/SPEC-bots#지시문 요건]]을 모두 포함(`say --to 사용자`, `--exclude-tools` 규칙 문장 등). **프로젝트 그룹의 허브 지시문에 `create-session`이 있고 외부 터미널 관리 도구의 `worktree create`가 없다**, `프로젝트 없음` 그룹의 허브 지시문은 기존과 같다 |
| `packages/harness/src/cli-project.test.ts`, `cli-help.test.ts` | `--project`와 `--group` 동시 → exit 2·무기록, 새 액션 플래그 검증, 프로젝트 상태 경로, 프로젝트 기록에 빈 `groupId`가 없음, `show --project`에 저장소 경로와 그룹별 워크트리 id·경로·브랜치, 도움말 예시 실행 |

### e2e (Playwright + Electron, 기존 방식)

환경: `GRAPH_PI_DATA_DIR`(mkdtemp), `GRAPH_PI_WORKSPACES_DIR`(mkdtemp), 이전 외부 연결 픽스처 환경 변수, `PI_SESSIONS_DIR`, `NODE_ENV=production`, 창 1240×860. 상태 파일을 직접 시드한다. 실제 에이전트 런타임·외부 터미널 관리 도구 생성은 e2e가 다루지 않는다. 이전 외부 연결 픽스처 환경 변수는 스냅샷 읽기만 고정하고 `execFile`로 부르는 쓰기는 고정하지 못한다. 쓰기를 흉내 내려면 이전 외부 CLI 경로 환경 변수(이전 외부 연동 모듈 `cli.ts:17-21`)에 가짜 실행 파일이 필요한데 `.cmd`는 셸 없이 `EINVAL`이라 못 쓴다. 작업 04g에서 재서 e2e에 넣었다: 이전 외부 CLI 경로 환경 변수를 node 실행 파일로 두고 앱 작업 폴더(cwd)에 `repo.js`·`terminal.js` 스텁을 두면 `node repo add --path … --json`이 그 스텁(= 이전 외부 연동 가짜 실행 파일)을 실행해 JSON 봉투를 찍는다(`e2e/project-fixture.ts`의 `이전 외부 연동 가짜 실행 설치 함수`, 호출은 가짜 외부 호출 기록 환경 변수에 기록). `NODE_OPTIONS=--require …`로 끼우는 길은 Electron 메인이 `NODE_OPTIONS`를 지워서(`process.env.NODE_OPTIONS === undefined`) 안 된다 [실측]. 그래서 만들기 **성공** 경로는 e2e(가짜 외부 터미널 관리 도구)·단위·시나리오 0단계가 보고, 삭제 성공 경로는 단위와 시나리오 8단계가 맡는다.

| 파일 | 검증 |
| --- | --- |
| `e2e/bots-room.spec.ts` | 6건. `Bots` 버튼이 목록 맨 위·화면 탭 5개, 프로젝트 두 개를 시드하고 전환하면 방이 따로 보임, 모든 층의 줄이 같은 모양(줄 형식, `-` 이름, 시간순 혼합, 명령 `--prompt`에서 만든 줄, 도구·사고 로그 없음). `@` 후보 메뉴와 키보드 선택, `@` 없이 보내면 `@Bot`이 붙고 전달 실패 사유가 줄 아래에 남음, 방의 질문 카드 답변 → `답변함`과 프로젝트 상태의 `answered` 기록, 같은 세션 질문 둘이 방·대화 화면 인라인 카드·보드 화면 인스펙터 카드에 함께 뜨고 어느 한 곳에서 답하면 나머지에서도 사라짐(작업 04g), 프로젝트가 없을 때 안내(작업 04f에서 파일 이름을 실제 이름으로 고쳤다: 설계 단계의 `bots-nav`·`bots-composer`·`bots-question` 세 파일은 만들지 않고 이 파일 하나로 합쳤다) |
| `src/renderer/src/state/harness-push.test.ts` | 선택하지 않은 그룹의 푸시가 선택된 그룹의 스냅샷을 덮어쓰지 않음. 카드가 **같이** 갱신되는지는 `e2e/bots-room.spec.ts`의 질문 카드 테스트가 본다(SPEC-bots 판정 9번) |
| `e2e/bots-project-dialogs.spec.ts` | 생성(저장소 하나씩, 오류 문구, 상대 경로 거부, 외부 터미널 관리 도구 등록 실패 때 폴더·기록 되돌림; **성공**은 가짜 외부 터미널 관리 도구 CLI로: 작업 폴더·`repo add --kind folder`·프로젝트 기록·봇 세션과 터미널·`launch/<세션 id>/system.md`·사이드바 선택), 편집(이름 변경·저장소 추가·사용 중 저장소 제거 불가·마지막 저장소), 삭제 대화상자(수·미커밋·미병합·제외·남겨 둘 항목·이름 입력, `삭제 실패 · 다시 시도`). `project:delete`가 `changed`를 돌려주는 경우의 다시 그리기는 `electronApp.evaluate`로 메인의 `ipcMain` 처리기를 바꿔 확인한다 |
| `e2e/bots-project-sidebar.spec.ts` | 프로젝트 ⊃ 그룹 ⊃ 워크트리, `프로젝트 없음`, 선택한 프로젝트 연동, 그룹 이동·불일치 오류, 그룹 이름 오류, 그룹 삭제, 앱이 만든 폴더 저장소가 목록에 없음. **`새 그룹` 버튼이 없고 `group:create` 채널 등록 자체가 없어 `window.api.invoke('group:create', …)`가 거부됨**은 `e2e/flows.spec.ts`가 검사한다(단위 19) |
| `e2e/role-models.spec.ts` | 설정 대화상자 5칸 저장·복원, 빈칸, 모델 목록 로딩 문구 |

### 시나리오

`scripts/scenario-bots.mjs`는 SPEC-bots 완료 조건의 [시나리오] 항목(목표 완료 조건 3)을 **실제 실행기 → 워크트리 → 역할 세션 실행 → `say` → `buildRoom` 판정**으로 증명한다(검토 B1). [[40-guides/hub-scenario-check]]와 같은 방식(임시 데이터 폴더와 임시 git 저장소, 실제 에이전트 런타임, 출력 `phaseN=ok|fail`·`PASS|FAIL`, exit 0/1)이고 에이전트 런타임은 `process.execPath`로 `cli.js`를 직접 실행한다(`cmd 래퍼(.cmd)` 쉘 경유는 인용·도구 제한이 깨진다, hub-scenario-check.md 근거).

원칙:

- 앱 코드를 직접 가져다 쓴다(`scenario-bots.mjs`가 `../src/main/…`의 모듈을 가져오는 방식): `runCommands`, `buildPiArgs`, `launchRoleSession`, `BotsService.send`, `buildRoom`, `deleteProject`. 이 모듈들은 `electron`을 가져오지 않는다 [코드]. 시나리오가 만든 레코드가 아니라 이 함수들이 만든 레코드로 판정한다.
- 판정은 상태 파일 레코드의 **종류와 필드**, 외부 터미널 관리 도구의 `worktree list --json`·`git` 출력, 세션 파일로만 한다. 모델이 쓴 문장은 판정에 쓰지 않는다.
- 이어서 하기는 `-c`가 아니라 **같은 `--session-id` + 새 프롬프트**다(`buildPiArgs`가 `--session-id`를 항상 붙이고 `-c`와 함께 쓸 수 없다, 에이전트 런타임 문서 `cli.md:109`). 봇·허브가 `ask`를 고르면(1·3단계 모두 허용) 스크립트가 고정 답을 `answered` 레코드로 append하고 같은 세션을 이어서 한 번 더 실행한다.
- 단계마다 시간 제한과 최대 시도 횟수를 둔다. 시도를 시작할 때 상태 파일의 마지막 `seq`를 기록해 이전 시도의 레코드를 판정에서 뺀다. 재시도는 모델이 정하는 단계(1·3·5)에만 하고 최대 2회다. 전체 제한은 60분이다.
- 이 절의 `scenario-bots.mjs`에서 모든 역할 모델의 기본값은 `opencode-go/deepseek-v4.1-flash`·`max`다. 허브 시나리오 3개(`scenario-hub.mjs`·`scenario-loop.mjs`·`scenario-manual.mjs`)는 `scripts/scenario-project.mjs`의 기본값 `anthropic/claude-haiku-5-5`·`xhigh`를 쓴다(아래 `시나리오 스크립트`). 환경 변수 `SCENARIO_MODEL`·`SCENARIO_THINKING`으로 바꾼다. 2026-12-06에는 deepseek 가 월 사용 한도(HTTP 429 `GoUsageLimitError`, 약 12월 10일에 풀림)로 막혀 `anthropic/claude-haiku-5-5` 사고 수준 `xhigh`로 실행했다. 역할 세션이 실제 일을 하는 데 걸린 시간은 [실측] 아래 절에 적었다.
- 에이전트 런타임은 `-p`로 한 번만 돌고 결과를 기다리지 못한다. 그래서 1·3단계의 사용자 메시지 끝에 "명령을 기록한 뒤 결과를 기다리지 말고 끝낸다"는 문장을 덧붙인다(시스템 프롬프트는 앱이 만든 그대로다).
- 에이전트 런타임은 세션 폴더를 `PI_SESSIONS_DIR`이 아니라 `PI_CODING_AGENT_SESSION_DIR`로 바꾼다(앱 전용 변수는 앱만 읽는다). 시나리오는 둘 다 임시 폴더로 준다. 외부 터미널 관리 도구 터미널은 환경 변수를 물려받지 않으므로 실제 역할 세션 터미널의 명령 앞에 `$env:PI_CODING_AGENT_SESSION_DIR='<임시>'; `를 붙인다.
- 앱 생성 폴더 저장소(프로젝트 폴더·허브 폴더)는 워크트리 수·차집합 판정에서 뺀다(검토 M8).

| 단계 | 하는 일 | 관측값(판정 근거) | 실패 판정 | 시간·시도 |
| --- | --- | --- | --- | --- |
| 0 준비 | 외부 터미널 관리 도구의 `status` 확인. 임시 `GRAPH_PI_DATA_DIR`·`GRAPH_PI_WORKSPACES_DIR`·`PI_SESSIONS_DIR`, 임시 git 저장소(커밋 1개), 프로젝트 레코드 시드와 `registerFolder`, 대조군 세션 파일 2개(cwd = 이후 워크트리의 상위 폴더 · 그룹 워크트리 폴더 안, 결정 22. **둘 다 4단계에서** 워크트리 경로가 정해진 뒤 만든다. 외부 터미널 관리 도구가 워크트리를 자기 작업공간 폴더에 만들어 0단계에서는 상위 폴더를 알 수 없다) | 외부 터미널 관리 도구 연결, 프로젝트 폴더가 작업공간으로 등록됨 | 외부 터미널 관리 도구의 `status` 실패, 등록 실패 | 60초 × 1 |
| 1 봇 | `buildPiArgs({ role: 'bot' })` + `-p`로 봇 초기 프롬프트와 "새 기능: 로그인 화면 추가"를 준다 | 프로젝트 상태에 `command` 레코드 `action=create-group`이고 `value`가 비어 있지 않고 `preset`이 `feature`·`loop`·`manual` 중 하나(feature·loop면 `prompt`도 비어 있지 않음). 또는 `question` 레코드(→ 1b) | 제한 안에 위 레코드가 없음, CLI exit 2·`알 수 없는` | 300초 × 최대 2회 |
| 1b 봇 질문 | `question`만 있으면 같은 id로 `status: "answered"`와 고정 `answer`를 append하고 같은 `--session-id`로 새 프롬프트를 줘 이어서 실행 | 1단계와 같은 `command` 레코드 | 이어서 실행한 뒤에도 없음 | 300초 × 1 |
| 2 실행기: 그룹 | **실제 `runCommands`**로 그 `create-group`을 실행(실제 `registerFolder`, 그룹 레코드). 허브 시작(`launchRole`)은 인자를 기록하는 대역으로 바꾼다(3단계가 허브를 `-p`로 직접 돌린다) | 명령 `done`, 그룹 레코드에 `projectId`·`hubCwd`(프로젝트 폴더 아래)·허브 세션 id, 그룹 폴더 존재, 허브 시작 인자 기록 | 명령이 `failed`이거나 레코드·폴더 없음 | 120초 × 1 |
| 3 허브 | `buildPiArgs({ role: 'hub' })` + `-p`, cwd = 그룹 폴더, 앱의 허브 초기 프롬프트. Feature면 질문이 올 수 있다(3b: 고정 답 + 이어서) | 그룹 상태에 `command` `action=create-session`이고 `role`이 역할 enum, `repo`가 프로젝트 저장소 중 하나, `value`·`prompt`가 비어 있지 않음. 허브가 만든 워크트리가 없음(외부 터미널 관리 도구의 `worktree list` 차집합이 비어 있음 — 직접 `worktree create`를 안 쓴다, H2) | 제한 안에 위 레코드가 없음, 차집합이 비어 있지 않음 | 600초 × 최대 2회 |
| 3b 허브 질문 | `question`만 있으면 1b와 같은 방식으로 같은 id에 `status: "answered"`와 고정 `answer`를 append하고 같은 `--session-id`로 새 프롬프트를 줘 이어서 실행 | 3단계와 같은 `command` 레코드 | 이어서 실행한 뒤에도 없음 | 600초 × 1 |
| 4 실행기: 세션 | **실제 `runCommands`**로 `create-session` 실행 + 실제 `launchRoleSession`(외부 터미널 관리 도구 터미널에서 에이전트 런타임 시작) | 명령 `done`, 결과 `session=<id> name=<표시 이름> worktree=<id>`. 전후 외부 터미널 관리 도구의 `worktree list --json` 차집합 = 결과의 워크트리 id 하나. 그룹 레코드의 `sessionRoles`·`sessionNames`·`sessionTerminals`와 워크트리 연결이 갱신됨. 세션 파일 첫 줄 `id` = 세션 id, `cwd` = 워크트리 경로 | 명령 `failed`, 차집합이 하나가 아님, 세션 파일이 제한 안에 안 생김 | 180초 × 1 |
| 5 세션 응답 | 세션 파일이 20초 동안 바뀌지 않으면(최대 180초 대기) 실제 `BotsService.send`로 `@<그룹>/<이름> 지금 상태를 한 줄로 사용자에게 답하세요`를 보낸다 | 그룹 상태에 `say` 레코드: 보낸 쪽 = 그 세션 id, 받는 쪽 = `사용자`, 본문이 비어 있지 않음. 보낸 `사용자` 메시지는 `delivered` | 제한 안에 `say`가 없음(재전송 1회 뒤에도) | 300초 × 최대 2회 |
| 6 방 | `buildRoom(projectId)` | (a) `사용자 : @<그룹>/<이름> …` (b) `<그룹>/<이름> : @사용자 …` (c) `Bot : @<그룹>/허브 …`(`create-group --prompt`) (d) `<그룹>/허브 : @<그룹>/<이름> …`(`create-session --prompt`). `at`이 오름차순이고 모든 줄이 `<보낸> : @<받는>` 모양. 대조군 세션은 참가자에 없음 | 네 줄 중 하나라도 없음, 순서 어긋남, 대조군이 참가자에 있음 | 즉시 |
| 7 제한 | 봇·허브 세션 파일과 2단계의 허브 시작 인자 | 도구 목록에 `read`·`edit`·`write`가 없고 호출 0건. 허브 시작 인자에 `--exclude-tools read,edit,write --no-extensions --no-mcp`. 확장·MCP 도구 이름이 없음(목록은 세션 파일 첫 `system` 메시지의 `toolsAdded[].name`과 `sections.tools`의 `- <이름>:` 줄 두 곳에서 읽고 호출은 assistant 내용 블록의 `toolCall.name`으로 센다 [실측]) | 제한 도구 호출, 인자 누락 | 즉시 |
| 8 삭제 | **실제 `deleteProject`**(`confirmedPreview` = 직전 미리보기). 앞 단계가 실패해도 `finally`에서 실행 | 시나리오 워크트리 id가 외부 터미널 관리 도구의 `worktree list`에 없음, `git branch`에 브랜치 없음, 시나리오 터미널 없음, 세션 파일·`groups/<gid>/`·`projects/<pid>/`·`launch/<sid>/`·프로젝트 폴더·프로젝트 레코드 없음. **대조군 세션 파일은 남음**(B2). 임시 저장소 본 체크아웃의 브랜치가 그대로 | 잔여 항목, 대조군 삭제, 본 체크아웃 변화 | 180초 × 1 |

2·4·6·7·8단계는 모델과 무관해 재시도하지 않는다. 실패 조건 요약: 판정 레코드가 시간·시도 안에 없음, 제한 도구 사용, CLI exit 2(`알 수 없는`), 삭제 뒤 잔여 항목, 대조군 훼손.

### 실행 순서

`npm run typecheck && npm run build && npm test && npx playwright test && npm run check:acceptance`, 이어서 `node --check scripts/scenario-bots.mjs && node scripts/scenario-bots.mjs`(`npm run scenario:bots`). 6~11분 걸리므로 백그라운드로 돌리고 로그를 본다. 통과하면 임시 폴더를 지우고 실패하면 경로를 출력하며 남긴다. 전체 관문은 [[40-guides/build-and-verify]]. 단위 20~21의 실행 결과는 아래 [[#단위 20~21 시나리오 실행과 판정 (작업 04f)]].

## 커밋 단위 구현 분할안

> **당시 계획(2026-12-06)**: 이 절의 분할안과 아래 표는 설계 당시 계획이다. 그 뒤 제거된 것(`ProjectService.moveGroup`·그룹의 `parentRepo`·`group:move`·`프로젝트 없음` 그룹)은 행에 남아 있어도 현재 코드에 없다. 현재 구조는 [[10-architecture/projects-and-bots#프로젝트 필수 그룹 (ADR-0014)]], 제거 목록은 [[10-architecture/projects-and-bots#제거된 경로]] 가 기준이다.

영향 분석의 20개 단위를 결정 14~21과 설계 검토(M5)를 반영해 21개로 갱신한 것이다. 순서: 1 → 2 → (3, 4) → 5 → 6 → 7 → 9 → 10 → 11 → 12 → 13 → … → 21, 8은 7 뒤. `src/main/ipc.ts`를 고치는 7·11·13·14·16·19는 같은 파일이라 반드시 순차로 진행한다. 각 단위의 게이트는 그 단위가 건드린 범위의 단위 테스트와 `npm run typecheck`다. e2e 파일을 바꾸는 단위(8·17·18·19)는 그 파일의 e2e를, 17과 19는 전체 e2e를 게이트에 더한다. 어느 단위도 이전 단위가 만든 검사를 깨뜨린 채 끝나지 않는다(검토 M5: 화면 탭 개수가 바뀌는 17단계가 탭 e2e를 같이 고친다).

| # | 단위 | 주요 파일 | 반영하는 결정·검토 |
| --- | --- | --- | --- |
| 1 | 기획 문서 | `SPEC-bots.md`, glossary | (이번 단계) |
| 2 | ADR와 문서 충돌 정리 | ADR-0011~0013, 기존 SPEC 3종 | 결정 20·21, L4 |
| 3 | 목업 ① Bots 방 | `mock/index.html`, `mock-data.js`, `_check.js` | H1 명령 유래 줄 |
| 4 | 목업 ② 사이드바·프로젝트 대화상자·역할 모델·그룹 생성 제거 | 같음 + `verify-planning.mjs`, `COVERAGE.md` | 결정 16·17, 결정 21 재확인 대화상자, M7 삭제 실패 표시 |
| 5 | 공유 순수 함수 | `shared/slug.ts`, `shared/bots/{names,mention,route}.ts` + 테스트 | 결정 15·18, M3(예약어·중복) |
| 6 | 실행 조립 | `pi/launch.ts`(결정 20 인자·`resume`·인용·`GRAPH_PI_DATA_DIR`), 이전 외부 연동 모듈 `terminals.ts`, 이전 외부 연동 모듈 `projects.ts`, 이전 외부 연동 모듈 `index.ts` | ADR-0012, H3·H5·L5·M10. 구현 단계 실측: 폴더 작업공간이 외부 터미널 관리 도구의 `worktree list`에 나오는지(M8), PowerShell 5.1 실행 정책 |
| 7 | 모델 목록·설정 | `pi/models.ts`(`listPiModels`, `cli.js` 경로 찾기), `Settings.roleModels`, `state/store.ts`, `models:pi`, `ipc.ts` | 결정 12, M12 |
| 8 | 설정 UI (7 뒤) | `dialogs/SettingsDialog.tsx`, `e2e/role-models.spec.ts` | M12 로딩 문구 |
| 9 | 프로젝트 저장소·경로·계약 | `state/projects.ts`(`normalizeRepoPath`·`validateRepoAdd`·`deleting`), `state/groups.ts`(`projectId`·`sessionRoles`·`sessionTerminals`·`hubRepoId`·`setSessionName`), `paths.ts`, `contract/bots.ts`, `AppStatus.projects` | 결정 18, B3·M1·M9·M11 |
| 10 | 하네스 프로젝트 범위 | `packages/harness/src/{cli,store,paths,envelope,cli-help}.ts`, `contract/harness.ts`, `cli-project.test.ts` | ADR-0013, L5(`groupId?`), M13(`show --project`) |
| 11 | 봇 세션 제외·다중 펌프·푸시 그룹 태그 | `pi/lineage.ts`(`excludeSessionIds`), `ipc.ts` 펌프를 전체 프로젝트·그룹으로, 푸시 계약, `app-store.tsx` 리듀서 | C5, H4 |
| 12 | 지시문 | `preset.ts`, `preset.test.ts`, `cli-help.ts`. `scenario-hub/loop/manual.mjs`가 `hubInitialPrompt(ctx)`를 호출하는 곳은 새 필드가 선택이라 수정 없이 동작해야 한다(`node --check`로 확인) | 결정 8·14·20, H2, L6, M4 문장 |
| 13 | 프로젝트 IPC ① 생성·편집·봇 시작 | `projects/service.ts`(`create`·`update`·`restartBot`), `ipc.ts`(`project:create`·`update`·`restart-bot`, `ensureBot`), `index.ts`, `projects/service.test.ts` | 결정 9·10·11, B3, M7(재시작이 삭제 중 봇을 안 띄움). 12 뒤에 둔다: `ensureBot`이 봇 지시문을 쓴다(M5) |
| 14 | 프로젝트 IPC ② 삭제·이동 | `projects/delete.ts`, `projects/recorded.ts`, `moveGroup`, `ipc.ts`(`project:delete-preview`·`delete`, `group:move`, `deleting` 가드), `delete.test.ts` | 결정 16·17·21, B2, H6, H7, M7, L7 |
| 15 | 명령 실행기 | `harness/commands.ts`(`create-group`·`create-session`), `planCreateGroup`·`planCreateSession` | 결정 18, M4, M9, H7(`--target`), 삭제 중 거부 |
| 16 | 방 합성·전송 | `bots/room.ts`, `bots/service.ts`, `bots:room`·`bots:send`, `harness:answer` 범위, 재개 호출 4곳을 `launchRoleSession`으로 | 결정 14·15, H1, H3, M2 |
| 17 | Bots 화면 | `ViewId`·`VIEWS`, `ViewSwitch.tsx`, `App.tsx`, `views/BotsView.tsx`, `QuestionCards.tsx`, e2e `bots-*`. **같이 고치는 기존 검사**: `e2e/keyboard-tabs.spec.ts:95,:110-117`, `e2e/flows.spec.ts:10,:40`, `scripts/acceptance-map.json` 1행 | 결정 5, H9(프로젝트 둘 방 전환), H4 렌더러 |
| 18 | 사이드바·프로젝트 대화상자·그룹 편집 | `Sidebar.tsx`, `dialogs/Project*.tsx`, `GroupEditDialog.tsx`, 앱이 만든 폴더 저장소 제외, e2e `project-*` | 결정 16·17·21 UI, M7 `삭제 실패 · 다시 시도`, M8 |
| 19 | 사용자 그룹 생성 제거 | `GroupCreateDialog.tsx` 삭제, `DialogHost.tsx`, `App.tsx`, `ipc.ts:577-607`, 계약, `e2e/group-create.spec.ts` 삭제(규칙은 `commands.test.ts`로), `e2e/dialog-focus.spec.ts:127`, `e2e/flows.spec.ts:54`, `e2e/sidebar-a11y.spec.ts:180-182`, `acceptance-map.json` 16·17·62행(`check-acceptance.mjs:148`) | 결정 7, H9(`새 그룹`·`group:create` 부재) |
| 20 | 시나리오 | `scripts/scenario-bots.mjs`, `package.json`, `hub-scenario-check.md`, `scenario-hub.mjs:58,:59`, `scenario-loop.mjs:6,:49,:98-100`(`acceptance-map.json` 61·64행), `scenario-manual.mjs:13,:58` | B1, H10, M6 |
| 21 | 문서 마무리 | 작업일지, `mvp-app-and-harness.md` 상태 저장 표, `build-and-verify.md`, `ux-ax-audit.md`, `SPEC-mvp-acceptance.md` | |
| 22 | Bots 탭 제거·`전체` 방(2026-12-12) | `shell/ViewSwitch.tsx`, `chat/ProjectRoom.tsx`, `chat/SessionList.tsx`, `views/ChatView.tsx`, `state/app-store.tsx`·`start-view.ts`, `main/state/store.ts`, e2e `chat-*` 로 개명 | 결정 56~58, [[30-specs/SPEC-bots]] |

### 기존 검사 중 이번 변경으로 깨지는 것

각 검사는 담당 단위가 같은 커밋에서 고친다. 담당이 없으면 중간 커밋이 빨갛게 된다(검토 M5·M6).

| 검사 | 깨지는 이유 | 담당 단위 |
| --- | --- | --- |
| `e2e/keyboard-tabs.spec.ts:95`, `:110-117` | 화면 탭이 4개에서 5개로(`toHaveCount(4)`) | 17 |
| `e2e/flows.spec.ts:10`, `:40` | `VIEW_TABS`·'4개 화면 탭' 단언 | 17 |
| `scripts/acceptance-map.json` 1행 | 화면 탭 목록 | 17 |
| `e2e/group-create.spec.ts` | 사용자 그룹 생성 UI 삭제(프리셋 규칙은 단위로 이동) | 19 |
| `e2e/dialog-focus.spec.ts:127`, `e2e/flows.spec.ts:54`, `e2e/sidebar-a11y.spec.ts:180-182` | `새 그룹` 버튼·대화상자에 기댄 단언 | 19 |
| `scripts/acceptance-map.json` 16·17·62행 | 같은 흐름(`scripts/check-acceptance.mjs:148`이 행 번호를 검사) | 19 |
| `src/main/preset.test.ts` 문자열 단언 | 프로젝트 그룹 허브 지시문의 워크트리 생성 안내 교체 | 12 [미실측: 단언이 걸리는 문구] |
| `scripts/scenario-hub.mjs:58,:59`, `scenario-loop.mjs:6,:49,:98-100`, `scenario-manual.mjs:13,:58` | `hubInitialPrompt`·워크트리 수 기준. `프로젝트 없음` 그룹의 허브 지시문은 그대로라 기준이 바뀌지 않을 가능성이 크지만 확인하지 않았다 | 12(호출이 깨지지 않는지 `node --check`), 20(실행·`acceptance-map.json` 61·64행). 2026-12-06 단위 21: 세 스크립트 모두 `node --check` 통과, 실행은 하지 않았다(모델 한도 때문에 deepseek 를 못 쓰고 Loop 는 30분 넘게 걸린다) [미실측] |

## 실측 결과 (2026-12-06)

환경: Windows, 외부 터미널 관리 도구 1.4.282, 에이전트 런타임 1.6.1, Node v26.13.0, 외부 터미널 관리 도구 터미널 기본 쉘 PowerShell 7.7.0. 모든 측정은 `C:/tmp/gpd-bots/probe/` 아래 임시 폴더에서 했다. 사용자 저장소·기존 그룹·워크트리는 만들거나 지우지 않았다.

### 영향 분석 7.C 1번 — 외부 터미널 관리 도구의 `terminal create --command` 인용 [실측]

- 외부 터미널 관리 도구의 `terminal create --worktree path:<폴더> --title <제목> --command "<한 줄>" --json`의 `--command`는 호스트 쉘에 입력된다. 옵션: `--worktree --title --command --shell --focus --keep-open --json`. 결과: `terminal.{handle, processId, tabId, paneKey, ptyId, worktreeId, title}`.
- 다음 인자가 자식 프로세스에 **정확히 그대로** 도착했다(인자 에코 스크립트로 확인): `--exclude-tools read,edit,write`, `--thinking high`, `--session-id probe1abc`, `--name "프로 브/구현자2"`, `--append-system-prompt "<공백 든 경로>"`, `"@<공백 든 경로>"`. 터미널 cwd는 `--worktree` 경로였다.
- 인용 규칙: PowerShell은 작은따옴표 리터럴이 그대로 전달된다(`'a''b c $x & y'` → `a'b c $x & y`). 따옴표 없는 `(get-date)`는 계산되므로 인용이 필수다. PowerShell 쌍따옴표 안의 `\"`는 이스케이프가 아니어서 터미널이 `>>` 연속 입력에 멈췄다(Ctrl+C로 해제). `--shell pwsh.exe`·`powershell.exe`(작은따옴표)와 `--shell cmd.exe`(쌍따옴표)가 같은 인자를 만들었다.
- 쉼표 목록(`read,edit,write`)은 pwsh 7.7에서 한 인자로 도착했다(따옴표로 감싸는 것을 유지한다).
- [미실측]: WSL·bash 쉘.
- 결론: `toShellCommand(args, dataDir)`가 PowerShell 규칙으로 인용하고 설계는 `powershell.exe`를 명시한다. 이 측정은 작은따옴표 `'`만 다뤘다. 작은따옴표처럼 취급되는 다른 문자·`"`·빈 인자는 아래 '추가 실측 — 쉘 인용 재확인'에서 다시 확인했다. 이 절의 `--name`은 측정 때 쓴 인자일 뿐 설계에서는 쓰지 않는다(7.C 3번).

### 7.C 2번 — `@파일`과 `--session-id`가 세션 파일 헤더 id가 되는가 [실측]

- `에이전트 런타임 --session-dir <임시> --no-extensions --no-skills --no-context-files --no-mcp --exclude-tools read,edit,write --thinking off --session-id probe2abc --name "probe 이름 구현자2" --append-system-prompt <파일> @<첫 프롬프트 파일>`를 외부 터미널 관리 도구 터미널에서 실행했다.
- 세션 파일 `<ISO시각>_probe2abc.jsonl`의 1행 `{"type":"session","version":3,"id":"probe2abc",…,"cwd":"…"}` — 헤더 id가 `--session-id`와 같다. 에이전트 런타임은 `No project session found with id 'probe2abc'; creating a new session with that id.`를 표시했다.
- `@파일` 내용은 첫 사용자 메시지에 `<file name="…">…</file>`로 붙었다. `--append-system-prompt` 파일은 `[Context]`로 로드됐다.
- 기록된 시스템 섹션의 도구 목록에는 `bash`만 남았다(`read`·`edit`·`write` 제외). 이 측정은 `--no-extensions --no-mcp`를 붙여 했다. 결정 20이 봇·허브 실행에 이 두 플래그를 그대로 더하므로 측정한 상태와 실행 상태가 같다(남는 도구는 `bash`). `--exclude-tools`만으로 확장·MCP 도구까지 막는지는 확인하지 않았고 확인할 필요도 없어졌다.
- `--thinking off`를 줬는데 `thinking_level_change`는 `low`였다(모델 한계에 맞춰짐, 에이전트 런타임 문서 `cli.md:72`와 같다).
- 같은 폴더에서 같은 `--session-id`로 다시 시작하면 경고 없이 같은 파일에 이어 썼다(7줄 → 8줄). 단 이 측정에서 모델 호출은 사용량 한도(HTTP 429)로 실패했으므로 **정상 모델로의 재개는 [미실측]**이다.

### 7.C 3번 — `--name`이 세션 파일·제목에 반영되는가 [실측]

- `--name`은 세션 파일 2행 `{"type":"session_info",…,"name":"probe 이름 구현자2"}`로 기록되고 에이전트 런타임 푸터에 `<cwd> • <이름>`으로 보인다.
- 앱은 `session_info`를 읽지 않는다(`src/`에서 참조 없음). 앱의 제목은 파일명에서 오는 `sessionNameFromFileName`(`session-file.ts:105`)인데 `--session-id`를 쓰면 파일명이 `<ISO시각>_<id>.jsonl`이라 `null`이다. 그래서 앱 표시는 별칭(`sessionNames`) → 역할 라벨 → 세션 제목 순서(Q-A20)를 따른다. `--name`은 에이전트 런타임 쪽 보조 표시일 뿐이라 **앱은 `--name`을 쓰지 않는다**(LLM이 만든 이름을 명령줄에 넣는 위험만 더한다, 검토 H5·L5). 코드 주석 "에이전트 런타임은 세션 제목을 JSONL 에 남기지 않는다"는 이 에이전트 런타임 버전에서는 사실과 다르다.

### 7.C 4번 — 외부 터미널 관리 도구의 `agent launch --model`·`--effort` [실측]

- 외부 터미널 관리 도구의 `agent launch --agent 에이전트 런타임 --worktree path:<폴더 작업공간> --model opencode-go/deepseek-v4.1-flash --effort low --prompt "…" --json`이 **성공**했다. 외부 터미널 관리 도구가 만든 명령은 `에이전트 런타임 '--model' '<id>' '--thinking' 'low' '<prompt>'`이다(`--effort`가 `--thinking`으로 전달).
- 그러나 `--exclude-tools`·`--session-id`·`--append-system-prompt`·`--name`은 전달할 수 없고 세션 id는 외부 터미널 관리 도구가 만든 uuid다. 그래서 결정 8을 지키려면 외부 터미널 관리 도구의 `terminal create --command 에이전트 런타임 …`가 필요하다([[20-decisions/ADR-0012-role-session-launch-via-terminal-create]]).
- 이전 외부 연동 모듈 `agents.ts` 의 `launchAgent` 는 모델이 비어 있지 않으면 에이전트 런타임에도 `--model <id>` 를 붙인다(`--effort` 는 쓰지 않는다). 그래서 새 세션 대화상자에서 고른 모델이 실행에 쓰인다(`e5001da`, 2026-12-13). 2026-11-24 메모의 "launch-time model selection 미지원"은 외부 터미널 관리 도구 1.4.282 실측과 다르다(버전에 따라 다르다).

### 7.C 7번 — Electron에서 `에이전트 런타임 --list-models` [실측]

| 방법 | 결과 |
| --- | --- |
| 에이전트 런타임 명령을 `execFile`로 직접 실행(쉘 없음) | `ENOENT` |
| `execFile('cmd 래퍼(.cmd)')` | 동기 예외 `spawn EINVAL`(Node의 `.cmd` 차단) |
| 에이전트 런타임 명령을 `execFile`로 실행(`shell: true`) | 동작하지만 DEP0190 경고 |
| `런타임 패키지 설치 경로` | 동작. 162줄(머리글 1 + 모델 161), 약 6초. 검색어를 주면 줄어든다(`deepseek` → 13줄) |
| `ELECTRON_RUN_AS_NODE=1 electron.exe cli.js --list-models deepseek` | 동작. 첫 실행 약 21초 |

- 저장소 선례: `scripts/scenario-hub.mjs:10-12`가 같은 `cli.js` 경로를 직접 쓴다.
- 설계: `listPiModels`는 `cli.js` 경로를 `GP_PI_BIN`(있으면) → `%APPDATA%\npm\node_modules\런타임 패키지\dist\bundle\cli.js` 순서로 찾고(둘 다 없으면 `런타임 실행 파일을 찾을 수 없습니다`), `process.execPath`(Electron이면 `ELECTRON_RUN_AS_NODE=1`)로 실행한다. `npm root -g`로 찾는 방법은 쓰지 않는다(측정하지 않았다). 결과를 캐시하고 실패는 결과 객체로 돌려준다. Electron에서 첫 실행이 약 21초라 설정 대화상자를 열 때 불러오고 로딩 문구 `모델 목록을 읽는 중입니다…`를 보인다(앱의 기존 로딩 문구 `메시지를 읽는 중입니다…`, `MessageStream.tsx:142`와 같은 방식). 21초가 그 방식에 맞는지는 구현 단계에서 화면으로 확인한다 [미실측].

### 추가 실측 — 폴더 작업공간

- 외부 터미널 관리 도구의 `worktree show --worktree path:<등록 안 된 폴더>`, 외부 터미널 관리 도구의 `terminal create --worktree path:<등록 안 된 폴더> …`, 외부 터미널 관리 도구의 `agent launch --worktree path:<등록 안 된 폴더> …` 모두 `selector_not_found`였다. 외부 터미널 관리 도구의 `repo add --path <폴더> --kind folder`로 등록하면 폴더가 작업공간(워크트리 id `<repoId>::<경로>`)이 되어 `terminal create`가 동작했다. 따라서 봇 폴더와 허브 폴더는 시작 전에 `registerFolder`가 필요하다.
- 지금 앱이 허브 폴더를 외부 터미널 관리 도구의 `repo add`로 등록하는 코드는 없다(이전 외부 연동 모듈 `projects.ts:36`은 기본 종류의 저장소 등록뿐) [코드]. 이 외부 터미널 관리 도구 버전에서 지금의 허브 시작(`agent launch --worktree path:<데이터 폴더 아래 그룹 폴더>`)이 등록 없이 동작하는지는 **[미실측]**이다(등록 안 된 임의 폴더는 거부됨).
- 외부 터미널 관리 도구 `repo` 하위 명령: `list`, `add`, `show`, `set`, `hide`, `unhide`, `set-base-ref`, `search-refs`. **`repo rm`은 없다.** 앱이 만든 폴더 작업공간은 삭제 때 `repo hide`로 숨긴다. 사용자 저장소는 숨기지 않는다. `hide` 뒤 폴더가 이미 지워진 경우의 동작은 [미실측].
- 부수효과: 측정용 폴더 `C:\tmp\gpd-bots\probe\botfolder`가 외부 터미널 관리 도구에 한 번 등록된 뒤 숨김 처리됐다(외부 터미널 관리 도구에 `repo rm`이 없다). 측정으로 만든 터미널은 모두 닫았고 남은 에이전트 런타임 프로세스는 없다. 측정 중 에이전트 런타임이 만든 `~/.pi/agent/sessions/--C--tmp-gpd-bots-probe-botfolder--`는 지웠다.

### 추가 실측 — 쉘 인용 재확인 (설계 검토 뒤) [실측]

환경은 위와 같다(pwsh 7, powershell.exe 5.1). 인자 에코 스크립트 `C:/tmp/gpd-bots/h5/echo.js`로 `node`가 받은 `argv`를 확인했다.

- pwsh 7: `& node echo.js 'a’; Write-Output INJECTED; ’b'`(이름에 `’` U+2019가 든 경우)는 인자가 `["a"]`로 오고 `Write-Output INJECTED`가 **명령으로 실행됐다.** PowerShell은 `'` `‘` `’` `‚` `‛`를 모두 작은따옴표로 본다. 그래서 `'`만 `''`로 바꾸는 규칙으로는 LLM이 만든 이름의 `’`로 명령 주입이 생긴다.
- 다섯 문자를 각각 같은 문자 두 번으로 바꾸면(`’` → `’’`) pwsh 7과 powershell.exe 5.1 둘 다 `"a’; Write-Output INJECTED; ’b"`가 **한 인자로** 온다(실행되지 않음). 설계의 이스케이프 규칙이다.
- 빈 인자: pwsh 7은 보존하고 powershell.exe 5.1은 **떨어뜨린다.** 인자 안 `"`: pwsh 7은 보존하고 5.1은 **떨어뜨린다**(`["xy"]`). 그래서 `buildPiArgs`는 빈 인자와 `"`가 든 인자를 만들지 않는다.
- powershell.exe 5.1에서 `에이전트 런타임 --version`은 1.6.1로 실행된다(실행 정책 RemoteSigned). 정책이 Restricted인 PC는 구현 단계 실측(아래 '구현 단계 실측 — 단위 6')에서 확인했다.

### 구현 단계 실측 — 단위 6 (2026-12-06) [실측]

환경: 외부 터미널 관리 도구 1.4.282, 에이전트 런타임 1.6.1, powershell.exe 5.1.26100, Node v26.13.0. 측정 대상은 임시 폴더 `C:/tmp/gpd-bots/probe/botfolder`(앞선 실측에서 이미 등록·숨김 처리됨)뿐이다. 새 저장소를 등록하지 않았고 만든 터미널은 모두 닫았다.

- **M8 — 폴더 작업공간은 외부 터미널 관리 도구의 `worktree list`에 나온다.** 폴더 저장소(`kind: folder`)마다 `isMainWorktree: true`, `branch: ""`, `head: ""`인 행이 하나 있다(`id`는 `<repoId>::<경로>`). 사용자가 직접 등록한 폴더(`~/.pi`, `C:/Projects/DOD`)도 같은 모양이다. **`repo hide`로 숨긴 폴더 저장소(`hiddenAt` 있음)도 목록에 그대로 나온다.** 따라서 설계대로 `folderRepoId`·`hubRepoId`로 앱이 만든 폴더 저장소를 워크트리 수·차집합·`WorktreeDialog`에서 걸러야 한다(숨김 여부로는 걸러지지 않는다).
- **`repo add --kind folder`는 멱등이다.** 이미 등록된 폴더를 다시 등록하면 같은 `repo.id`를 돌려주고, 숨김 상태(`hiddenAt`)를 풀지 않는다. 응답의 저장소 id는 `result.repo.id`다.
- **실행 정책.** `Get-ExecutionPolicy -List`는 `CurrentUser: RemoteSigned`, 나머지 Undefined였다. 에이전트 런타임은 npm 전역 래퍼(`.ps1`, `ExternalScript`)로 풀린다. `powershell.exe -ExecutionPolicy Restricted -Command "에이전트 런타임 --version"`은 **`PSSecurityException`(UnauthorizedAccess)으로 실패**했고, `.cmd` 래퍼 `--version`은 1.6.1로 성공했다. 즉 정책이 Restricted인 PC에서는 설계의 에이전트 런타임 명령이 시작하지 못한다. 구현은 에이전트 런타임을 그대로 쓰고(이 PC는 RemoteSigned, 지원 PC 정책은 정해진 것이 없다) `launch.ts`의 `PI_COMMAND`에 이 한계를 `shortcut:` 주석으로 남겼다. 결정 26이 이 선택을 확정했다: `cmd 래퍼(.cmd)`는 cmd.exe가 인자를 다시 해석해(`%`·`^`·`&`) 인용 보장(결정 15·H5)이 깨질 위험이 있어 쓰지 않고, Restricted PC는 지원 범위 밖(알려진 제한, 3단계 후보)이다.
- bash(Git Bash)에서 `powershell.exe`를 부르면 상속된 `PSModulePath` 때문에 5.1의 `Get-ExecutionPolicy` 같은 기본 cmdlet이 자동 로드되지 않는다(`CouldNotAutoloadMatchingModule`). 단위 테스트의 실제 PowerShell 왕복은 그래서 `PSModulePath`를 지우고 실행한다.
- 앱 함수 왕복: `registerFolder` → `createTerminal(shell: powershell.exe, command: toShellCommand(['--version'], …))` → `closeTerminal`이 모두 `ok`였다(터미널 핸들은 `terminal.handle`). 터미널을 UI가 가져오지 않은 상태라 `readTerminal`의 출력은 20초 뒤에도 비어 있어 **에이전트 런타임이 실제로 시작해 `1.6.1`을 출력했는지는 읽지 못했다**[미실측]. 인자 전달 자체는 단위 테스트의 실제 powershell.exe 5.1 왕복(`argv`·`GRAPH_PI_DATA_DIR` 일치)으로 확인했다.
- 외부 터미널 관리 도구의 `terminal create --help`: "오케스트레이션 작업자에서 부르면 작업자가 닫힐 때 터미널도 닫힌다. 남기려면 `--keep-open`". 앱은 작업자가 아니므로 `createTerminal`은 `--keep-open`을 주지 않는다. 앱 프로세스에서의 수명은 [미실측]이다.

### 구현 단계 실측으로 남기는 것 [미실측]

- 영향 분석 7.C 5번: 허브 세션에 앱의 `pi:send`가 동작하는지. 시나리오 5단계는 **역할 세션** 터미널로만 보냈다(허브로 보내는 경로는 재지 않았다) [미실측]. e2e(`e2e/chat-send.spec.ts` `터미널을 기록한 허브 세션에 대화 화면에서 보낸다`)는 가짜 외부 터미널 관리 도구로 확인한다.
- 영향 분석 7.C 6번: 허브가 bash로 만든 워크트리가 그룹에 연결되어 보이는지(설계는 `create-session` 실행기가 `linkWorktree`를 호출하므로 앱이 만든 워크트리만 연결한다) [미실측]. 시나리오 3단계는 허브가 워크트리를 만들지 않음만 본다.
- 아직 재지 않은 것 [미실측]: 워크트리 경로 → 저장소 매핑 필드, 하위 폴더가 상위 폴더 작업공간으로 인식되는지, 앱 프로세스에서 만든 터미널의 수명(`--keep-open` 없이; 시나리오는 끝까지 살아 있었고 삭제가 닫았다), 에이전트 런타임이 일하는 도중 받은 입력의 처리(시나리오 5단계는 20초 쉰 뒤에 보낸다), 가짜 외부 터미널 관리 도구 실행 파일로 e2e 성공 경로를 만들 수 있는지, 병합되지 않은 브랜치가 **있는** 실제 저장소에서의 `git branch --no-merged HEAD` 결과.
- 시나리오(단위 20, 아래 [실측])로 **재서 닫은 것**: 정상 모델로 `--session-id` 재개(1b·3b), `repo hide` 뒤 폴더 삭제(8단계), `createTerminal`로 띄운 에이전트 런타임이 실제로 시작해 세션 파일을 남기는지(4단계).

## 변경 시 영향 범위

- 계약(`src/shared/contract/`)을 바꾸면 렌더러·메인·하네스 세 곳이 함께 바뀐다.
- `GroupRecord`에 필드를 더하는 것은 `withDefaults`로 흡수하고 `groups.json`은 `version: 1`로 둔다. 기존 e2e가 `groups.json`을 직접 시드하는 곳(`e2e/board-order.spec.ts:42-64` 등)은 필드가 없어도 동작해야 한다.
- 앱과 하네스 CLI의 `GRAPH_PI_DATA_DIR`이 다르면 조용히 다른 폴더를 쓴다(2026-11-24 실패 기록). 외부 터미널 관리 도구의 `terminal create`로 띄운 에이전트는 앱의 환경 변수를 물려받지 않으므로(하네스 CLI는 변수가 없으면 `~/.graph-pi/data`를 쓴다, `packages/harness/src/cli.ts:1245`) 앱은 시작 명령 맨 앞에 항상 `$env:GRAPH_PI_DATA_DIR='<앱 데이터 폴더>'; `를 붙인다(검토 M10).
- `ViewId`·`VIEWS`에 `bots`를 더하면 화면 전환 단위 테스트·e2e의 탭 개수·순서 가정이 바뀐다.

## 검토 반영

2026-12-06 설계 검토(보고서 `C:/tmp/gpd-bots/review-03.md`: 차단 3·높음 10·중간 13·낮음 7·사용자 결정 2, 모두 35건)를 반영한 결과다. 기록은 [[50-worklog/2026-12/2026-12-06]]에도 있다. 사용자 결정이 필요했던 U1·U2는 사용자가 **결정 20·21**로 확정했다([[30-specs/SPEC-bots#결정표]]).

### 항목별 결과

| ID | 등급 | 반영 | 위치 |
| --- | --- | --- | --- |
| B1 | 차단 | 시나리오를 8단계로 다시 설계했다: 실제 `runCommands`(워크트리) → 외부 터미널 관리 도구의 `worktree list` 차집합 → 실제 `launchRoleSession` → 세션 `say` → `buildRoom` 네 줄 판정 → 제한 → 실제 `deleteProject`. 단계마다 관측값·실패 판정·시간 제한·시도 횟수를 정했다. SPEC 완료 조건에 "세션 응답이 방에 보임"을 더했다. 삭제 정리는 단위(`delete.test.ts`)와 시나리오 8단계가 맡는다 | 검증 설계 › 시나리오, SPEC 완료 조건 |
| B2 | 차단 | 삭제·방 후보는 앱이 기록한 세션 id(`recordedSessions`)만 쓴다. cwd로 찾은 세션(`lineage.ts`의 `ancestorOfRoot`, 그룹 워크트리 폴더 안에서 사용자가 띄운 세션 포함)은 모두 제외한다(결정 22 · 검토 반영 확인 R1). 세션 파일은 에이전트 세션 폴더 안일 때만 지운다. 단위 테스트 "상위 cwd 세션은 지우지 않음", 시나리오 대조군 | 데이터 모델, 삭제·이동, 검증 설계 |
| B3 | 차단 | 프로젝트 슬러그와 외부 터미널 관리 도구 저장소 폴더 이름·다른 슬러그를 대소문자 무시로 비교하는 검사를 **생성·이름 변경·저장소 추가** 세 곳에 적용했다. 삭제는 앱이 만든 폴더만 지우고, 앱이 만들지 않은 항목이 남으면 프로젝트 폴더를 그대로 두고 알린다. 폴더의 부모가 `workspacesDir()`인지 확인한다 | 모듈별 변경(`state/projects.ts`), 삭제·이동, SPEC 오류 표 |
| H1 | 높음 | `create-group`·`create-session`의 `--prompt`를 `done` 명령에서 방 줄로 합성한다(`via` 필드). 그 외 `command`는 넣지 않는다. `room.test.ts`, 목업 | 메시지 흐름 › 방 합성, 모듈별 변경(`bots/room.ts`), 목업 |
| H2 | 높음 | 프로젝트 그룹의 허브 지시문에서 외부 터미널 관리 도구의 `worktree create … --agent 에이전트 런타임` 안내(`preset.ts:31`, `:87`)를 `create-session` 안내로 **바꾼다.** 워크트리·세션은 `create-session`으로만 만든다는 요건을 SPEC 지시문 요건과 `preset.test.ts`에 넣었다. `프로젝트 없음` 그룹은 기존 지시문을 유지한다(결정 11) | 모듈별 변경(`preset.ts`), SPEC 지시문 요건 |
| H3 | 높음 | 시작·재개를 `launchRoleSession` 하나로 모았다(`resume: { prompt }`: 같은 `--session-id`, 시스템 프롬프트 파일 재전달, `@resume-<n>.md`). 재개 호출 4곳을 목록에 적었고 `launch.test.ts`에 재개 인자 사례를 더했다 | 실행 인자 조립 위치 4번, 검증 설계 |
| H4 | 높음 | `harness` 푸시에 `groupId`를 싣고 렌더러는 선택된 그룹의 것만 적용한다. 방의 질문은 별도 `bots` 푸시로 읽는다. 결정 5의 범위를 정했다: 그룹 질문은 방·인스펙터·인라인 세 곳, 봇 질문은 방만 | 메시지 흐름 › 질문 응답, 분할안 11·17 |
| H5 | 높음 | 작은따옴표류 5자를 같은 문자 두 번으로 이스케이프(두 PowerShell에서 실측). 이름을 명령줄에서 뺐다(`--name` 제거, 탭 제목은 `--title` argv). 제어 문자·`"`·빈 인자를 만들지 않고 이름 검사도 거부한다. `launch.test.ts` 사례 추가 | 실행 인자 조립 위치 2·3·6번, 실측 — 쉘 인용 재확인 |
| H6 | 높음 | 삭제를 시작하면 `ProjectRecord.deleting`을 저장하고 펌프·실행기·`bots:send`·`ensureBot`·`ensureHub`·전달이 건너뛴다. 대기 명령은 `failed`로 정리한다. 미리보기와 확인 사이의 변화는 결정 21로 처리한다 | 삭제·이동, 모듈별 변경(`ipc.ts`) |
| H7 | 높음 | 삭제에서 `isMainWorktree`와 본 체크아웃의 현재 브랜치를 제외하고 `excluded`로 보인다. `create-session --target`은 같은 그룹의 워크트리이거나 프로젝트 저장소의 메인이 아닌 워크트리만 받는다(`쓸 수 없는 워크트리입니다`) | 삭제·이동, 모듈별 변경(`harness/commands.ts`) |
| H8 | 높음 | 생성·편집·이동은 `projects/service.ts`, 삭제는 `projects/delete.ts`로 두고 외부 터미널 관리 도구·파일·git을 주입해 단위 테스트한다(`service.test.ts`, `delete.test.ts`) | 모듈별 변경, 검증 설계 |
| H9 | 높음 | `bots-room.spec.ts`에 프로젝트 둘 전환, `flows.spec.ts`에 `새 그룹` 버튼 없음·`group:create` 채널 등록 없음(호출 거부)을 더했다(SPEC 완료 조건과 spec 이름을 맞춤) | 검증 설계 › e2e |
| H10 | 높음 | 시나리오의 이어서 하기를 같은 `--session-id` + 새 프롬프트로 정했다. 봇·허브 `ask`는 고정 답으로 이어 간다. 단계마다 시간·시도·증거(레코드 종류·필드)를 정했고 출력 문장으로 판정하지 않는다 | 검증 설계 › 시나리오 |
| M1 | 중간 | `GroupStore.setSessionName(groupId, sessionId, name)`을 새로 두어 그 그룹에만 쓴다(`setAlias('session')`은 모든 그룹에 써서 수동 이름 바꾸기에만 남긴다). `taken`은 그 그룹에 저장된 모든 이름이고 번호를 다시 쓰지 않는다 | 모듈별 변경(`state/groups.ts`), 데이터 모델 |
| M2 | 중간 | 방 참가자를 `recordedSessions`로만 만든다 | 메시지 흐름 › 방 합성 |
| M3 | 중간 | 세션 이름 예약어에 `허브`를 더했다. 그룹 이름 중복을 `-` 형태와 슬러그 둘 다 대소문자 무시로 비교한다 | 모듈별 변경(`names.ts`), 검증 설계 |
| M4 | 중간 | 실행기가 봇이 보낸 명령의 대상 그룹이 그 프로젝트 소속인지 검사한다(`자기 프로젝트의 그룹이 아닙니다`). `commands.test.ts` | 모듈별 변경(`harness/commands.ts`) |
| M5 | 중간 | 단위를 21개로 다시 짰다: 지시문(12)이 `ensureBot`을 포함한 프로젝트 IPC(13)보다 앞, 12단계를 13(생성·편집·봇)·14(삭제·이동)로 나눴고 화면 탭 e2e를 17에서 같이 고치며 H4 푸시 태그를 11에 넣었다 | 커밋 단위 구현 분할안 |
| M6 | 중간 | 깨지는 검사 표에 `scenario-loop.mjs`·`scenario-manual.mjs`·`flows.spec.ts:10,:40`·`acceptance-map.json` 1행을 담당 단위와 함께 넣었다 | 기존 검사 중 깨지는 것 |
| M7 | 중간 | 삭제 각 단계를 멱등으로 정의했다(없으면 성공). `deleting`을 저장해 재시작 때 봇을 시작하지 않고 사이드바에 `삭제 실패 · 다시 시도`를 보인다. SPEC 오류 표에 문구 추가 | 삭제·이동, SPEC 오류 표 |
| M8 | 중간 | 앱이 만든 폴더 저장소(`folderRepoId`·`hubRepoId`)를 사이드바·`WorktreeDialog`·시나리오 판정에서 거르는 규칙을 정했다. 단위 6 실측: 폴더 작업공간은 외부 터미널 관리 도구의 `worktree list`에 나오고 숨겨도 나온다(그래서 규칙이 필요하다) | 모듈별 변경, 실측 |
| M9 | 중간 | `GroupRecord.sessionTerminals`를 두고 전달이 이 값을 먼저 쓴다(보고서 제안 1) | 데이터 모델, 메시지 흐름 |
| M10 | 중간 | 시작 명령 맨 앞에 `$env:GRAPH_PI_DATA_DIR='…'; `를 항상 붙인다. `launch.test.ts` | 실행 인자 조립 위치 3번, 변경 시 영향 범위 |
| M11 | 중간 | `normalizeRepoPath`(`path.resolve`·끝 구분자·Windows 소문자)로 저장소를 비교한다. `projects.test.ts`에 `\`/`/`·대소문자 사례 | 모듈별 변경(`state/projects.ts`) |
| M12 | 중간 | `cli.js` 경로 찾기 순서와 없을 때 오류를 정했고 설정 대화상자에 로딩 문구를 넣었다. 21초가 로딩 방식에 맞는지는 화면 확인 [미실측] | 실측 7.C 7번, SPEC 결정 13 세부 |
| M13 | 중간 | `show --project`가 저장소 경로와 그룹별 워크트리 id·경로·브랜치를 보인다. `cli-project.test.ts` | 모듈별 변경(`cli.ts`), 공개 API |
| L1 | 낮음 | SPEC의 목업 줄 번호 인용을 함수 이름과 `0eb691d` 표기로 바꿨다 | SPEC 결정 19, 결정 13 세부 |
| L2 | 낮음 | `P0`·`P1`… 약칭을 실측 절 이름·번호로 바꿨다 | 이 문서·SPEC |
| L3 | 낮음 | 본문에만 있던 정책 6개를 결정 13 세부 표로 옮기고 근거(목업 함수·기존 규칙)를 달았다. 근거가 없는 것은 없어 질문하지 않았다 | SPEC 결정 13 세부 |
| L4 | 낮음 | `SPEC-ade.md` 6번 항목을 Q-A15와 맞췄고 `SPEC-hub-orchestration.md`의 허브 미커밋 워크트리 삭제 권한은 결정 23(허브 판단, 사용자 확인 없음)으로 세 곳을 통일했다 | 두 SPEC, 반영 확인 리뷰 R2 |
| L5 | 낮음 | `--name`·`toShellCommand`의 `cmd` 분기를 뺐다. 프로젝트 범위 기록은 빈 `groupId`가 아니라 `groupId?`·`projectId?` 중 하나만 가진다 | 모듈별 변경(`launch.ts`, `harness.ts`), ADR-0012·0013 |
| L6 | 낮음 | `say --to 사용자` 규칙은 프로젝트 그룹·봇 지시문에만 둔다. `프로젝트 없음` 그룹은 받는 세션이 없으면 지금처럼 `failed` | 메시지 흐름, SPEC-hub-orchestration |
| L7 | 낮음 | 삭제 계획·실행을 `projects/delete.ts`로 분리했다. 새 계층·인터페이스는 만들지 않았다(인자로 의존을 받는 함수) | 설계 원칙, 모듈별 변경 |
| U1 | 사용자 결정 | 결정 20으로 확정: 봇·허브에 `--no-extensions --no-mcp`를 더한다 | SPEC 결정표, ADR-0011·0012 |
| U2 | 사용자 결정 | 결정 21로 확정: 삭제 확인 때 먼저 멈추고 목록을 다시 계산해 달라졌으면 중단하고 다시 보여 준다 | SPEC 결정표, 삭제·이동, ADR-0011 |

### 반영하지 않은 항목과 보고서 제안과 다르게 한 것

반영하지 않은 항목은 없다. 아래는 보고서 제안과 다른 방법을 택했거나 확인을 구현 단계로 넘긴 것이다.

- H5: 보고서는 pwsh 7을 쓰거나 이름을 파일로 넘기라고 했다. 이름을 명령줄에서 빼고 다섯 문자를 이스케이프하는 쪽을 택했다. 근거: pwsh 7 설치는 보장되지 않고(이 PC에서 7.7만 확인), 이스케이프는 powershell.exe 5.1에서도 동작함을 확인했다. powershell.exe 5.1의 실행 정책이 Restricted인 경우는 [미실측].
- H7: 보고서는 워크트리 레코드에 기록된 브랜치만 지우라고 했다. 미리보기 시점의 외부 터미널 관리 도구의 `worktree list`에서 얻은 브랜치(사용자가 확인하고 결정 21로 다시 확인한 목록)만 지우게 했다. 근거: 새 필드 없이 결정 16·21과 같은 목록을 쓰고, 직접 옮겨 온 워크트리(결정 17)도 같은 규칙으로 다룬다.
- H8: 보고서는 e2e 성공 경로 1건을 검토하라고 했다. 가짜 외부 터미널 관리 도구 실행 파일이 필요하고 가능한지 확인하지 못해(이전 외부 CLI 경로 환경 변수, [미실측]) e2e에는 두지 않았다. 단위와 시나리오 8단계가 같은 경로를 검증한다. → 작업 04g에서 cwd 스텁 방식으로 재서 e2e에 넣었다([[#e2e (Playwright + Electron, 기존 방식)]]).
- M8: 거르는 규칙을 정했다. 폴더 작업공간이 외부 터미널 관리 도구의 `worktree list`에 나오는지는 단위 6에서 실측했다(나온다, 숨겨도 나온다 — 실측 절).
- M9: 보고서의 두 선택지 중 터미널 id 기록을 택했다(세션을 워크트리 하나에 하나로 제한하지 않는다).
- M10: 보고서는 기본이 아닐 때만 넣는 방식도 허용했다. 분기를 늘리지 않으려고 항상 붙인다.
- M12: `npm root -g` 탐색은 측정하지 않아 쓰지 않고 두 경로 + 오류로 정했다.


## 반영 확인 리뷰 반영

> **당시 기록(제거됨 포함)**: 이 절은 해당 작업 시점의 구현 기록이다. 이후 제거된 것(`ProjectService.moveGroup`·`group:move`·그룹의 `parentRepo`·`프로젝트 없음` 그룹)은 현재 코드에 없다. 제거 목록은 [[10-architecture/projects-and-bots#제거된 경로]] 가 기준이다.

2026-12-06 반영 확인 리뷰(보고서 `C:/tmp/gpd-bots/review-03c.md`)에서 부분 반영으로 남은 7건(B2·H5·H10·M2·M10·L1·L4)과 새 지적 R1~R15를 문서·목업에 반영했다. 사용자 결정 R1·R2·R3은 SPEC-bots 결정 22·23·24로 확정됐다. 기록은 [[50-worklog/2026-12/2026-12-06]].

| ID | 반영 | 위치 |
| --- | --- | --- |
| R1 (B2·M2) | 앱이 기록한 세션만 방 참가자·삭제 대상이다. 그룹 워크트리 폴더 안에서 사용자가 띄운 세션도 제외한다. `recordedSessions`·delete 테스트·시나리오 대조군(2개)을 맞췄다 | 모듈별 변경, 데이터 모델, 삭제·이동, 검증 설계, SPEC 결정 22 |
| R2 (L4) | 허브가 미커밋 변경이 있는 워크트리도 스스로 판단해 삭제한다(사용자 확인 없음). SPEC-hub-orchestration §5·`:124`·미정 표, SPEC-ade 6번 8항을 한 문장으로 맞췄다 | SPEC 결정 23 |
| R3 | 그룹 편집 대화상자는 이름·프로젝트·메모·삭제를 모두 가진다. 프로젝트 그룹은 부모 저장소 입력이 없고 새 이름에 이름 규칙을 적용한다. `group:update` IPC를 더했다. 목업 `groupNameError`·`groupMoveError`(대소문자·`-` 형식·슬러그 비교) | 공개 API(IPC), 모듈별 변경, SPEC 결정 24, 목업 |
| R4 (H5) | `"`를 그룹·세션 표시·프로젝트 이름 검사에서 거부한다(powershell.exe 5.1 실측). SPEC·목업·테스트 사례를 맞췄다 | names.ts 행, 실행 인자 조립 6번, SPEC 규칙·오류 표 |
| R5 (M10) | `$env:GRAPH_PI_DATA_DIR='<dataDir>'; `의 폴더 경로도 같은 5자 이스케이프로 인용한다. `launch.test.ts`에 `'`·`’`가 든 폴더 사례 | 실행 인자 조립 3번, 변경 시 영향 범위 |
| R6 | 목업 방 참가자를 봇·허브·`M.roomSessions` 세션으로 제한했다 | 목업 `roomParticipants` |
| R7 | 프로젝트 그룹 허브의 목업 대화에서 외부 터미널 관리 도구의 `worktree create` 직접 호출을 `create-session`으로 바꿨다. `g-infra` 허브는 프로젝트가 생기기 전 옛 흐름이라 남기고 주석을 달았다 | 목업 데이터 |
| R8 | `mock/verify-planning.mjs`가 저장소에 설치된 `@playwright/test`로 돌고 경로 이스케이프 오류를 고쳤다. 실행 결과는 작업 일지 | 목업 |
| R9 | SPEC 결정 21 행의 결정 목록에 없던 문장을 지웠다 | SPEC 결정표 |
| R10 (L1) | `이미 있는 프로젝트 이름입니다.` 인용을 그룹 이름 중복 문구(`0eb691d:mock/index.html:2507`)에서 옮긴 것으로 바로잡았다 | SPEC 상태·오류 처리, 결정 19 |
| R11 (H10) | 시나리오 표에 3b(허브 질문: 고정 답 + 이어서) 행을 더했다 | 검증 설계 › 시나리오 |
| R12 | `group:create`는 "채널 등록 자체가 없음"으로 SPEC·설계를 통일했다 | SPEC 완료 조건, 검증 설계 e2e |
| R13 | 목업 삭제 대화상자에 `제외한 항목`(메인 워크트리·현재 브랜치), 설정 대화상자에 `모델 목록을 읽는 중입니다…`를 더했다 | 목업, `mock/COVERAGE.md` |
| R14 | 목업 그룹의 `parentRepo`는 프로젝트가 생기기 전 옛 부모 저장소 값(프로젝트 없음 그룹용)이고, 봇이 만든 프로젝트 그룹의 폴더는 `hubCwd = <프로젝트 폴더>\<그룹 슬러그>`(결정 9)로 구분했다 | 목업 데이터, `mock/_check.js` |
| R15 | 목업에서 허브 대화의 첫 메시지·후속 시각을 방의 `create-group` 줄(09:33·10:31) 뒤로 옮겼다 | 목업 데이터 |

## 구현 단계 기록 (작업 04a, 단위 5~8)

설계와 다르게 했거나 설계가 정하지 않은 곳을 구현하며 정한 것이다. 사용자가 정한 결정(결정표 1~24)을 바꾼 것은 없다.

### 단위 12 앞 — 이름 규칙 정리 (결정 27~30)
- `names.ts`: 예약어 검사는 `-` 형태로 바꾼 이름을 대소문자 무시로 `Bot`·`사용자`와 비교한다(`isReservedWord`). 세션 표시 이름이 비면 `DISPLAY_NAME_EMPTY_MESSAGE`(`이름을 입력하세요.`), 그룹 이름의 금지 문구는 `GROUP_NAME_FORBIDDEN_MESSAGE`(허브 없음), 세션 표시 이름은 기존 `NAME_FORBIDDEN_MESSAGE`(허브 있음)다. 그룹·프로젝트의 빈 값 문구는 SPEC이 이미 정한 `그룹 이름을 입력하세요.`·`프로젝트 이름을 입력하세요.`를 그대로 쓴다(결정 28은 세션 표시 이름의 빈 값에만 새 문구를 정한 것으로 읽었다).
- Windows 예약 장치 이름: `isWindowsReservedName(name)`은 `slugify(name)`과 이름의 첫 `.` 앞부분(`con.txt`→`con`)을 정규식 `^(con|prn|aux|nul|com[1-9]|lpt[1-9])$`(대소문자 무시)와 비교한다. 폴더는 슬러그가 정하므로 슬러그만 봐도 되지만 결정 29의 '확장자가 붙은 형태'를 이름에서도 본다. 검사 순서는 슬러그 빈 값 다음, 중복 앞이다(`validateGroupName`·`validateProjectName`). 세션 표시 이름에는 쓰지 않는다(폴더 이름이 아니다). 목업 `groupNameError`·`projectNameError`와 `verify-planning.mjs`도 같은 규칙이다.
- `mention.ts`: `parseLeadingMention(text, participants)`로 시그니처를 바꿨다. `@` 뒤 이름이 `participants` 중 하나의 `name`과 정확히 같을 때 `mention`이다(동작 변경 없음, `route.test.ts`의 `PARTICIPANTS.map(...)` 중복 제거).

### 단위 5 — 공유 순수 함수
- `RoomParticipant`는 설계 표의 `src/main/bots/room.ts`가 아니라 `src/shared/contract/bots.ts`에 둔다. 렌더러·메인이 같이 쓰는 `route.ts`(공유)가 이 타입을 받아야 하고, 공유 코드가 메인 코드를 가져올 수 없기 때문이다. `room.ts`는 이 타입을 가져다 쓴다.
- `parseLeadingMention`은 맨 앞 공백을 무시하고 `@`를 본다(채팅 입력창이 본문을 trim해 보낸다, `Composer.tsx`). 이름 뒤 본문은 앞 공백만 지우고 줄바꿈은 그대로 둔다. `@`만 있으면 `unknown`(`typed: ''`)이다.
- `routeUserInput`: 멘션이 없으면 `Bot`(결정 4)에게 보낸다. 참가자에 `Bot`이 없으면 받는 이름을 찾을 수 없다는 오류다. `@사용자`는 `사용자에게는 보낼 수 없습니다.`다. 삭제된 세션·다른 프로젝트 그룹은 `participants`에 없으므로 같은 `unknown` 오류가 된다(결정 22).
- (결정 27~30으로 바뀜) `validateDisplayName`의 빈 값 문구와 예약어 비교는 위 '단위 12 앞 — 이름 규칙 정리' 절을 따른다. 그룹 이름 `허브`는 허용한다(예약어는 `Bot`·`사용자`뿐, 세션 표시 이름만 `허브`도 막는다).
- `nextDisplayName`은 `-` 형태로 바꾼 이름을 대소문자 구분해 비교한다. `validateGroupName`만 `-` 형태와 slug를 대소문자 무시로 비교한다(결정 15·M3).

### 단위 6 — 실행 조립
- `LaunchRequest`에 `systemPrompt`·`firstPrompt`를 더했다(설계 시그니처는 파일을 쓴다고만 했고 내용을 받는 곳이 없었다). 값은 문자열이거나 세션 id를 받는 함수다(지시문이 자기 세션 id를 담는다, 설계 '봇·허브 실행 인자 조립 위치' 1번).
- `launchRoleSession`의 의존은 `LaunchDeps = { dataDir, roleModels, createTerminal }`이다. 파일 쓰기는 직접 하고(`node:fs`) 터미널 생성만 주입한다. 호출하는 곳(후속 단위)이 `외부 연동 서비스.createTerminal`과 `Settings.roleModels`를 넘긴다.
- 세션 id는 `^[A-Za-z0-9][A-Za-z0-9._-]*$`만 받는다(`launch/<id>/` 경로와 쉘 인자에 쓰이므로 경로 이탈·제어 문자를 막는다). 새 id는 `crypto.randomUUID()`다(외부 터미널 관리 도구가 만드는 에이전트 세션 id도 uuid, 실측 7.C 4번).
- 재개 파일 번호는 폴더에 있는 `resume-<n>.md` 중 가장 큰 번호 + 1이다. 새 시작이 아닌 재개에서 시스템 프롬프트를 새로 주지 않으면 이전 `system.md`를 다시 넘긴다. 정상 모델로의 재개 동작은 [미실측]이다.
- 오류는 던지지 않고 `{ ok: false, error }`로 돌려준다(인용이 거부한 값·잘못된 id·터미널 생성 실패). 이 경우 터미널을 만들지 않는다.
- 실행 파일 이름은 에이전트 런타임다. 실행 정책이 Restricted인 PC에서는 막힌다(실측 — 단위 6). 지원 범위는 결정 26이 정했다(Restricted 지원 안 함, 알려진 제한).

### 단위 7 — 모델 목록·설정
- `listPiModels`는 `에이전트 런타임 --list-models` 표의 머리글(`provider model …`) 아래 줄에서 앞 두 칸을 `provider/model`로 잇는다(`:free` 접미사 유지). 머리글이 없는 출력(오류 문구)은 빈 목록이다. 실제 에이전트 런타임 1.6.1로 읽으면 161개(실측 7.C 7번과 같음), 첫 읽기 약 15초(Node 직접 실행), 두 번째부터 캐시라 즉시다.
- 첫 성공만 캐시하고 실패는 캐시하지 않는다(다음 호출이 다시 시도한다). 동시에 부르면 한 번만 실행한다. 어떤 실패도 던지지 않고 `{ ok: false, error }`다.
- `GP_PI_BIN`은 에이전트 런타임 실행 파일이 아니라 `cli.js` 파일 경로다(에이전트 런타임·`cmd 래퍼(.cmd)`는 `execFile`이 못 띄운다, 실측 7.C 7번). 파일이 없으면 다음 후보(`%APPDATA%\npm\node_modules\런타임 패키지\dist\bundle\cli.js`)로 넘어간다.
- `Settings.roleModels`는 `app:settings:set`에서 통째로 바뀐다(슬롯 단위 병합 없음, 설정 대화상자가 5칸을 한 번에 보낸다). `roleModels`를 안 보낸 patch는 저장값을 지우지 않는다. `store`는 읽기·쓰기에서 `roleModels`를 복사해 돌려준다(기본값 객체와 호출자가 같은 객체를 쓰지 않게).
- `Settings.lastProjectId`와 `ViewId`의 `'bots'`는 이 단위에서 더하지 않았다(프로젝트·방 화면 단위에서 더한다).

### 단위 8 — 설정 대화상자
- 진입점은 상단 헤더 오른쪽 `설정` 버튼(`#settings-open`, `btn ghost`)이다. 기존 `배경` 토글은 그대로 두고 그 뒤에 둔다(목업에는 `배경` 토글이 없다). `DialogHost`에 종류 `settings`(제목 `앱 설정`, `dialog-wide`)를 더했다.
- `SettingsDialog`는 목업과 같은 네이티브 `<select>` 10칸(`#dlg-role-<slot>-model`/`-thinking`, `aria-label` `<라벨> 모델`·`<라벨> 사고 수준`)과 `취소`·`저장`이다. 열 때 `models:pi`를 부른다(메인이 첫 성공을 캐시하므로 다시 열면 바로 나온다). 읽는 동안 `모델 목록을 읽는 중입니다…`(`role="status"`), 실패하면 `모델 목록을 불러오지 못했습니다: <사유>`(`role="alert"`)를 보이고, 이미 저장한 모델 값은 선택지에 남긴다. 대화상자는 로딩 중에도 막히지 않는다.
- `저장`은 `AppActions.setRoleModels(models)`로 5칸을 통째로 보낸다(`app:settings:set`). 화면의 `settings` 상태는 즉시 바뀐다. 취소는 초안(draft)을 버린다.
- 목업과 다른 점: (1) 목업의 데모 버튼(`목록 읽는 중 예시`·`목록 실패 예시`)은 화면에 상태를 보여 주려는 장치라 실제 앱에 없다. (2) 목업의 저장 토스트 `역할별 모델 저장 — 새로 시작하는 세션부터 적용됩니다`는 실제 앱에 토스트 구성요소가 없어 넣지 않았다(저장하면 대화상자가 닫히고, 적용 시점은 대화상자 안내 문구가 알린다). 토스트는 띄우지 않는 것으로 결정 25가 확정했다. (3) `.role-grid`·`.rg-h`·`.move-err` 모양은 `src/renderer/src/styles/dialog.stylex.ts` 로 옮겼다(P12 에서 `mock.css` 삭제).
- e2e `e2e/role-models.spec.ts`는 `GP_PI_BIN`이 가짜 `cli.js`(2초 뒤 표 출력)를 가리켜 에이전트 런타임 없이 돌린다. 실패 시나리오는 없는 파일 + 빈 `APPDATA`로 경로를 못 찾게 한다.
- e2e 는 진짜 에이전트 런타임을 부르지 않는다: Playwright 전역 준비 `e2e/global-setup.ts` 가 가짜 에이전트 런타임을 둔다(상세는 그 파일 주석).

## 구현 단계 기록 (작업 04b, 단위 9~11)

설계와 다르게 했거나 설계가 정하지 않은 곳을 구현하며 정한 것이다. 사용자가 정한 결정(결정표 1~26)을 바꾼 것은 없다.

### 단위 9 — 프로젝트 저장소·경로·계약
- `GroupStore.create`가 `projectId?`를 받는다. 설계는 `setProject`만 말했지만, 그룹을 만든 뒤 따로 옮기면 그 사이 다른 읽기가 `프로젝트 없음`으로 본다. 그래서 만들 때 한 번에 정한다. `setProject(groupId, projectId)`는 그룹 이동(결정 17)용으로 둔다. 둘 다 없는 그룹 id에는 아무것도 쓰지 않는다.
- 새 `GroupRecord` 필드(`projectId`·`sessionRoles`·`sessionTerminals`·`hubRepoId`)는 `withDefaults`가 채운다. 손상된 값(문자열이 아닌 `projectId`, 알 수 없는 역할, 문자열이 아닌 터미널)은 버리고 기본값(`null`·`{}`)으로 읽는다. 파일 `version: 1`은 그대로다.
- `validateRepoList(repos, usedRepoPaths, mode)`는 `mode`(`create`·`edit`)로 빈 목록 문구를 가른다(생성 `저장소를 하나 이상 추가하세요.`, 편집 `저장소를 하나 이상 남기세요.`, SPEC 상태·오류 표). `validateRepoAdd(repoPath, projects, currentRepos)`는 설계 시그니처의 `외부 저장소 폴더 이름 목록` 대신 이미 추가한 저장소 목록을 받는다. 외부 터미널 관리 도구 저장소 폴더 이름과의 겹침은 프로젝트 **이름**을 검사할 때만 센다(`takenFolderNames`, SPEC 상태·오류 표의 세 번째 줄과 같다). 저장소를 추가할 때는 프로젝트 슬러그와의 겹침만 본다.
- 프로젝트 이름은 `/`를 허용하고(폴더는 슬러그가 정한다) `"`·제어 문자(유니코드 `Cc` 범주)만 막는다. 그룹·세션 이름 검사(`names.ts`)와 달리 `/`는 허용한다(SPEC 규칙, 결정 24의 이름 규칙은 그룹·세션에만 적용).
- 계약: `Project`·`ProjectRepo`를 `src/shared/contract/bots.ts`에 둔다. `ProjectRecord`는 `Project`와 같은 모양이고 `AppStatus.projects`가 그대로 싣는다(렌더러가 안 쓰는 `folderRepoId`·`botTerminalId`도 포함 — 따로 투영하면 같은 모양을 두 번 관리하게 된다). `GroupSummary.projectId`를 더했다. `RoomEntry`·`BotsRoomView`·`ProjectDeletePreview`는 그것을 쓰는 단위(13~16)에서 더한다.
- `paths.ts`: `workspacesDir()`(env `GRAPH_PI_WORKSPACES_DIR`, 없으면 `이전 외부 작업공간`), `projectsFile()`, `projectsDir()`, `projectStateFile(projectId)`, `launchDir(sessionId)`를 더했다. `paths.test.ts`가 `launchDir`이 `launchDirOf`와 같은 경로인지 본다. `projectStateFile`이 하네스 패키지의 같은 규칙인지는 단위 10 테스트가 본다.
- `registerIpc`는 `projects: ProjectStore`를 받고 `app:status`가 `projects`를 싣는다. 프로젝트를 만들고 지우는 IPC는 이후 단위(12~)에서 더한다.

### 단위 10 — 하네스 프로젝트 범위
- 봉투 타입: 설계 문구는 `groupId?`/`projectId?` 정확히 하나다. 계약 `HarnessEnvelope`는 둘 다 선택으로 두고(`groupId?`·`projectId?`), 둘 중 하나만 있어야 한다는 규칙은 쓰기(`makeEnvelope`)와 읽기(저장소 `isRecord`)가 런타임에 지킨다. 합 타입(둘 중 하나를 타입으로 강제)은 `{ ...record, status }` 같은 기존 스프레드를 수십 곳에서 깨뜨려 쓰지 않았다. 대신 그룹 범위에서만 쓰는 레코드(Goal·List·Loop·Audit·Todo)는 `GroupEnvelope`(`groupId: string` 필수)를 써서 기존 소비자의 타입을 그대로 둔다. 질문·메시지·보드 조작만 두 범위에서 쓴다(`AgentCommandRecord`가 `HarnessEnvelope`).
- `makeEnvelope`는 오버로드 셋이다: `EnvelopeInput`(그룹) → `GroupEnvelope`, `ProjectEnvelopeInput`(프로젝트) → `ProjectEnvelope`, 합집합 → `HarnessEnvelope`. 둘 다·둘 다 없음은 `봉투에는 groupId 와 projectId 중 정확히 하나가 필요합니다`, 빈 `projectId`는 `projectId 는 비어 있을 수 없습니다`로 던진다(검토 L5). 읽기에서는 둘 다 있거나 없거나 `projectId`가 빈 줄을 깨진 줄로 세어 `warnings`에 올린다. `questionRecord`·`messageRecord`·`commandRecord` 빌더만 `ProjectEnvelopeInput`도 받는다.
- 저장소: `createHarnessStore({ dataDir, scope: 'group' | 'project' })`. 메서드 첫 인자는 범위 id이고, 프로젝트 범위는 `<dataDir>/projects/<projectId>/state.jsonl`(`projectStateFile`)이다. 없는 파일의 스냅샷은 `availability: 'missing'`에 `projectId`만 채우고(`groupId`는 `''`), 앱 쪽 `src/main/paths.ts`의 `projectStateFile`과 같은 경로인지 `cli-project.test.ts`가 본다.
- CLI 범위 플래그: `scopeFlagLines`가 `--group`·`--project` 중 정확히 하나를 요구한다(둘 다: `--group 과 --project 는 함께 쓸 수 없습니다`, 둘 다 없음: `--group 또는 --project 값이 필요합니다`, 빈 `--project`: `--project 값이 필요합니다`). `--project`에서는 `command`·`say`·`ask`·`show`만 허용하고 나머지는 `--project 범위에서는 <명령> 명령을 쓸 수 없습니다`(exit 2, 아무것도 쓰지 않음).
- `ask` 선택지 검사: `askOptionLines`가 비어 있지 않은 `--option`이 하나도 없으면 종료 코드 2로 거부한다(`--option 값이 필요합니다`). 규칙의 근거는 [[30-specs/SPEC-hub-orchestration]] `### 8. 에이전트 질문`이 정한다.
- `command`의 action별 플래그 표(`ACTION_FLAGS`, `commandFlagLines`): 기존 네 action은 이전처럼 `--target` 필수이고 새 플래그(`--preset`·`--prompt`·`--role`·`--repo`)를 쓰지 않는다(조용히 버리지 않고 `--x 는 <action> 에서 쓰지 않습니다`로 거부). `create-group`(프로젝트 범위) `--value`·`--preset`·`--prompt` 필수, `create-session`(그룹 범위) `--role`·`--value`·`--repo`·`--prompt` 필수에 `--target` 선택. 범위가 다르면 `create-group 는 --project 범위 명령입니다`처럼 거부한다. 기록은 `target`(create-group은 `''`)·`value`와 추가 필드 `args: { preset?, prompt?, role?, repo? }`다.
- 앱 실행기(`src/main/harness/commands.ts` `planCommand`)는 `create-group`·`create-session`을 아직 실행하지 않고 `<action> 요청을 실행하는 기능이 아직 없습니다`로 거부(`refuse`)한다. 조용히 성공 처리하지 않는다. 실행기는 단위 15·16에서 붙는다.
- `show --project`는 새 파일 `packages/harness/src/project-view.ts`가 만든다(설계 표에 없던 파일). 앱이 쓰는 `projects.json`·`groups.json`을 읽기만 하고 JSON으로 `project`(id·이름·폴더·저장소 경로·봇 세션 id), `groups`(그 프로젝트 것만: id·이름·`<그룹>/허브`·프리셋·허브 폴더·워크트리 id/경로/현재 브랜치·그룹 범위 명령 결과), `snapshot`(프로젝트 범위 기록: create-group 결과·메시지·질문)을 낸다. 프로젝트 정의 파일이 없거나 프로젝트 id를 못 찾으면 상태 오류(exit 1)다. 그룹 정의 파일이 없으면 그룹이 없는 프로젝트로 본다. 브랜치는 `git -C <경로> branch --show-current`이고 못 읽으면 `null`이다.
- `cli-help.ts`: 공통 플래그에 `--project`, `command`·`say`·`ask`·`show` 사용법·플래그·예시를 더했다. `cli-help.test.ts`가 `command`·`say`·`ask` 도움말 예시를 그대로 실행해 성공하는지 본다.
- 이름 `--to`: 프로젝트 범위의 `say --to`는 방 이름(`Bot`·`<그룹>/허브`·`사용자`)을 그대로 저장한다. 이름을 세션 id로 푸는 일은 앱의 방 모듈(단위 13 이후)이 한다.

### 단위 11 — 봇 세션 제외·다중 펌프·푸시 그룹 태그
- `lineage.ts` `GroupSessionsOptions.excludeSessionIds`: 목록에 든 세션 id는 계보에서 아예 뺀다(허브 지정이나 그룹 폴더 안에 있어도). `pi/index.ts`의 `sessions(groupId, roots, hubSessionId?, excludeSessionIds?)`가 그대로 넘긴다. 재현 테스트 `lineage.test.ts`: 제외하지 않으면 프로젝트 폴더의 봇 세션이 두 그룹 모두의 허브(`isHub`)로 잡힌다(B2). 앱은 `ipc.ts`의 `excludedFor(groupId)`로 그 그룹 프로젝트의 `botSessionId`를 넘긴다(`pi:sessions`·`rememberSessions`·`deliverMessages`·`resumeAfterAnswer`의 네 호출). 프로젝트 없음 그룹은 뺄 것이 없다. 사용자가 프로젝트 폴더에서 직접 시작한 에이전트 세션은 설계가 정한 대로 뺄 대상이 아니다(앱 기록 세션만 방 참가자, 결정 22 — 계보 표시만의 문제다).
- 규칙은 새 파일 `src/main/state/pump-targets.ts`의 순수 함수로 두고 `pump-targets.test.ts`가 본다(설계 표에 없던 파일, `ipc.ts` 안의 클로저로는 테스트할 수 없어 뺐다): `pumpGroupIds`(삭제 중인 프로젝트의 그룹만 거른 모든 그룹), `isGroupPaused`, `excludedSessionIds`, `shouldEnsureHub`.
- 펌프(`deliverCommands`·`deliverMessages`·`deliverAudits`)는 `lastGroupId` 하나가 아니라 `pumpGroupIds(groups.list(), projects.list())`의 모든 그룹을 돈다. 상태 파일 변경 감시(`sync`)도 같다. 한 주기가 3초를 넘을 수 있어 `syncing`으로 겹치지 않게 하고 그룹 하나의 실패(`catch`)가 나머지를 막지 않는다. 세 `deliver*`와 `ensureHub`는 `isPaused(groupId)`(삭제 중 `deleting`)면 바로 돌아온다. `deleting`을 켜는 쪽은 단위 14다.
- **설계와 다르게 한 것 — 허브 재생성(`ensureHub`) 범위**: 설계 문구는 펌프를 모든 그룹으로 넓히는 것이지만 `rememberSessions`가 `ensureHub`도 부른다. 그대로 넓히면 프로젝트 없음(옛) 그룹의 허브가 사라진 상태일 때 앱을 켜자마자 그 그룹마다 새 에이전트 런타임 터미널을 띄울 수 있다. 그래서 `sync`는 `shouldEnsureHub`로 `ensureHub`를 가린다: 프로젝트 소속 그룹은 선택과 무관하게, 프로젝트 없음 그룹은 선택된 그룹만(이전 동작). `pi:sessions`·`recordLaunch`처럼 `rememberSessions`를 직접 부르는 기존 경로는 그대로 `ensureHub`한다. 프로젝트 소속 그룹의 허브 재생성은 단위 12 이후 `launchRoleSession`으로 바뀐다.
- 푸시 계약: `PushEvent`의 `harness`는 `{ type: 'harness'; groupId; snapshot }`이다. 메인의 다섯 푸시(`deliverMessages`·`executePendingCommands`·`deliverAudits`·`syncGroup`·`harness:answer`)가 모두 그룹 id를 싣는다. 렌더러 리듀서(`app-store.tsx` `case 'harness'`)는 `acceptsHarnessPush(선택된 그룹, 푸시의 그룹)`(`state/harness-push.ts`, `harness-push.test.ts`)일 때만 스냅샷을 적용한다. 그룹이 바뀔 때의 `harness:snapshot` 읽기와 `loadHarness`도 그룹 id를 싣는다.
- 비용: 처음에는 그룹 N개이면 `sync` 한 주기에 세션 디렉터리 스캔을 N번 돌았다. 검토 04b M1에서 한 주기에 한 번으로 줄였다(아래 `배치 B 검토 반영`).
- 프로젝트 범위 명령·메시지 전달(`deliverProjectMessages`)과 `executePendingCommands`의 프로젝트 범위 확장은 단위 15·16이다.

### 배치 A 검토 반영 (review-04a)

`C:/tmp/gpd-bots/review-04a.md`(높음 0·중간 2·낮음 11)를 반영했다. 고친 것은 재현하는 단위 테스트를 먼저 두었다.

| ID | 결과 | 내용 |
| --- | --- | --- |
| M1 | 고침 | 재개 프롬프트 파일을 `wx`(없을 때만 생성)로 쓰고 `EEXIST`면 다음 번호로 넘어간다(`launch.ts` `writeResumeFile`). 세 재개를 `Promise.all`로 겹쳐 부르는 테스트가 세 파일이 서로 다른 내용으로 남는지 본다 |
| M2 | 고침 | 설정 저장 실패를 사용자에게 보인다. `SettingsStore.set`은 파일에 쓴 뒤에만 메모리 값을 바꾸고 쓰기 실패는 던진다. `setRoleModels`는 `app:settings:set` 결과를 기다려 실패 사유를 돌려주고, 대화상자는 닫지 않고 `설정을 저장하지 못했습니다: <사유>`(`role="alert"`)를 보인다. 화면의 설정 값도 바꾸지 않는다. 토스트는 쓰지 않는다(결정 25). 마지막 그룹 기억(`saveLastGroup`)은 보조 저장이라 실패해도 그룹 만들기를 막지 않는다. SPEC 상태·오류 표·목업(`#dlg-settings-save-error`)·e2e(`role-models.spec.ts` 세 번째 시나리오)를 같이 고쳤다 |
| L3 | 고침 | `pickTerminalHandle`·`pickRepoId`가 실측 키(`terminal.handle`·`repo.id`)만 읽는다. 추측 키를 받던 테스트는 "받지 않는다"로 바꿨다 |
| L4 | 설계에 적음 | `hideRepo`·`closeTerminal`·`registerFolder`는 인터페이스일 뿐 호출부가 없다. 호출하는 단위(12 이후)는 앱이 기록한 `folderRepoId`·`hubRepoId`·터미널 핸들만 넘긴다(삭제 안전, 결정 16·21·22). 호출부와 함께 테스트한다 |
| L5 | 고침 | `findCli()`를 `try` 안으로 옮기고 `pending`은 `finally`에서 비운다. 던지는 `findCli` 테스트가 다음 호출의 재시도를 본다 |
| L6 | 고침 | `parseListModels`는 머리글과 칸 수가 같은 줄만 읽는다(실제 에이전트 런타임 1.6.1 162줄이 모두 6칸, 읽은 모델 161개 그대로). `warning: foo bar`·`Update available: …` 줄은 모델이 아니다 |
| L7 | 고침 | 저장소가 모델 문자열의 `"`·제어 문자를 `null`로 좁힌다(`launch.ts`가 거부하는 값과 같은 규칙). `:free` 값은 그대로다 |
| L8 | 고침 | 테스트의 PowerShell shim 경로도 `'`류 5자 인용을 쓴다. shim은 실제 `PowerShell 래퍼(.ps1)`이 아니라 함수이고 `PowerShell 래퍼(.ps1)` 경유 실행은 [미실측]이라고 테스트 주석에 적었다 |
| L9 | 고침 | `findPiCli`에 `shortcut:` 주석(npm 전역 경로를 바꾼 PC는 못 찾는다, `npm root -g` 측정 뒤 후보 추가)을 달았다 |
| L1 | 고침(결정 27) | 예약어 `Bot`·`사용자` 검사를 대소문자 무시로 바꿨다(`bot`·`BOT` 거부). 중복 검사와 같은 기준이다 |
| L2 | 고침(결정 28) | 세션 표시 이름이 비면 `이름을 입력하세요.`(`DISPLAY_NAME_EMPTY_MESSAGE`). 그룹 이름 금지 문구에서 `허브`를 뺐다(`GROUP_NAME_FORBIDDEN_MESSAGE`, 그룹 `허브`는 허용). 세션 표시 이름 문구는 `허브`를 말한다. 그룹·프로젝트 이름의 빈 값 문구는 SPEC이 따로 정해 둔 그대로다 |
| L10 | 고침(결정 30) | `parseLeadingMention(text, participants)`가 `participants`에서 이름을 뽑는다. `routeUserInput(parsed, participants)`와 같은 목록 하나를 보며 동작은 같다 |
| L11 | 고침(결정 29) | `isWindowsReservedName`(`names.ts`)이 슬러그와 첫 `.` 앞부분을 `CON`·`PRN`·`AUX`·`NUL`·`COM1–9`·`LPT1–9`(대소문자 무시)와 비교한다. `validateGroupName`·`validateProjectName`이 `Windows에서 쓸 수 없는 이름입니다.`로 거부한다. 실제 Windows에서 `con` 폴더를 만들어 본 측정은 하지 않았다 [미실측] |

### 배치 B 검토 반영 (review-04b)

`C:/tmp/gpd-bots/review-04b.md`(높음 2·중간 3·낮음 7)를 반영했다. 고친 것은 재현하는 단위 테스트를 먼저 두었다.

| ID | 결과 | 내용 |
| --- | --- | --- |
| H1 | 고침 | 읽을 수 없는 `projects.json`·`groups.json`을 빈 목록으로 읽고 다음 쓰기에서 덮어쓰던 것을 막았다. 공통 도구 `state/json-file.ts`(`loadJsonFile`·`createSerialWriter`·`createCommitter`)를 두 저장소가 함께 쓴다. 파일이 **없을 때만**(`ENOENT`) 처음 실행으로 보고, 깨진 JSON·읽기 오류·모양이 다른 JSON(루트가 객체가 아니거나 목록이 배열이 아님)은 원본을 그대로 두고 옆에 `<파일>.broken-<밀리초>` 복사본을 남긴 뒤 쓰기를 모두 거부한다(`<파일> 을 읽을 수 없어 저장하지 않습니다(<사유>). … 복사본: <경로>`). `ProjectStore.loadError()`·`GroupStore.loadError()`가 사유를 알려 주고 `main/index.ts`가 시작할 때 `console.error`로 남긴다. 화면에 오류를 띄우는 것은 정하지 않았다 — 지금은 로그뿐이며, 화면 표시는 SPEC 결정이 필요하다 |
| H2 | 고침 | `show --project`가 `groups.json` 읽기 실패를 "그룹 없음"으로 돌리지 않는다. `ENOENT`일 때만 빈 목록이고, 깨졌거나 읽을 수 없거나 모양이 다르면 상태 오류(exit 1)다(`project-view.ts` `readJson`이 `missing`을 돌려준다) |
| M1 | 고침 | `sync` 한 주기에 폴더 스캔을 한 번만 한다. `PiService.sessions(…, { reuseScan })` — 주기의 첫 그룹이 스캔하고 나머지는 그 결과로 계보만 다시 계산한다. 같은 세션 목록은 `createChangeGate`(`pump-targets.ts`)로 거르고 바뀔 때만 렌더러에 `sessions`를 보낸다(렌더러는 그룹을 고를 때 `pi:sessions`로 직접 읽는다). 실측: 세션 파일 1,621개에서 스캔 첫 회 약 2.5초, 이후 약 150ms(헤더 캐시). 그룹 10개이면 주기당 스캔이 약 1.5초에서 약 150ms로 준다. 다중 그룹 앱 e2e는 단위 15 이후이며 그룹이 많을 때의 실제 지연은 [미실측] |
| M2 | 고침 | `deliverAudits`가 그룹별로 겹쳐 돌지 않는다(`createExclusiveRunner`). 시작이 3초보다 오래 걸려도 다음 주기가 같은 감사를 다시 띄우지 않는다. `runningCommands`(명령 실행)는 이미 같은 방식이다 |
| M3 | 고침 | 쓰기 큐가 한 번 거부되면 영영 막히던 것을 고쳤다(`createSerialWriter`: 큐는 실패를 삼키고 호출자에게만 거부를 돌려준다). 쓰기가 실패하면 메모리를 마지막으로 디스크에 쓴 상태로 되돌린다(그 사이 다른 변경이 이어졌으면 되돌리지 않는다) |
| L1 | 고침 | 봉투의 `groupId`가 빈 문자열이면 거부한다(`groupId 는 비어 있을 수 없습니다`, `projectId`와 같은 형태) |
| L2 | 고침 | `project-view.ts` 오류 문구를 `프로젝트 정의를 읽을 수 없습니다`·`그룹 정의를 읽을 수 없습니다`로 고쳤다 |
| L3 | 고침 | `GroupStore`의 세터가 비동기 `read()`를 거치며 같은 틱에 부른 두 변경이 서로 덮어쓰던 것을 동기 읽기로 바꿔 막았다. 동시 세터 테스트가 네 변경이 모두 남는지 본다 |
| L4 | 고침(결정 32) | 프로젝트 그룹은 `groupSessions`의 `hubByIdOnly`로 허브를 기록된 세션 id로만 판정한다. 프로젝트 폴더(허브 폴더의 상위)에서 사용자가 직접 띄운 세션은 어느 그룹의 허브로도, 계보에도 잡히지 않는다. 처음에는 정책 미정이라 조정자에게 올렸고 결정 32로 정해졌다 |
| L5 | 고침(단위 13) | `setBot`의 호출부가 없어 `excludedSessionIds`가 항상 빈 목록이었다. 단위 13의 봇 시작이 시작 전에 `setBot`을 부르고, `service.test.ts`가 저장된 id와 계보 제외를 함께 고정한다 |
| L6 | 단위 15·16에서 | `terminalIdFor`가 `group.sessionTerminals`를 먼저 보게 하는 것은 `setSessionTerminal`을 부르는 단위 15·16에서 같이 고친다 |
| L7 | 고침 | 하네스 `paths.ts`의 `groupStateFile`·`projectStateFile`이 `store.ts`의 같은 이름 함수를 부른다. 경로 규칙의 정의는 한 곳이다 |

## 구현 단계 기록 (작업 04c, 단위 12~15)

> **당시 기록(제거됨 포함)**: 이 절은 해당 작업 시점의 구현 기록이다. 이후 제거된 것(`ProjectService.moveGroup`·`group:move`·그룹의 `parentRepo`·`프로젝트 없음` 그룹)은 현재 코드에 없다. 제거 목록은 [[10-architecture/projects-and-bots#제거된 경로]] 가 기준이다.

### 단위 12 — 프롬프트

`src/main/preset.ts`에 봇·프로젝트 허브·역할 세션 지시문을 더했다. 지시문은 문자열을 만들 뿐 명령을 실행하지 않는다. 테스트는 전문 스냅샷이 아니라 핵심 계약 문장을 `includes`로 고정한다(`preset.test.ts`).

| 함수 | 용도 |
| --- | --- |
| `botSystemPrompt(ctx)`·`botFirstPrompt(ctx)` | 봇. `--append-system-prompt`로 시스템 지시, `@first.md`로 첫 입력("요청을 기다려라") |
| `hubSystemPrompt(ctx)`·`hubFirstPrompt(ctx)` | 허브. 당시 구현은 `HubContext.project`(옵션)가 있으면 프로젝트 그룹 허브, 없으면 이전과 같은 `프로젝트 없음` 허브(결정 11)였고 시스템 지시 + 첫 입력을 한 번에 주는 `hubInitialPrompt(ctx)`도 있었다. 프로젝트 없는 분기와 `hubInitialPrompt`는 제거되었다(ADR-0014, [[10-architecture/projects-and-bots#제거된 경로]]) |
| `roleSystemPrompt(ctx)`·`roleFirstPrompt(instruction)` | 기획자·구현자·리뷰어. 첫 입력은 허브가 `create-session --prompt`로 준 지시 그대로 |
| `presetInstruction(kind, projectGroup)` | 프로젝트 그룹이면 워크트리·세션 단계를 `create-session`으로 안내 |

- 프로젝트 그룹 허브 지시문에는 외부 터미널 관리 도구의 `worktree create`가 없다(검토 H2). "워크트리를 외부 터미널 관리 도구 명령으로 직접 만들지 않는다"고만 적는다. 봇 지시문에도 없다.
- 봇·허브 지시문에 도구 제한(`read`·`edit`·`write`를 앱이 막음, bash로 우회 금지), `say --to 사용자` 의무(결정 14), 병합 규칙(사용자 요청·승인 뒤에만, 충돌 시 `git merge --abort`, 정리 전 `ask`)을 넣었다. 허브에는 결정 23의 "미커밋 변경이 있는 워크트리도 스스로 판단해 지울 수 있다, 사용자 확인 없음"을 넣었다.
- 이름 규칙(결정 15): 공백은 `-`로 쓴다는 한 줄을 봇·허브·역할 세션에 넣었다.

설계 문서·SPEC와 다르게 한 곳(근거):

| 항목 | 정한 것 | 근거 |
| --- | --- | --- |
| 역할 세션 결과 보고의 `--to` | 허브의 **세션 id**(결정 34로 확정) | 그룹 범위 `say --to`는 세션 id를 받는다(`cli.ts`가 `toSessionId`로 저장하고 사람이 읽는 이름은 방에서 앱이 푼다). SPEC 문구의 "허브에게 say"는 같은 뜻이며, 허브 이름 해석은 프로젝트 범위 `say`(단위 16)의 일이다 |
| 봇 `create-group --prompt` | `manual`도 비우지 않는다고 안내 | 하네스 CLI가 빈 `--prompt`를 거부한다(`ACTION_FLAGS`). 비어 있어도 되는 Manual은 앱의 "새 그룹" 흐름에 있었고, 봇 명령은 한 줄이라도 보낸다 |
| 명령의 `--writer` | 프로젝트 지시문은 세션 id를 쓴다(허브·봇) | 프로젝트 범위 메시지의 보낸 이를 `<그룹>/허브`·`Bot` 이름으로 풀려면 세션 id가 필요하다. `프로젝트 없음` 허브는 이전처럼 `--writer hub` |

### 단위 13 — 프로젝트 서비스

`src/main/projects/service.ts`에 만들기·편집·봇 시작·재시작을 넣었다. 외부 터미널 관리 도구·파일·git·에이전트 런타임은 `ProjectServiceDeps`로 받고(`wire.ts`가 실제 구현), 순서와 검증은 service에 있다. `ipc.ts`는 채널 `project:create`·`project:update`·`project:restart-bot`을 받아 서비스를 부르고 상태를 다시 보낸다. 주기 동기화(`sync`)는 그룹 뒤에 삭제 중이 아닌 프로젝트마다 `ensureBot`을 돈다.

| 함수 | 동작 |
| --- | --- |
| `create({ name, repos })` | 이름(앞뒤 공백 제거)·저장소 목록·`git rev-parse --show-toplevel`(저장소 루트와 같은 경로) 검증 → 외부 터미널 관리 도구 연결 확인 → `<작업 폴더 루트>/<슬러그>` 만들기 → `registerFolder` → 레코드 저장 → 봇 시작. 봇 시작이 실패해도 프로젝트는 남고 `botError`를 준다(다시 시작 버튼으로 복구) |
| `update({ projectId, name, repos })` | 이름과 저장소만 바꾼다. 슬러그·폴더·봇 세션은 그대로. 새로 넣는 저장소만 git 검사. 워크트리가 쓰는 저장소는 빼지 못한다(`워크트리 N개가 사용 중이라 제거할 수 없습니다`) |
| `restartBot(projectId)` | 옛 터미널을 닫고 같은 세션 id로 시작한다. 세션 파일이 있으면 `resume`(같은 `--session-id` + `@resume-<n>.md`), 없으면 처음부터 |
| `ensureBot(projectId, active)` | 허브와 같은 `planHub` 판정(프로젝트 폴더가 cwd인 세션 채택, 1분 재시도 간격). 삭제 중인 프로젝트·외부 터미널 관리 도구 미연결이면 건너뛴다(검토 M7) |

정한 것과 설계 문서와 다른 곳(근거):

| 항목 | 정한 것 | 근거 |
| --- | --- | --- |
| 봇 세션 id 저장 시점 | 시작 **전**에 `setBot`으로 저장 | 시작이 실패해도 계보 제외(`excludedSessionIds`)와 재시도가 같은 id를 쓴다(검토 L5). 테스트가 저장된 id와 `groupSessions`의 제외를 함께 고정한다 |
| 봇 세션 id 형식 | `randomUUID()` | `에이전트 런타임 --session-id`가 받는 형식(설계 실측 7.C 2번) |
| 이름 | 앞뒤 공백을 지우고 저장 | 이름 비교·슬러그가 공백에 흔들리지 않게 한다. SPEC는 공백 처리를 정하지 않았다 |
| 작업 폴더 겹침 | 슬러그를 외부 터미널 관리 도구 저장소 폴더 이름 + 작업 폴더 루트의 실제 폴더 이름과 비교 | 검토 B3. 외부 터미널 관리 도구 워크트리 폴더가 같은 루트에 있을 수 있다 |
| 저장소의 외부 터미널 관리 도구 repo id | 외부 터미널 관리 도구 `project list`의 `repoIds[0]`를 경로로 찾아 저장, 없으면 `null` | 외부 터미널 관리 도구에 없는 저장소는 단위 15 `create-session`이 처음 쓸 때 등록한다([미실측]: 폴더 저장소가 `project list`에 나오는지) |
| 저장소 사용 여부 | `usedRepoPathsOf`: 이 프로젝트 그룹의 워크트리 id → 외부 터미널 관리 도구 워크트리 `repoId` → 프로젝트 `repoIds` → 경로 | 경로를 모르는 워크트리는 세지 못한다(한계). 단위 15가 `worktreeNames`·저장소 기록을 남기면 정확해진다 |
| 프로젝트 편집 뒤 봇 | 알리지 않는다 | 봇 지시문은 시작할 때의 저장소 목록을 담는다. 바뀐 목록은 다음 다시 시작에서 반영된다. 즉시 알릴지는 사용자 결정이 필요하다 |

### 단위 14 — 삭제·이동·그룹 편집

`src/main/projects/`에 `recorded.ts`(앱이 기록한 세션), `delete.ts`(계획·집행·삭제 흐름), `delete-wire.ts`(외부 터미널 관리 도구·git·파일 연결), `group-edit.ts`(그룹 이동·편집)를 넣었다. `ipc.ts`는 채널 `project:delete-preview`·`project:delete`·`group:move`·`group:update`를 받고 상태를 다시 보낸다.

| 모듈 | 공개 함수 | 동작 |
| --- | --- | --- |
| `recorded.ts` | `recordedSessionIds`, `recordedSessions` | 봇 세션 + 그룹 허브 세션 + `sessionRoles` 키만. cwd는 보지 않는다(결정 22) |
| `delete.ts` | `planProjectDelete(facts)` | 순수 함수. 지울 워크트리·브랜치·세션 파일·상태 폴더·그룹 폴더·터미널을 계산한다. 고정 루트 밖 경로는 지우지 않고 `rejected*`로 따로 둔다 |
| | `samePreview(a, b)` | 그룹 id·워크트리 id·미커밋 경로·병합 안 된 브랜치를 비교한다. `runningSessions`는 비교하지 않는다(멈춘 뒤 줄어든다) |
| | `executeProjectDelete(deps, plan)` | 워크트리 → 브랜치 → 세션 파일 → 상태 폴더 → 그룹 폴더 → 그룹 기록 → 프로젝트 작업공간·폴더 → 프로젝트 기록. 이미 없는 것은 성공 |
| | `deleteProject(deps, request)` | 이름 확인 → 외부 터미널 관리 도구 연결 확인 → 삭제 중 표시 → 대기 명령 실패 처리 → 터미널 정지 → 목록 다시 계산·비교 → 집행. 다르면 삭제 중 표시를 끄고 `changed` 응답 |
| `group-edit.ts` | `createGroupEditor(deps).move / update` | 결정 17·24. 이동은 상태 기록만 바꾸고 그룹 폴더·허브 세션은 그대로 |
| `commands.ts` | `failPendingCommands(records, reason, at)` | 삭제 시작 때 그룹의 대기 명령을 `프로젝트를 삭제하는 중입니다.`로 실패 처리(검토 H6) |

정한 것과 설계 문서와 다른 곳(근거):

| 항목 | 정한 것 | 근거 |
| --- | --- | --- |
| 미리보기에 id 목록 | `ProjectDeletePreview`에 `groupIds`·`worktreeIds` 추가 | 결정 21의 비교가 개수만으로는 "하나 지우고 하나 만든" 변화를 잡지 못한다 |
| 지우는 브랜치 | 지우는 워크트리의 브랜치 전부(본 체크아웃의 현재 브랜치 제외). 병합 안 된 것은 그중 일부로 미리보기에 알림 | 결정 16 "워크트리 git 브랜치 삭제". 설계 문장은 병합 안 된 것만 지우는 것처럼 읽히지만 결정 16 원문을 따랐다. 미리보기가 병합 안 된 목록을 보여 주고 사용자가 이름을 입력해 확인한다 |
| 작업 폴더에 남은 항목 | **(결정 33으로 바뀜)** 앱이 만들지 않은 항목은 미리보기 `kept`(`남겨 둘 항목`)로 미리 보이고, 삭제는 그 항목과 그것을 담은 폴더만 남기고 **성공**으로 끝난다. `deleteProject` 결과는 `{ ok: true, error: null, kept }`, 프로젝트 기록은 지운다. 실행 시점에 폴더를 다시 읽어 그 사이 생긴 항목도 남긴다 | SPEC 결정 33. 단위 14 에서는 실패 처리했으나 코디네이터가 성공으로 정했다 |
| 집행 순서 | 워크트리 오류가 있으면 브랜치 단계를 건너뛴다 | 체크아웃 중인 브랜치는 git이 지우지 않는다. 워크트리가 남아 있을 때 브랜치를 지우려 하지 않는다 |
| `runningSessions` | 터미널 핸들 수 | 세션이 실제로 살아 있는지는 측정하지 않았다([미실측]). 핸들이 기록된 세션을 "실행 중일 수 있는 것"으로 센다 |
| 프로젝트 범위 대기 명령 | 상태 폴더(`projects/<id>/`)와 함께 사라진다 | 프로젝트 범위 상태를 읽는 앱 쪽 실행기가 아직 없다(단위 15·16). 실행기는 삭제 중인 프로젝트를 건너뛰어야 한다 |
| `group:update`의 부모 저장소 | 프로젝트 그룹은 무시, `프로젝트 없음` 그룹만 반영 | 결정 24 |
| `group:update`의 이름 검사 | 이름을 바꿀 때만 규칙 적용(같은 프로젝트 안 다른 그룹과 비교) | 옛 이름이 규칙에 어긋나도 메모만 고칠 수 있어야 한다 |
| `group:move`의 이름 검사 | 같은 이름(`-` 형식·슬러그, 대소문자 무시)만 막고 그 밖의 옛 이름 규칙 위반은 막지 않음 | 결정 17은 옮길 수 없는 경우를 저장소·중복으로만 정했다 |
| `group:move`의 저장소 검사 | 외부 터미널 관리 도구에서 저장소 경로를 알 수 있는 워크트리만 검사 | 경로를 모르는 워크트리는 건너뛴다(한계, 단위 13과 같음) |
| `moveGroup`의 위치 | `service.ts`가 아니라 `group-edit.ts` | `ProjectServiceDeps`를 키우지 않고 그룹 스토어·프로젝트 스토어만 받는 작은 모듈로 둔다 |
| 삭제 때 외부 터미널 관리 도구 목록 | 미리보기·집행 계획마다 외부 상태 새로 고침 | 두 번 계산한 목록을 비교해야 하므로 캐시를 쓰지 않는다 |
| git 조회 | 미커밋: `git -C <경로> status --porcelain`, 병합 안 된 브랜치: `git -C <저장소> branch --no-merged HEAD --format=%(refname:short)`, 브랜치 삭제: `rev-parse --verify --quiet`(1이면 이미 없음) 뒤 `branch -D` | 임시 저장소로 측정한 동작(2026-12-06). 실제 git을 쓰는 테스트가 고정한다 |

### 단위 15 — 명령 실행기

`src/main/harness/`에 `create-commands.ts`(판정·실행), `create-wire.ts`(외부 터미널 관리 도구·파일·에이전트 런타임 연결)를 넣었다. `runCommands`는 `deps.create`가 있을 때 프로젝트 범위 검사와 `create-group`·`create-session`을 `runCreateCommand`에 맡긴다. `deps.create`가 없으면 두 명령은 이전처럼 거부한다(`planCommand`는 바꾸지 않았다). `bridge.ts`에 프로젝트 범위 읽기·쓰기(`readProjectSnapshot`, `appendProjectRecord`)를, `ipc.ts`에 `deliverProjectCommands`를 더했다. 동기화 주기마다 삭제 중이 아닌 프로젝트의 대기 명령을 실행한다.

| 모듈 | 공개 함수 | 동작 |
| --- | --- | --- |
| `create-commands.ts` | `planCreateGroup(input, project, groups)` | 순수 함수. 이름(결정 24 `validateGroupName`, 같은 프로젝트 안), 프리셋, Feature·Loop 첫 프롬프트, 폴더 `<프로젝트 폴더>/<그룹 슬러그>`(결정 9) |
| | `planCreateSession(input, group, project, existingNames, context)` | 순수 함수. 역할, 표시 이름(`validateDisplayName` → `nextDisplayName`, 결정 18), 저장소(경로 비교), `--target`(같은 그룹 워크트리이거나 프로젝트 저장소의 메인이 아닌 워크트리) |
| | `executeCreateGroup(deps, project, plan)` | 폴더 → 외부 터미널 관리 도구 폴더 작업공간 등록 → 그룹 기록 → 허브 세션 id 저장 → 허브 시작(`role: hub`). 시작이 실패하면 그룹 기록·등록·우리가 만든 폴더를 되돌린다 |
| | `executeCreateSession(deps, group, project, plan)` | (새 워크트리 → 그룹에 연결) → 역할 세션 시작 → 역할·이름·터미널 기록 |
| | `runCreateCommand(record, deps)` | 공통 검사(삭제 중 H6, 다른 프로젝트의 봇 M4) 뒤 두 명령을 실행. 처리할 것이 없으면 `null` |
| `create-wire.ts` | `createExecDeps`, `createCommandDeps` | 실제 연결. 판단은 없다 |
| `bridge.ts` | `readProjectSnapshot`, `appendProjectRecord` | `projects/<id>/state.jsonl`. 기록의 범위 id는 `groupId`·`projectId` 중 정확히 하나 |

정한 것과 설계 문서와 다른 곳(근거):

| 항목 | 정한 것 | 근거 |
| --- | --- | --- |
| 판정 위치 | `planCommand`가 아니라 `create-commands.ts`의 `planCreateGroup`·`planCreateSession`을 `runCommands`가 `deps.create`로 부른다 | `planCommand`는 워크트리·세션 이름 맥락만 받는 순수 함수다. 프로젝트·그룹·외부 터미널 관리 도구 목록이 필요한 판정을 같은 시그니처에 억지로 넣지 않았다. 기존 테스트와 동작은 그대로다 |
| 워크트리 이름·브랜치 | 이름 `<그룹 슬러그>-<표시 이름 슬러그>`, 같은 저장소에 같은 이름(워크트리 표시 이름·브랜치 마지막 조각·폴더 이름, 대소문자 무시)이 있으면 `-2`, `-3`… (`uniqueWorktreeName`), 브랜치는 외부 터미널 관리 도구 기본 접두 브랜치(이름과 같게 넘김), 기준은 저장소 본 체크아웃의 현재 브랜치, 모르면 `main` | **결정 31로 확정.** 사람이 읽을 수 있고 그룹·세션과 1:1로 대응하며 사용자가 작업 중인 브랜치에서 갈라지는 것이 기존 워크트리 만들기 대화상자의 기본값과 같다 |
| 그룹 `parentRepo` | 프로젝트 그룹은 빈 문자열 | 결정 24: 프로젝트 그룹은 부모 저장소를 편집하지 않는다. 저장소는 프로젝트가 가진다 |
| 허브 세션 id | 시작 전에 정해 그룹에 저장하고(`setHubSession`) 그다음 시작한다 | 시작이 늦어도 계보 제외·재시도가 같은 id를 본다 |
| 허브 재시작 | 프로젝트 그룹은 `ensureHub`가 옛 방식으로 허브를 다시 띄우지 않는다(`ipc.ts`) | 세션 파일이 생기기 전에 옛 외부 터미널 관리 도구의 `agent launch` 허브가 하나 더 뜨는 것을 막는다. 프로젝트 허브를 세션 id로 다시 여는 일은 결정 43으로 `createProjectHub`(`src/main/projects/hub.ts`)가 맡는다(작업 04g 절) |
| 세션 시작 실패 | 만든 워크트리는 지우지 않고 오류에 id를 담아 `--target`으로 다시 시도하게 한다 | 데이터 보호. 미커밋 변경이 없더라도 앱이 허브 대신 워크트리를 지우지 않는다 |
| 발신자 확인 | 기록의 `fromSessionId`(하네스 `--writer`)로 비교한다 | 하네스 CLI는 호출자를 증명하지 못한다. 에이전트가 틀린 `--writer`를 쓰면 이 검사는 약해진다([미실측]: PI_SESSION_ID 환경 변수가 에이전트 런타임에서 세션마다 다른지) |
| `--repo` 비교 | 프로젝트 저장소 경로(끝 구분자·대소문자 정규화)와만 비교 | 저장소 이름만 쓰는 호출은 받지 않는다. 오류 `프로젝트에 없는 저장소입니다: <저장소>` |
| 새 워크트리 저장소 id | 프로젝트 저장소의 외부 터미널 관리 도구 id를 모르면 외부 터미널 관리 도구의 `repo add`로 등록해 얻는다 | 프로젝트 저장소는 경로만 알 수 있다(단위 13) |
| 프로젝트 범위 실행기 | 프로젝트 범위에서는 `create-group`만 허용하고 나머지는 `프로젝트 범위에서는 create-group 만 쓸 수 있습니다`로 실패 | 하네스 CLI는 `create-group`만 프로젝트 범위로 받는다(`ACTION_FLAGS`) |
| 결과 문자열 | `create-group`: `group=<id> hub=<세션 id> name=<그룹 이름>`, `create-session`: `session=<id> name=<표시 이름> worktree=<id>` | 설계 하네스 CLI 표 |
| Manual 첫 프롬프트 | 하네스 CLI가 `--prompt`를 필수로 받는다 | `ACTION_FLAGS`(단위 10). 실행기는 Manual이면 빈 값도 받는다 |
| 방·메시지 합성 | 하지 않는다 | 완료된 명령을 방 항목으로 보여주는 일은 단위 16이다 |

## 구현 단계 기록 (작업 04d, 단위 16~17)

### 결정 31~38 반영 (단위 16 앞)

| 결정 | 반영 |
| --- | --- |
| 31 워크트리 이름·기준 브랜치 | `planCreateSession`의 `worktreeName`이 `uniqueWorktreeName(base, repo, context)`를 거친다. 같은 저장소(`repoPathOf`로 비교, 저장소를 모르는 행은 같은 저장소로 본다)의 워크트리 표시 이름·브랜치 마지막 조각·폴더 이름 중 같은 것이 있으면 `-2`, `-3`…을 붙인다. 기준 브랜치는 이미 `create-wire.ts`의 `baseBranchOf`(본 체크아웃 현재 브랜치, 없으면 `main`)다. 표시 이름이 달라도 슬러그가 같은 경우(R-17)도 이 번호가 막는다. `create-commands.test.ts` |
| 32 프로젝트 폴더 직접 세션 | `GroupSessionsOptions.hubByIdOnly`(`lineage.ts`)와 `PiService.sessions(..., { hubByIdOnly })`. `ipc.ts`가 프로젝트 그룹(`projectId !== null`)에만 켠다(`hubByIdOnlyFor`, 4곳). 켜면 `ancestorOfRoot`를 무시해 상위 폴더 세션을 계보에서 뺀다. `프로젝트 없음` 그룹은 기존 규칙. 봇 호출(`ipc.ts` 봇 세션 조회)은 그대로 `[project.folder]` 하나만 본다. `lineage.test.ts` |
| 33 삭제 시 남겨 둘 항목 | `### 단위 14`의 해당 행을 바꿨다. `ProjectDeletePreview.kept`, `ProjectDeleteResult { ok: true; kept }`, 목업 `#dlg-pdel-kept`·`#dlg-pdel-result`. |
| 34 `say --to` 표기 | 기록만. 그룹 범위는 세션 id, 방은 표시 이름으로 바꿔 보인다(`### 단위 12` 표 참고). |
| 35 세션 채택 범위 | `planHub`에 `adoptByCwd`(기본 true)를 더했다. 프로젝트 봇(`ProjectService.ensureBot`)과 프로젝트 그룹 허브(`ipc.ts` `ensureHub`)는 `false`로 불러 같은 폴더의 다른 세션을 채택하지 않는다. 기록된 세션 파일이 없으면 봇은 같은 id로 새로 시작한다(`startBot`가 id를 먼저 저장한다). 프로젝트 허브의 재시작은 단위 16(`bots/service.ts`)이 같은 id로 한다. `hub.test.ts`, `service.test.ts` |
| 36~38 | 배치 C 리뷰 반영에서 처리한다(`### 배치 C 검토 반영 (review-04c)`). |

### 배치 C 검토 반영 (review-04c)

`C:/tmp/gpd-bots/review-04c.md`(높음 1·중간 6·낮음 10)를 반영했다. 코드로 재현되는 것은 단위 테스트를 먼저 두었다. 결정 35~38은 이 검토에서 나온 사용자 결정이다.

| ID | 결과 | 내용 |
| --- | --- | --- |
| R-01 | 고침 | git 상태를 읽지 못한 워크트리·저장소를 "깨끗하다"로 보고 강제로 지우던 것을 막았다. `delete-wire.ts`가 `git status`·`branch --no-merged` 실패를 `uncheckedPaths`·`uncheckedRepos`로 모으고, 미리보기 `unchecked`(`확인 불가`, 계약 `ProjectDeletePreview.unchecked`)에 사유와 함께 보인다. 확인 불가 워크트리는 `--force` 없이 지우고(`removeWorktree(id, false)`), 확인 불가 저장소의 브랜치는 `git branch -d`(병합된 것만)로 지운다. 변경이 남아 있으면 그 단계가 실패해 `삭제 실패 · 다시 시도`로 남는다. `samePreview`가 `unchecked`도 비교한다. 목업 `#dlg-pdel-unchecked`. `delete.test.ts`·`delete-wire.test.ts`(실제 git: git 저장소가 아닌 폴더, `-d`가 미병합을 거부) |
| R-02 | 고침 | 워크트리 삭제가 하나라도 실패하면 브랜치·세션 파일·상태 폴더·그룹 기록을 지우지 않고 거기서 멈춘다(그 그룹의 변경 내용이 든 워크트리가 남아 있는데 기록만 지우는 일이 없다). 다시 시도하면 남은 워크트리부터 지운다. `delete.test.ts` |
| R-03 | 고침 | 삭제와 겹친 `create-group`·`create-session`·봇 시작이 고아 워크트리·세션을 만들던 것을 줄였다. `CreateExecDeps.isOpen(projectId, groupId)`(프로젝트가 있고 삭제 중이 아니며 그룹이 있다)를 시작 전·워크트리 생성 뒤·세션 시작 뒤에 확인한다. 시작이 끝난 뒤 삭제 중이면 방금 띄운 허브·세션 터미널을 닫고 그룹 기록·등록·폴더를 되돌리며, 이미 만든 워크트리는 지우지 않고 id를 오류에 싣는다(데이터 보호). 봇 시작(`startBot`)도 같은 방식이다. 남는 틈은 마지막 확인과 기록 사이다. [미실측: 동시 실행 스트레스] |
| R-04 | 고침(결정 35) | 같은 폴더의 사용자 세션을 봇·허브로 채택하던 것을 `adoptByCwd: false`로 막았다(`### 결정 31~38 반영`) |
| R-05 | 고침 | 프로젝트 허브 지시문이 "정리는 ask 로 묻는다"와 "사용자 확인은 따로 받지 않는다(결정 23)"를 함께 말하던 것을 고쳤다. 병합 규칙(`MERGE_RULE_LINES`)에서 정리 질문 문장을 빼고 봇만 `BOT_CLEANUP_LINE`을 쓴다. `preset.test.ts`가 허브에 정리 전 질문 문장이 없고 결정 23 문장이 있음을 고정한다 |
| R-06 | 고침(결정 36) | 허브의 `remove-worktree`가 `--force` 없이 지워 커밋하지 않은 변경이 있으면 실패하던 것을 `hubWorktreeRemover`(`commands.ts`)가 `{ force: true }`로 부르게 했다. 사용자가 화면에서 지우는 `worktree:remove`(확인 대화상자가 따로 있음)는 그대로다. `commands.test.ts` |
| R-07 | 고침(결정 37) | `create-group`이 이미 있는 폴더를 채택하면 삭제가 앱이 만들지 않은 폴더를 통째로 지울 수 있었다. 폴더가 이미 있으면 `같은 이름의 폴더가 이미 있습니다: <경로>. 다른 이름을 쓰세요.`로 실패한다(등록·그룹 기록 없음). 그룹 기록의 폴더는 늘 앱이 만든 것이다. `create-commands.test.ts` |
| R-08 | 고침 | 삭제 계획의 상태 폴더 계산이 `recordedSessionIds`를 쓰고, 폴더마다 자기 뿌리(`projects/`·`groups/`·`launch/`) 안인지 따로 검사한다(세션 id `..`가 다른 뿌리로 새지 않는다) |
| R-09 | 고침 | `listDir`가 모든 읽기 오류를 "폴더 없음"으로 보던 것을 `ENOENT`·`ENOTDIR`만 없음으로 하고 나머지는 던지게 했다. 삭제 실행은 실패로 보고, 미리보기는 `삭제 목록을 만들지 못했습니다: <사유>` 오류 결과를 돌려준다(던지지 않는다) |
| R-10 | 고침 | `git branch -D/-d`에 `--`를 붙이고 `-`로 시작하는 브랜치 이름은 거부한다(`브랜치 이름이 올바르지 않습니다`) |
| R-11 | 고침 | 세션 만들기가 워크트리·세션을 만든 뒤 실패하면 오류에 `만들어진 것: 워크트리 <id>, 세션 <id>.`를 싣는다 |
| R-12 | 고침 | 허브를 띄운 뒤 기록이 실패해도 롤백이 띄운 허브 터미널을 닫는다(`CreateExecDeps.closeTerminal`) |
| R-13 | 고침 | 봇·프로젝트 허브·역할 세션 지시문에 명령 인자 따옴표 규칙(`QUOTING_LINE`: 큰따옴표로 감싸고, 내용의 큰따옴표·`$`·백틱·`!`·줄바꿈을 피한다)을 더했다. 결정 15의 터미널 명령 인용과는 별개로 모델이 쓰는 CLI 인자의 규칙이다. `preset.test.ts` |
| R-14 | 문서(결정 38) | `--target`으로 다른 그룹의 워크트리를 다시 쓰는 것은 허용한다. 세션은 요청한 그룹에 기록되고 워크트리 소유는 원래 그룹에 남는다. 그룹·프로젝트 삭제는 자기가 소유한 워크트리만 지운다. SPEC 결정 38 |
| R-15 | 고침 | `ProjectService.create`가 폴더 등록 뒤 프로젝트 기록을 만들지 못하면 등록을 숨기고(`hideRepo`) 우리가 만든 폴더를 되돌린다. 다시 시도할 때 "같은 이름의 폴더"로 막히지 않는다. `service.test.ts` |
| R-16 | 고침 | 손상 파일을 읽을 때마다 `.broken-<ms>` 복사본이 새로 쌓이던 것을, 같은 내용의 복사본이 이미 있으면 그것을 쓰게 했다. `json-file.test.ts` |
| R-17 | 고침(결정 31) | 표시 이름이 달라도 슬러그가 같으면 워크트리 이름이 겹치던 것을 `-2`, `-3`…으로 구분한다. `create-commands.test.ts` |

### 단위 16 — 방 합성·전송

방은 저장하지 않는다. `bots:room`이 호출될 때마다 하네스 상태에서 합성한다(결정 14).

| 모듈 | 책임 |
| --- | --- |
| `src/main/bots/room.ts` | 순수 함수 `buildRoom(input): BotsRoomView`. 참가자는 `Bot`·그룹마다 `<그룹>/허브`·앱이 기록했고 지금 세션 파일이 있는 세션·`사용자`(결정 22). 줄은 프로젝트·그룹 상태의 `say` 레코드와 질문, 그리고 `done` 상태 `create-group`·`create-session` 명령의 `--prompt`(검토 H1)를 `at` 순으로 합친다. 세션 JSONL은 읽지 않는다. 그룹 범위 `say`의 세션 id와 프로젝트 범위 `say`의 이름을 둘 다 이름으로 푼다 |
| `src/main/bots/service.ts` | `createBotsService(deps)`: `room`·`send`·`deliver`·`tell`. 판정 `planSend`(실행 중→터미널, 꺼짐→같은 세션으로 재개, 파일 없음→터미널만 있으면 보내고 아니면 `받는 세션이 없습니다`)와 `projectDeliveryText`(보낸 이름·프로젝트 범위 답장 명령)는 순수 함수다. 프로젝트별 직렬 실행 |
| `src/main/bots/resume.ts` | `createRoleResumer`: 앱이 기록한 봇·허브·역할 세션만 같은 `--session-id`로 다시 띄우고 새 터미널을 프로젝트·그룹 기록에 저장한다(결정 22·35). 기록에 없는 세션은 `받는 세션이 없습니다` |
| `src/main/bots/wire.ts` | 서비스 의존을 저장소·하네스·에이전트 세션 목록·외부 터미널 관리 도구에 잇는다. 판단 없음 |
| `src/main/harness/message-records.ts` | `nextSeq`·`settled`(`ipc.ts`에서 옮김)와 `projectMessageRecord` |
| `src/main/ipc.ts` | `bots:room`·`bots:send` 핸들러, 동기화 주기마다 프로젝트별 `botsService.deliver`, 상태 파일이 바뀌면 `{ type: 'bots', projectId }` 푸시, `harness:answer`가 `projectId`가 있으면 프로젝트 상태에 답을 기록하고 질문한 세션을 `tell`로 잇는다 |

계약(`src/shared/contract/bots.ts`·`index.ts`): `RoomEntry`(`message`·`question`), `BotsRoomView`, `BotsRoomRequest`·`BotsRoomResult`, `BotsSendRequest`, `AnswerQuestionRequest.projectId?`, 푸시 `{ type: 'bots'; projectId }`. 렌더러 상태 `botsRevision[projectId]`가 푸시마다 늘어 단위 17의 방이 다시 읽는다.

| 항목 | 내용 |
| --- | --- |
| 전달자는 하나 | 사용자가 방에서 보낸 글도 에이전트의 프로젝트 범위 `say`도 `deliver` 하나가 전달한다. `bots:send`는 `pending`으로 먼저 기록하고 직렬 큐로 `deliver`를 기다린 뒤 같은 id의 마지막 기록을 읽어 돌려준다. 동기화 주기의 `deliver`와 겹쳐도 같은 메시지가 두 번 가지 않는다(`service.test.ts`) |
| 본문만 | 사용자가 보낸 글은 `@이름`을 뗀 본문만 터미널에 넣는다(결정 4). 에이전트의 `say`는 `projectDeliveryText`(보낸 이름, `say --project <id> --session <받는 세션 id> --to "<보낸 이름>"` 답장 명령, 본문)로 보낸다 |
| 전달 실패 | `bots:send`가 실패한 줄은 방에도 `failed`와 사유로 남고, 입력창에는 `전달하지 못했습니다: <사유>`를 돌려준다. 입력 검사 오류(알 수 없는 이름·`@사용자`·빈 본문·외부 터미널 관리 도구 없음·삭제 중)는 기록을 남기지 않는다 |
| 그룹 범위 `say` | 프로젝트 그룹에서 `--to 사용자`는 방에 보이는 것이 곧 전달이라 `delivered`로 정리한다. 받는 세션이 꺼져 있으면 `resumer`로 같은 id를 재개한다(프로젝트 없음 그룹은 기존 `직접 세션 실행` 경로 그대로). 질문 응답 뒤 재개(`resumeAfterAnswer`)도 프로젝트 그룹은 `tell`을 쓴다 |
| 프로젝트 허브 재시작 | `ensureHub`는 프로젝트 그룹에서 새로 띄우지 않는다. 허브는 메시지를 받을 때(`planSend`가 `resume`) 같은 세션 id로 다시 뜬다(Q-A6) |
| 방 참가자 후보 | 앱이 기록한 세션 가운데 지금 세션 파일이 있는 것만이다. 방금 만든 세션은 첫 턴 전이면 후보에 없다(첫 파일이 생기기까지 시나리오에서 26초 이상 걸렸다 [실측]) |
| 허브 id | 허브 세션 id가 아직 기록되지 않은 그룹은 참가자 id가 `hub:<groupId>`다 |
| 사실 확인 | 봇·허브를 실제 에이전트 런타임으로 같은 `--session-id`로 이어 실행하는 흐름은 시나리오 1b·3b가 확인했다. 꺼진 역할 세션을 앱의 `tell`로 재개하는 흐름은 실제 모델로 재지 않았다 [미실측] |

게이트: `node --test src/main/bots/*.test.ts`(room 15·service 23·resume 7), 그 밖의 `src/main/**` 단위 테스트, `npm run typecheck`.

### 단위 17 — Bots 화면

목업 `mock/index.html`의 Bots 장면(`#view-bots`)과 같은 구조다(ADR-0008). 방 내용은 `bots:room`이 돌려주는 `BotsRoomView`를 그대로 그리고, 화면은 판단하지 않는다.

| 모듈 | 책임 |
| --- | --- |
| `src/shared/contract/app.ts`·`src/main/state/store.ts` | `ViewId`에 `'bots'`(첫 화면 탭), `Settings.lastProjectId`(마지막에 연 프로젝트). 저장값이 알 수 없는 화면이면 기존대로 기본값으로 되돌린다 |
| `src/renderer/src/state/projects.ts` | 순수 함수 `selectedProjectId`(저장값이 없거나 사라졌으면 첫 프로젝트), `botPill`·`botBanner`(상태 알약·배너 문구), `composerPlaceholder`(입력창 안내). `projects.test.ts` |
| `src/renderer/src/views/bots-input.ts` | 순수 함수 `mentionToken`(캐럿 앞 `@조각`)·`mentionCandidates`(사용자 제외·대소문자 무시)·`insertMention`·`replaceLeadingMention`·`keepsDraft`(`전달하지 못했습니다`로 시작하는 오류만 입력을 비운다). `bots-input.test.ts` |
| `src/renderer/src/views/BotsView.tsx` | 참가자 목록, 방 줄(`보낸이 : @받는이 본문`), 질문 카드, 입력창과 `@` 후보 메뉴(`role=combobox`·`listbox`), 봇 다시 시작. `invoke`는 `bots:send`·`harness:answer`(프로젝트 범위는 `projectId` 포함)·`project:restart-bot`만 쓴다 |
| `src/renderer/src/chat/QuestionCards.tsx` | 질문 카드 몸통 `QuestionCardBody`를 꺼내 허브 채팅과 방이 같은 모양을 쓴다 |
| `src/renderer/src/state/app-store.tsx` | `rooms[projectId]`, `selectProject`. 선택한 프로젝트나 `botsRevision`(`bots` 푸시)이 바뀔 때 방을 다시 읽는다 |
| `src/renderer/src/shell/ViewSwitch.tsx`·`App.tsx` | `Bots` 탭을 맨 위에 두고 배지는 지금 프로젝트의 답을 기다리는 질문 수다 |

기존 확인을 고쳤다: `e2e/keyboard-tabs.spec.ts`(탭 5개, Home→Bots, Bots에서 ↑ 순환), `e2e/flows.spec.ts`(`VIEW_TABS`에 Bots), `scripts/acceptance-map.json` 1행(5탭, 근거에 `e2e/bots-room.spec.ts`).

| 항목 | 내용 |
| --- | --- |
| 프로젝트 고르기 | 처음에는 Bots 화면 참가자 열 맨 위의 `프로젝트` 선택 상자(`<select>`)를 임시로 두었다. 단위 18에서 없앴다: 프로젝트는 사이드바의 프로젝트 줄·그룹·워크트리·세션을 눌러 고르고(`selectProject`·`select`) `Settings.lastProjectId`에 저장한다 |
| 빈 상태 | 프로젝트가 없으면 안내 문구와 `새 프로젝트` 버튼(`#bots-project-new`, 사이드바 `+`와 같은 대화상자)이 보이고 입력은 막힌다. 버튼은 프로젝트 대화상자가 생긴 단위 18에서 넣었다 |
| 알약·배너 | 프로젝트 기록만으로 계산한다(`botTerminalId`가 없으면 `대기`와 시작 못 함 배너, 삭제 중·삭제 실패 문구). 실제 데이터에는 봇 시작 오류가 남지 않아 `봇을 시작하지 못했습니다` 배너의 사유는 `봇 다시 시작`을 눌러 얻은 오류나 `실행 중인 봇 터미널이 없습니다`다 |
| 보내기 | `@`가 없으면 `@Bot`이 붙는다(화면 줄은 서비스가 만든다). 검사 오류(알 수 없는 이름·`@사용자`·빈 본문·외부 터미널 관리 도구 없음·삭제 중)는 입력을 남겨 고치게 하고, 전달 실패는 줄에 사유가 남으므로 입력을 비운다 |
| 키보드·접근성 | 입력창은 `combobox`(`aria-expanded`·`aria-activedescendant`·`aria-controls`), 후보는 `option`(`aria-selected`), 방은 `role=log`. 키 판정은 허브 채팅의 `@` 메뉴와 같은 `refMenuKeyAction`을 쓴다(한글 조합 중 Enter는 보내지 않는다) |
| 질문 카드 | 답하면 `harness:answer`가 프로젝트 상태에 `answered`로 기록하고 질문한 세션을 `tell`로 잇는다. 세션을 잇지 못하면 `답은 기록했지만 세션을 이어 가지 못했습니다: …`가 방 아래에 보이고 카드는 `답변함`으로 바뀐다 |
| 격리 e2e | `e2e/bots-room.spec.ts` 5건. 격리 데이터·세션 폴더·외부 터미널 관리 도구 픽스처를 쓰고 이전 외부 CLI 경로 환경 변수를 없는 파일로 두어 에이전트 런타임·외부 터미널 관리 도구를 부르지 않는다. 전달은 결정적으로 실패해 `전달하지 못했습니다` 줄과 사유가 남는지만 확인한다. 실제 터미널 전달은 시나리오 5단계가 확인했다 |

게이트: `node --test src/renderer/src/state/*.test.ts src/renderer/src/views/*.test.ts src/main/bots/*.test.ts src/main/state/*.test.ts`(117 통과), `npm run typecheck`, `npm run build` 뒤 `npx playwright test e2e/bots-room.spec.ts e2e/keyboard-tabs.spec.ts e2e/flows.spec.ts e2e/app.spec.ts`, `npm run check:acceptance`.

### 단위 22 — Bots 탭 제거 (2026-12-12)

방을 대화 화면 세션 목록의 `전체` 로 옮겼다. `chat/ProjectRoom.tsx`·`RoomListItem`·`chatRoom` 이 새 자리이고, `ViewSwitch.tsx`·`start-view.ts`·`src/main/state/store.ts` 에서 `bots` 화면 이름을 지웠다. e2e 는 `e2e/chat-room.spec.ts`(옛 `bots-room.spec.ts`) 등으로 이름을 바꿨다. 아래 단위 17 기록의 `Bots`·`bots-*` 이름은 그때 기록이다.

## 구현 단계 기록 (작업 04e, 단위 18~19)

> **당시 기록(제거됨 포함)**: 이 절은 해당 작업 시점의 구현 기록이다. 이후 제거된 것(`ProjectService.moveGroup`·`group:move`·그룹의 `parentRepo`·`프로젝트 없음` 그룹)은 현재 코드에 없다. 제거 목록은 [[10-architecture/projects-and-bots#제거된 경로]] 가 기준이다.

배치 E는 단위 19를 먼저 하고 단위 18을 뒤에 한다. 단위 18이 `새 그룹` 사이드바 머리를 `새 프로젝트` 머리로 바꾸므로, 먼저 사용자 그룹 생성 경로를 걷어 내야 어느 커밋에서도 e2e가 깨진 채 남지 않는다.

### 단위 19 — 사용자 그룹 생성 제거

| 대상 | 변경 |
| --- | --- |
| `src/renderer/src/dialogs/GroupCreateDialog.tsx` | 삭제 |
| `src/renderer/src/dialogs/DialogHost.tsx` | `PlainDialogKind`에서 `'group'`, `DIALOG_META.group`, `isPlainDialogKind`의 `'group'`, `GroupCreateDialog` 렌더 줄 제거. 옛 `group` 이벤트는 `toDialogRequest`가 `null`로 걸러 아무것도 열지 않는다. 주석과 `function toDialogRequest`가 한 줄에 붙어 있던 것을 갈랐다 |
| `src/renderer/src/App.tsx`·`shell/Sidebar.tsx` | `onCreateGroup`과 사이드바 머리의 `새 그룹` `+` 버튼 제거(머리는 단위 18이 `프로젝트` 머리로 다시 만든다) |
| `src/main/ipc.ts`·`src/shared/contract/index.ts` | `group:create` 핸들러·채널·`ipcChannels` 항목, `CreateGroupRequest`·`CreateGroupResult`, 그 핸들러만 쓰던 `saveLastGroup`·`mkdir`·`groupsDir` import 제거. 허브를 띄우는 `hubPromptFor`·`recordLaunch`는 다른 곳에서 쓰므로 남긴다 |
| `e2e/group-create.spec.ts` | 삭제. 첫 프롬프트 필수 규칙은 `src/main/harness/create-commands.test.ts`(`planCreateGroup`)가 이미 검사한다. 저장소 콤보 검사는 같은 `ComboSelect`를 쓰는 `워크트리 추가` 대화상자로 옮겼다 |
| `e2e/dialog-focus.spec.ts` | `새 그룹` 포커스 시험을 지우고(포커스 진입·Tab 순환·Esc 복귀·`role=alert`는 `워크트리 추가`·`워크트리 삭제 확인` 시험이 같은 규칙으로 이미 검사한다), `ComboSelect` Esc 시험(⑦)과 콤보 클릭·필터 시험을 `워크트리 추가` 대화상자로 옮겼다. 새 프로젝트 대화상자가 생기면(단위 18) 같은 규칙을 거기에도 건다 |
| `e2e/flows.spec.ts`·`e2e/sidebar-a11y.spec.ts` | `새 그룹` 대화상자 시험을 `사용자가 직접 그룹을 만드는 UI·IPC가 없다` 시험으로 바꾼다(`새 그룹` 버튼 없음, 옛 `group` 이벤트로 대화상자가 안 열림, `group:create` 호출이 거부됨). 사이드바 시험의 `새 그룹` 버튼 단언은 `0개` 단언으로 바꾼다 |
| `scripts/acceptance-map.json` 16·17·62행 | 16행 근거를 `create-commands.ts`·`create-commands.test.ts`로, 17행은 증거 종류를 `unit`으로 바꿔 `planCreateGroup`의 첫 프롬프트 규칙으로, 62행은 근거 파일을 `create-commands.ts`로 옮겼다. `npm run check:acceptance` 64/64 통과 |
| `docs/30-specs` | `SPEC-hub-orchestration`의 첫 프롬프트·허브 생성 완료 조건 근거를 `create-commands`로, `SPEC-bots`의 `GroupCreateDialog.tsx:45` 인용을 `옛 그룹 생성 화면` 문구로 바꿨다 |

### 배치 D 검토 반영 (review-04d)

`C:/tmp/gpd-bots/review-04d.md`(높음 1·중간 4·낮음 6)를 반영했다. 코드로 재현되는 것은 단위 테스트를 먼저 두었다. 사용자 정의가 필요한 낮음 항목(L-2·L-3)은 고치지 않고 알린다.

| ID | 결과 | 내용 |
| --- | --- | --- |
| H-1 | 고침 | 허브의 `remove-worktree`·`rename-worktree`가 외부 터미널 관리 도구 전체 워크트리를 대상으로 삼아 다른 그룹·메인 체크아웃의 워크트리를 지우거나 이름을 바꿀 수 있었다. `commands.ts`의 `ownedWorktreeName(ownedIds, worktrees)`가 그룹이 소유한(`worktreeIds`) 비메인 워크트리만 허용하고 나머지는 `이 그룹의 워크트리를 찾을 수 없습니다: <id>`로 거절한다. 결정 23(허브는 확인 없이 워크트리를 지울 수 있다)은 "그룹 보드의 워크트리"로 읽는다. 그래서 `프로젝트 없음` 그룹의 허브도 `worktree:create`가 그룹에 이어 둔 워크트리만 지우고, 이어 두지 않은 워크트리는 지울 수 없다. 사용자가 대화상자에서 확인하는 `worktree:remove` IPC 의 규칙은 이와 다르다(결정 44·50). `commands.test.ts`에 소유·메인·타 그룹 사례를 두었다 |
| M-1 | 고침 | 삭제를 다시 시도할 때 앞선 시도가 워크트리 행을 이미 지웠으면 그 브랜치를 계획에서 놓쳐 브랜치가 남은 채 프로젝트 기록이 지워졌다. 삭제 표시(`Project.deleting`)에 `branches?: DeletingBranch[]`(`{repoPath, branch, force}`)를 두어 확정한 계획의 브랜치 목록을 저장하고, 다시 시도하면 그 저장소의 브랜치를 다시 계획에 넣는다(프로젝트 저장소 안의 것만, 저장소 메인 체크아웃의 현재 브랜치는 제외, 중복 제거). 브랜치 삭제가 실패하면 세션 파일·상태 폴더·그룹 기록을 지우지 않고 멈춘다(R-02와 같은 이유). `delete.test.ts`·`projects.test.ts` |
| M-2 | 고침 | 프로젝트 그룹의 허브·세션이 질문한 답을 이어 보내지 못해도 `harness:answer`가 성공으로 끝났다(방 답변은 `답은 기록했지만 세션을 이어 가지 못했습니다: <사유>`로 알렸다). `resumeAfterAnswer`가 사유(`string | null`)를 돌려주고 두 경로가 같은 `answerResult()`·`answerResumeFailedMessage()`를 쓴다. 답은 이미 기록돼 있다 |
| M-3 | 고침 | 같은 세션이 세 경로(그룹 전달 루프·`bots` 전달자·`tell`)에서 동시에 재개돼 같은 `--session-id`로 에이전트 런타임이 둘 뜰 수 있었다. `createRoleResumer`가 세션마다 한 줄로 세우고, 줄을 서기 전 기록된 터미널과 줄이 풀린 뒤 기록된 터미널이 다르면(앞선 호출이 이미 띄웠다) 새로 띄우지 않고 그 터미널로 프롬프트만 보낸다(`RoleResumerDeps.sendPrompt`). 앞선 재개가 실패하면 기다리던 호출이 다시 띄워 본다. `resume.test.ts` |
| M-4 | 고침 | 삭제 계획이 워크트리 폴더의 `stat` 오류를 모두 "폴더 없음"으로 보고 미커밋 변경 확인을 건너뛰었다. `directoryState()`가 `ENOENT`·`ENOTDIR`만 없음으로 하고 나머지는 `unreadable`로 돌려주며, 그 경로는 `uncheckedPaths`에 들어가 R-01과 같이 `확인 불가`로 보이고 강제로 지우지 않는다. `delete-wire.test.ts` |
| L-1 | 고침 | 허브 명령 `create-group`·`create-session`을 실행기가 거절하는 문구와 시험 이름이 "기능이 아직 없습니다"로 남아 있었다. 실행기가 연결되지 않은 경로(`deps.create` 없음)에서만 나오므로 `기능이 연결되지 않았습니다`로 바꿨다 |
| L-2 | 고침(결정 39) | Bots 머리의 `세션 M`은 역할 세션(기획자·구현자·리뷰어) 수다. 봇과 허브는 넣지 않는다(허브 수는 `그룹 N`과 같아 중복). `state/projects.ts`의 `roleSessionCount`가 세고 `BotsView.tsx`·목업·`e2e/bots-room.spec.ts`가 같은 정의를 쓴다 |
| L-3 | 고침(결정 40) | 프로젝트 범위 메시지가 받는 이를 표시 이름으로 저장해 대기 중 이름이 바뀌면 전달이 실패했다. 이제 방에서 보낸 메시지(`bots:send`)는 `to`를 세션 id로 기록하고, 하네스 CLI가 이름으로 쓴 메시지는 앱이 결과를 기록할 때 id로 바꿔 둔다(`service.ts`의 `participantFor`·`storedRecipient`). 옛 기록(이름 저장분)도 이름 비교로 읽는다. 남는 한계: 에이전트가 이름으로 쓴 메시지가 대기 중일 때 그 이름이 바뀌면 실패한다(CLI는 참가자 목록을 모른다). `service.test.ts`·`room.test.ts` |
| L-4 | 고침 | 화면의 `'사용자'` 리터럴을 `ROOM_USER`로, `keepsDraft`의 `전달하지 못했습니다` 접두어 비교와 줄 아래 문구를 `shared/bots/delivery.ts`(`DELIVERY_FAILED_PREFIX`·`deliveryFailedMessage`·`DELIVERY_UNKNOWN_REASON`)로 모아 메인·화면이 같은 글자를 쓰게 했다 |
| L-5 | 고침 | `resume.ts`가 `service.ts`에서 문구를 가져오던 순환 의존 방향을 `bots/messages.ts`(`NO_SESSION_MESSAGE`·`NO_TERMINAL_MESSAGE`·`NO_CWD_MESSAGE`·`answerResumeFailedMessage`)로 바로잡았다. `service.ts`는 기존 이름을 다시 내보낸다. `messages.test.ts` |
| L-6 | 고침 | 전달 루프에서 결과 기록(`deps.append`) 하나가 던지면 뒤 메시지가 처리되지 않았다. 기록 실패를 로그로 남기고 계속한다(그 메시지는 `pending`으로 남아 다음 주기에 다시 시도). `service.test.ts` |

### 배치 E 검토 반영 (review-04e)

`C:/tmp/gpd-bots/review-04e.md`(높음 0·중간 3·낮음 8)를 반영했다. 결정이 필요하거나 새 문구·정책이 필요한 낮음 항목은 고치지 않고 코디네이터에게 남겼다.

| ID | 결과 | 내용 |
| --- | --- | --- |
| R-01 | 고침 | `deleteProject`가 계획이 바뀌어 `changed`로 돌려줄 때 삭제 표시를 `null`로 끄면서 앞선 시도가 남긴 `deleting.lastError`·브랜치 기록(`deleting.branches`)까지 잃었다. 끄는 것이 아니라 시도 전 표시(`project.deleting`)로 되돌린다. |
| R-02 | 고침 | `ensureBot`이 기록된 봇 세션 파일이 있어도 항상 새로 시작했다. 봇 세션 id가 있고 세션 파일이 있으면 이어 간다(`startBot(project, resume)`). |
| R-03 | 고침(결정 41) | 이동한 그룹의 폴더 소유. `planProjectDelete`는 그룹 폴더를 프로젝트 폴더 안이 아니라 **작업공간 루트 아래**에서 인정하고, 이동 때문에 옛 프로젝트 폴더 안에 남은 다른 그룹의 폴더는 `DeleteFacts.otherGroups`로 찾아 지우지 않고 `keptOwners`(미리보기·결과)에 그룹 이름과 함께 싣는다. 그룹 편집 대화상자는 프로젝트를 바꾸는 동안 `그룹 폴더 위치는 바뀌지 않습니다`를 보인다. |
| R-09 | 고침 | 재시도 상태에서 같은 문구가 요청 오류와 `lastError` 알림에 두 번 보였다. 같으면 알림을 숨긴다. |
| R-04·R-05·R-06·R-07·R-08·R-10·R-11 | 남김 | R-04·R-05(외부 터미널 관리 도구 스냅샷을 못 읽을 때 이동·저장소 제거를 막는 새 동작·문구), R-06(프로젝트 그룹 허브 재시작은 설계 확인 필요, 기존), R-07(`worktree:remove` 그룹 소속 확인은 새 오류 문구가 필요, 기존), R-08(이동·저장 부분 저장 표시), R-10(삭제 순서는 [미실측]), R-11(상대 저장소 경로 규칙은 SPEC에 없음)은 결정이나 새 문구가 필요해 고치지 않았다. 코디네이터에게 보고한다. |

남은 점(작업 04g에서 결정 47로 해소): 이동한 그룹을 그룹 편집에서 개별로 지울 때 그 폴더가 정리되지 않던 문제는 `GroupEditor.remove` 가 위치 대신 작업 폴더 루트 아래인지(`isStrictlyInside(workspacesRoot, hubCwd)`)와 앱이 만든 그룹인지(프로젝트 그룹이거나 `hubRepoId` 있음)를 보도록 바꿔 해소했다.

### 단위 18 — 프로젝트 트리·프로젝트 대화상자·그룹 편집

사이드바를 `프로젝트 ⊃ 그룹 ⊃ 워크트리` 트리로 바꾸고, 프로젝트 만들기·편집·삭제와 그룹 편집·삭제 대화상자를 붙였다. 배치 D에서 미룬 Bots 빈 상태의 `새 프로젝트` 버튼도 넣고 임시 프로젝트 선택 상자는 없앴다. 목업(`mock/index.html`의 `renderSidebar`·`projectCreateDialog`·`projectEditDialog`·`projectDeleteDialog`·`groupEditDialog`·`groupDeleteDialog`)이 기준이다.

| 대상 | 책임·변경 |
| --- | --- |
| `src/renderer/src/state/project-tree.ts` (순수) | `buildProjectTree(projects, groups)`(프로젝트별 그룹과 `프로젝트 없음` 그룹), `projectIdOfGroup`, `appFolderRepoIds(projects, groups)`(프로젝트 폴더·그룹 폴더로 앱이 외부 터미널 관리 도구에 등록한 저장소 id), `표시되는 외부 프로젝트 목록`·`표시되는 외부 워크트리 목록`(앱 폴더 저장소를 뺀 목록. 프로젝트 그룹은 자기 `worktreeIds`만), `숨김 외부 프로젝트 판정`(`repoIds` 가 모두 `hiddenRepoIds` 이면 참. `표시되는 외부 프로젝트 목록` 가 그런 프로젝트도 뺀다, UX-14), `projectFlag`(`삭제 중`·`삭제 실패`·`봇 시작 실패`). `project-tree.test.ts` |
| 이전 외부 연동 모듈 `projects.ts`·`types.ts`·`worktrees.ts` (UX-14) | `listProjectsWithHidden()` 가 `project list` 와 `repo list` 를 병렬로 읽고 순수 함수 `combineProjectsWithHidden`(`pickHiddenRepoIds`·`withHiddenRepoIds`)이 `외부 프로젝트.hiddenRepoIds` 를 채운다. 직전 성공 집합은 `projects.ts` 의 모듈 상태 `HiddenRepoMemory` 하나이고 폴링(`listProjects`)과 `resolveRepoSelector` 가 함께 쓴다. `resolveRepoSelector` 는 `firstVisibleRepoId` 로 `--repo` 를 고른다. 규칙은 [[30-specs/SPEC-ade]] §6 3항. `types.test.ts` |
| `src/main/projects/wire.ts`·`src/main/harness/create-wire.ts` (UX-14) | 경로로 찾은 외부 터미널 관리 도구 프로젝트의 저장소 id 는 `repoIdOfPath`(허브 `create-session` 의 `resolveRepoId`)·`외부 저장소 참조`(프로젝트 서비스의 `외부 저장소s`)가 `firstVisibleRepoId` 로 고른다. 저장소별 `path` 로 정확히 맞추지는 않는다. `wire.test.ts` |
| `shell/Sidebar.tsx` | 머리 `프로젝트 N` + `+`(이름 `새 프로젝트`). 프로젝트 줄(`.proj-head`, 선택은 `aria-pressed`)·`⋯`(`<프로젝트 이름> 편집`)·`.proj-flag`·`삭제 실패 · 다시 시도`(`.proj-retry`, 삭제 대화상자를 연다)·그룹 없음 문구, 그 아래 그룹 줄(`.grp`)과 워크트리·세션. 그룹 정의가 없는(세션·하네스로만 알게 된) 그룹은 `프로젝트 없음` 구역에 이름만 그린다. 어느 프로젝트에도 속하지 않은 그룹이 없으면 구역을 그리지 않는다. 하단 `워크스페이스` 선택 상자는 그대로 둔다 |
| `dialogs/ProjectDialog.tsx` | 만들기(`새 프로젝트`, `프로젝트 만들기`)·편집(`프로젝트 편집`, `저장`) 한 컴포넌트. 저장소는 하나씩 `project:check-repo`로 검사해 더하고, 편집에서는 `project:repo-usage`로 워크트리가 쓰는 저장소의 `제거`를 끈다. 만들기 성공 뒤 `selectProject`와 `setView('bots')`로 새 방을 연다(결정 25: 토스트 없음, 봇 시작 실패 사유는 방 배너가 보인다). 편집에는 `프로젝트 삭제`가 있다 |
| `dialogs/ProjectDeleteDialog.tsx` | 열 때 `project:delete-preview`로 그룹·워크트리 수, 미커밋·병합되지 않은 브랜치, 확인 불가·제외·남겨 둘 항목을 보인다. 이름을 그대로 쳐야 `삭제`가 켜진다. `changed` 결과는 닫지 않고 새 목록·알림(`#dlg-pdel-changed`)으로 다시 그리고 입력을 비운다(결정 21). 앱이 만들지 않은 항목이 남으면 성공으로 끝나며 `프로젝트 삭제 완료`로 바뀌어 남긴 경로를 보인다(결정 33). 남긴 항목이 다른 그룹의 폴더면 `다른 그룹이 쓰는 폴더: <그룹 이름>`을 덧붙인다(결정 41). 재시도 상태에서 같은 실패 문구를 요청 오류와 `삭제 실패` 알림에 두 번 보이지 않는다(검토 04e R-09). 첫 포커스는 `취소` |
| `dialogs/GroupEditDialog.tsx` | `그룹 이름`·`프로젝트`(그룹을 옮기는 유일한 화면)·`메모`, `프로젝트 없음` 그룹만 `부모 저장소`, 프로젝트 그룹은 `그룹 폴더` 안내. 이름은 옮겨 갈 프로젝트의 그룹들과 `validateGroupName`으로, 옮기기는 `group:move`의 `dryRun`으로 고르는 즉시 검사해 `role=alert`로 보이고 저장을 끈다. 저장은 `group:move` 다음 `group:update` |
| `dialogs/GroupDeleteDialog.tsx` | 그룹의 워크트리 목록·수를 보이고, 행마다 `worktree:changes` 와 그룹당 `group:delete-preview` 를 한 번 부른다. `삭제`를 누르면 워크트리를 하나씩 `worktree:remove`로 지운 뒤 `group:delete`를 부르고, 실패하면 거기서 멈추고 지운 것·남은 것을 알린다(순수 규칙은 `dialogs/group-delete.ts`). 첫 포커스는 `취소` |
| `dialogs/DialogHost.tsx`·`dialogs/invoke.ts` | 대화상자 종류 `project-create`·`project-edit`·`project-delete`·`group-edit`·`group-delete`와 열기 도우미(`openProjectDialog`·`openGroupDialog`). 대화상자 제목을 바꿔야 하는 삭제 완료 화면용 `titleOverride`. `invoke.ts`는 대화상자들이 쓰는 `invokeApi`·`baseName`·공통 오류 문구 |
| `state/app-store.tsx`·`state/hooks.ts` | `select`가 그룹·워크트리·세션을 고를 때 소유 프로젝트를 `lastProjectId`로 함께 고른다(`프로젝트 없음` 그룹은 선택을 바꾸지 않는다). `useVisibleWorktrees`와 `WorktreeDialog`의 저장소 목록은 앱이 만든 폴더 저장소를 뺀다 |
| `views/BotsView.tsx` | 임시 `프로젝트` 선택 상자를 없애고 빈 상태에 `새 프로젝트` 버튼(`#bots-project-new`)을 넣었다 |
| `src/main/projects/service.ts` | `checkRepo({path, repos})`(경로 다듬기·`validateRepoAdd`·git 최상위 확인 → 정규화한 경로)와 `repoUsage(projectId)`(저장소 경로별 사용 워크트리 수) 추가 |
| `src/main/projects/group-edit.ts`·`ipc.ts` | `GroupMoveRequest.dryRun`(검사만 하고 저장하지 않는다), `GroupEditor.remove(groupId)`, `group:delete`가 `remove`를 부른다 |
| `src/shared/contract/*` | `GroupSummary`에 `worktreeIds`·`parentRepo`·`hubCwd`·`hubRepoId`, 채널 `project:check-repo`·`project:repo-usage`, `ProjectCheckRepo*`·`ProjectRepoUsage*` 타입 |
| `styles/dialog.stylex.ts`·`styles/layout.stylex.ts` | 목업의 `.proj*`, 대화상자 `.addrow`·`.del-sub`·`.del-item .btn` 규칙과 `⋯` 편집 버튼 위치를 StyleX 로 옮겼다(P12 에서 `mock.css` 삭제) |
| e2e | `e2e/project-fixture.ts`(공용 시드: 임시 진짜 git 저장소·격리 폴더·외부 터미널 관리 도구 픽스처, 이전 외부 CLI 경로 환경 변수은 없는 파일), `bots-project-dialogs.spec.ts`(8건, 포커스·Tab·Esc 복귀 포함), `bots-project-sidebar.spec.ts`(5건). `bots-room.spec.ts`는 프로젝트 전환을 사이드바로, 빈 상태는 `새 프로젝트` 버튼으로 고쳤고 `sidebar-a11y.spec.ts`는 `⋯`가 머리 안이 아니라 형제 버튼이 된 것을 반영했다 |

#### 목업·설계와 다르게 한 것, 해석한 것

| 항목 | 내용 |
| --- | --- |
| 새 채널·필드 | 목업은 저장소를 추가하는 즉시 오류를 보이고(`git 저장소가 아닙니다.` 등) 편집에서 사용 중인 저장소의 `제거`를 끄며, 그룹 옮기기 오류를 고르는 즉시 보인다. 이를 위해 설계 IPC 표에 없던 `project:check-repo`·`project:repo-usage`와 `group:move`의 `dryRun`을 더했다. 사용자가 보는 동작은 목업 그대로이고 검사 규칙은 만들기·저장이 쓰는 것과 같다(같은 `validateRepoAdd`·git 확인·`moveError`) |
| `GroupSummary` 필드 | 그룹 편집·삭제 대화상자가 `hubCwd`·`parentRepo`·`worktreeIds`를 보이려면 사이드바 상태에 있어야 해서 `GroupSummary`에 더했다. 기록 파일 모양은 바뀌지 않는다 |
| 그룹 삭제 | 설계·SPEC은 "기존 그룹 삭제 기획"만 말한다(확인 대화상자가 대상 이름을 보이고 허브가 시킨 삭제는 확인을 건너뛴다, 결정 23). 목업 `groupDeleteDialog`대로 그룹의 워크트리를 외부 터미널 관리 도구에서 먼저 지우고(`worktree:remove`, 강제 아님·기존 워크트리 삭제 대화상자와 같은 호출) 그룹 기록을 지운다. `group:delete`는 그룹의 허브·세션 터미널을 닫고 프로젝트 그룹의 폴더가 프로젝트 폴더 바로 아래의 빈 폴더이면 지운다(그룹 이름을 다시 쓸 수 있게, 결정 37). 세션 기록(JSONL)·하네스 상태는 히스토리에 남는다. 미커밋 변경은 UX-10 으로 행마다 `worktree:changes` 를 조회해 보이고, 실행 중 세션 수는 `group:delete-preview` 로 읽는다([[30-specs/SPEC-ade]] 6번 8항) |
| 프로젝트 그룹의 워크트리 | 프로젝트 그룹은 사이드바에서 자기 `worktreeIds`의 워크트리만 본다(하네스·허브가 만든 것). `프로젝트 없음` 그룹은 옛 동작대로 외부 터미널 관리 도구의 나머지 워크트리를 모두 본다. 앱이 만든 폴더 저장소(프로젝트 폴더·그룹 폴더)의 워크트리와 저장소는 어느 목록에서도 뺀다(설계 `앱이 만든 폴더 저장소는 목록에서 뺀다`) |
| 접근성 | 프로젝트 줄의 선택은 `aria-current`가 아니라 `aria-pressed`다(사이드바의 `aria-current`는 선택한 그룹·워크트리·세션 하나뿐이라는 기존 규칙, UX-08). `⋯`는 머리 버튼 안에 둘 수 없어 형제 버튼으로 머리 오른쪽 끝에 얹는다. 이름은 `<이름> 편집`·`<그룹> 그룹 편집` |
| 이름 규칙 비교 대상 | 그룹 이름은 옮겨 갈 프로젝트(옮기지 않으면 지금 프로젝트)의 다른 그룹들과 비교한다. 이름을 바꾸지 않았으면 규칙을 다시 적용하지 않는다(옛 이름이어도 메모만 고칠 수 있다) |
| 미리보기 폴더 | 만들기 대화상자의 `작업 폴더` 미리보기는 기존 프로젝트의 작업 폴더 부모에 슬러그를 붙여 보인다(프로젝트가 없으면 `<작업 폴더 루트>`). 실제 폴더는 main이 `GRAPH_PI_WORKSPACES_DIR` 또는 `이전 외부 작업공간`에서 정한다. 이 미리보기는 근사이고 정확한 경로는 만든 뒤 프로젝트 편집의 `작업 폴더`에 보인다 |
| 만들기 성공 e2e | `project:create` 성공은 외부 터미널 관리 도구에 폴더 저장소를 등록하고 봇을 띄워 사용자의 외부 터미널 관리 도구를 바꾸므로 e2e에서 돌리지 않는다. 검증 오류와 외부 터미널 관리 도구 등록 실패 시 폴더·기록을 되돌리는 경로는 e2e로, 성공 경로는 `service.test.ts`로 확인한다 [미실측: 실제 외부 터미널 관리 도구 연결에서의 end-to-end 생성] |

## 구현 단계 기록 (작업 04f, 단위 20~21)

### 단위 20~21 시나리오 실행과 판정 (작업 04f)

`scripts/scenario-bots.mjs`(단위 20)와 그 결과를 문서에 옮긴 단위 21이다. 실행은 `npm run scenario:bots`(= `node scripts/scenario-bots.mjs`)이고 모델은 `SCENARIO_MODEL`·`SCENARIO_THINKING`으로 고른다. 이 PC 에서는 `anthropic/claude-haiku-5-5`·`xhigh`로 돌렸다(설계 기본값 deepseek 는 월 사용 한도 429). 전체 출력은 [[50-worklog/2026-12/2026-12-06]]에 있다.

| 파일·함수 | 책임 | 의존 | 변경 이유 |
| --- | --- | --- | --- |
| `scripts/scenario-bots.mjs` | 0~8단계를 순서대로 돌리고 `scenario phaseN=ok|fail` 줄과 `PASS|FAIL`을 출력, exit 0/1. 임시 폴더는 통과 때만 지운다 | `../src/main/**.ts` 를 Node 26 이 직접 불러온다(`runCommands`, `executeCreateGroup/Session`, `createExecDeps`, `launchRoleSession`, `buildPiArgs`, `createBotsService`, `buildRoom`, `deleteProject`), 실제 에이전트 런타임(`cli.js`)와 외부 터미널 관리 도구 CLI | 시나리오가 만든 레코드가 아니라 앱 함수가 만든 레코드로 판정하려고 앱 코드를 그대로 쓴다 |
| `package.json` `scenario:bots` | 위 스크립트의 npm 진입점 | 없음 | 다른 시나리오(`scenario:audit-*`)와 같은 방식 |

실행 기록(같은 스크립트, 같은 모델):

| 실행 | 결과 | 걸린 시간 | 메모 |
| --- | --- | --- | --- |
| 1 | 0단계 실패 | — | 직전에 등록한 프로젝트 폴더가 외부 터미널 관리 도구 스냅샷에 아직 없었다(오래된 스냅샷). 판정 전에 외부 상태 새로 고침를 부르도록 스크립트를 고쳤다(앱 코드 문제 아님) |
| 2 | PASS | 308초 | |
| 3 | PASS | 653초 | 5단계에서 첫 전송이 답을 못 받아 재전송 1회 |
| 4 | PASS | 390초 | |
| 5 | PASS | 346초 | 이 실행이 마지막이고 기록으로 남긴 것이다 |

마지막 실행의 단계별 값 [실측]:

| 단계 | 시간 | 관측 |
| --- | --- | --- |
| 0 준비 | 25초 | 프로젝트 생성(실제 `projectService.create`), 폴더가 외부 터미널 관리 도구 작업공간으로 등록됨, 봇 시작 인자 기록 |
| 1 봇 | 11초 | `create-group`, 프리셋 `feature`, 그룹 이름 `로그인 화면` (질문 없이 첫 시도) |
| 2 실행기: 그룹 | 12초 | 명령 `done`, 그룹 폴더가 프로젝트 폴더 아래 생김, 허브 시작 인자 기록 |
| 3 허브 | 87초 | Feature 프리셋이라 허브가 먼저 질문 5개를 `ask` 하고 멈춤 → 3b 고정 답(첫 선택지) → 같은 `--session-id`로 이어서 `create-session`(역할 `implementer`, 표시 이름 `로그인 구현`) 기록. 허브가 만든 워크트리 없음 |
| 4 실행기: 세션 | 41초 | 실제 워크트리 1개와 외부 터미널 관리 도구 터미널의 에이전트 런타임. 세션 파일은 터미널을 만든 뒤 22초 이상 지나 처음 보였다(앞선 실행은 26초 이상) |
| 5 세션 응답 | 108초 | 세션 파일이 20초 쉰 뒤 `BotsService.send` → 터미널 전송 성공 → 그 세션이 `say --to 사용자` 기록 |
| 6 방 | 0초 | `buildRoom` 13줄에서 (a)(b)(c)(d) 네 종류가 모두 있고(`c`는 `create-group --prompt` 줄, `d`는 `create-session --prompt` 줄) `at` 오름차순, 대조군은 참가자에 없음 |
| 7 제한 | 0초 | 봇·허브 모두 도구 목록 `[bash]`, `read`·`edit`·`write` 호출 0건(봇 `bash` 호출 2건, 허브 6건), 허브 시작 인자에 `--exclude-tools read,edit,write --no-extensions --no-mcp` |
| 8 삭제 | 50초 | 미리보기 그룹 1·워크트리 1·미커밋 1·미병합 0, 세션 파일 3개·터미널 3개 삭제, 워크트리·브랜치·상태 폴더·작업 폴더·프로젝트 기록 모두 사라지고 대조군 세션 파일 2개는 남음, 본 체크아웃 브랜치 그대로. 시나리오 뒤처리 뒤 외부 터미널 관리 도구의 `worktree list`에 시나리오 워크트리가 없다 |

실측으로 알게 된 것 [실측, 2026-12-06]:

- **에이전트 런타임의 세션 폴더 변수.** `PI_SESSIONS_DIR`는 이 앱만 읽는다. 에이전트 런타임은 `PI_CODING_AGENT_SESSION_DIR`(에이전트 런타임 문서 `docs/environment-variables.md`) 또는 `--session-dir`로 바꾼다. 시나리오가 한 변수만 주면 실제 에이전트 세션 파일이 `~/.pi/agent/sessions/`에 생긴다. 외부 터미널 관리 도구 터미널은 환경 변수를 물려주지 않으므로 명령 앞에 `$env:…=…; `를 붙여야 한다(앱 자체 변수는 `toShellCommand`가 `GRAPH_PI_DATA_DIR`만 붙인다).
- **세션 파일 안의 도구 목록.** 첫 `system` 메시지에 `toolsAdded[].name` 배열과 `sections.tools` 문자열(`- <이름>: …` 줄)이 둘 다 있다. 도구 호출은 assistant 메시지의 내용 블록 `type: "toolCall"`, `name`이다. `--exclude-tools read,edit,write --no-extensions --no-mcp`로 띄운 봇·허브는 `bash`만 갖는다.
- **이어 실행.** 같은 `--session-id`로 새 사용자 문장을 주면 에이전트 런타임은 같은 세션을 이어 쓴다(1b·3b가 이 경로로 통과했다). 처음 쓰는 id 에는 `Warning: No project session found with id '…'; creating a new session with that id.`가 stderr 에 나온다(무해).
- **외부 터미널 관리 도구의 워크트리 위치.** `이전 외부 작업공간/<저장소 폴더 이름>/<워크트리 이름>`에 만든다. 같은 이름의 폴더가 이미 있으면 거기에 섞인다(처음 임시 저장소 폴더 이름이 `repo`라서 실제 `이전 외부 작업공간/repo/`와 겹쳤다 → 임시 저장소 폴더 이름을 `gpd-scn-repo`로 바꾸고 끝날 때 빈 상위 폴더를 지운다).
- **터미널에서 시작한 에이전트 런타임.** `createTerminal`로 띄운 에이전트 런타임은 powershell 에서 실제로 시작해 지정한 폴더(`cwd`)에 세션 파일을 남긴다. 단위 6에서 못 읽었던 부분이다.
- **삭제 순서.** `repo hide` 다음 폴더 삭제가 끝까지 간다. 숨긴 저장소(`hiddenAt`)는 외부 터미널 관리 도구에 계속 남는다(`repo rm`이 없다).
- **실행 중 후보 3.** `runningSessions`는 터미널 핸들이 기록된 세션 수(봇·허브·역할 세션)였다. 세션이 실제로 일하는지는 재지 않는다.
- **미커밋 1.** 삭제 미리보기가 새 워크트리 하나를 미커밋으로 보았다. 어떤 파일 때문인지는 지운 뒤라 확인하지 못했다.

시나리오가 재지 못한 것 [미실측]: 꺼진 역할 세션의 재개(`tell`), 병합되지 않은 브랜치가 있는 삭제 미리보기(단위 테스트만), deepseek 모델. (허브 터미널로 보내는 `pi:send` 는 e2e `e2e/chat-send.spec.ts` 가 가짜 외부 터미널 관리 도구로 확인한다.) (`scenario-hub`·`scenario-loop`·`scenario-manual`은 작업 04g에서 다시 돌렸다.)

## 구현 단계 기록 (작업 04g, 결정 42~48)

작업 04f 검토에서 남긴 낮은 항목과 배치 F 검토(`C:/tmp/gpd-bots/review-04f.md`)를 결정 42~48로 확정해 구현했다. 코드와 문구는 [[30-specs/SPEC-bots]] 결정 표·오류 표에 같은 번호로 있다.

### 결정별 변경

| 결정 | 파일·함수 | 책임 | 변경 이유 |
| --- | --- | --- | --- |
| 42 | `src/main/projects/service.ts` `update`·`repoUsage`·`usedRepoPathsOf` | 저장소 제거와 사용량 조회는 외부 터미널 관리 도구에 연결돼 있을 때만 한다(외부 연결 필요 저장소 제거 안내 문구·외부 연결 필요 사용량 조회 안내 문구). 저장소를 못 푼 워크트리는 프로젝트의 모든 저장소를 쓰는 것으로 센다 | 외부 터미널 관리 도구 스냅샷이 비면 "쓰는 워크트리 없음"으로 보여 사용 중인 저장소를 지울 수 있었다(R-05) |
| 42 | `src/main/projects/group-edit.ts` `move` | 외부 터미널 관리 도구 미연결이면 이동 거부(외부 연결 필요 이동 거부 문구), 프로젝트 안으로 옮길 때 저장소를 못 푸는 워크트리가 있으면 거부(`MOVE_WORKTREE_UNKNOWN_MESSAGE`). `프로젝트 없음`으로 빼는 이동은 저장소 검사가 없어 그대로 | 모르는 워크트리를 건너뛰어 불일치를 통과시키던 구멍(R-04) |
| 42 | `src/renderer/src/dialogs/ProjectDialog.tsx` | `project:repo-usage`가 실패하면 그 문구를 보이고 저장된 저장소의 `제거`를 막는다 | 사용량을 모르면 제거도 막는다 |
| 43 | `src/main/projects/hub.ts` `createProjectHub().relaunch` | 프로젝트 그룹 허브가 꺼져 있으면 기록된 세션 id 로 이어서(세션 파일이 있으면) 또는 같은 id 로 새로(없으면) 다시 띄운다. 삭제 중 프로젝트·외부 터미널 관리 도구 미연결·`hubSessionId` 없음은 건너뛴다. `src/main/ipc.ts`의 `ensureHub`가 `group.projectId !== null`이면 이것을 부른다 | 펌프가 프로젝트 허브를 다시 띄우지 않던 점(R-06)과 틀린 주석 |
| 44 | `src/main/harness/commands.ts` `worktreeRemoveRefusal` | `worktree:remove`가 요청한 그룹이 그 워크트리를 소유하는지, 메인 체크아웃이 아닌지 확인한다 | 다른 그룹·메인 체크아웃 워크트리를 지울 수 있던 IPC(R-07) |
| 45 | `src/main/projects/group-edit.ts` `update`(+`moveRefusal`), `GroupEditDialog.tsx` | 이동·이름·메모를 한 요청(`GroupUpdateRequest.projectId`)으로 검사하고 저장한다. 이동은 저장됐는데 이름·메모가 실패하면 `groupSavePartialMessage`로 무엇이 저장됐는지 대화상자에 보인다 | 이동 뒤 부분 저장 상태를 사용자가 알 수 없던 점(R-08) |
| 46 | `src/main/state/projects.ts` `validateRepoAdd` | 상대 경로·`~`로 시작하는 경로는 `저장소 경로는 절대 경로로 입력하세요.`로 거부한다 | 앱 작업 폴더 기준으로 풀려 엉뚱한 저장소가 등록될 수 있었다(R-11) |
| 47 | `src/main/projects/group-edit.ts` `remove`, `GroupEditDeps.workspacesRoot` | 그룹을 지울 때 앱이 만든 그룹(프로젝트 그룹이거나 `hubRepoId` 있음)의 폴더를 작업 폴더 루트 아래이면 위치와 관계없이 지우고 등록을 숨긴다. 루트 밖·옛 `프로젝트 없음` 그룹·루트 자체는 건드리지 않는다 | 이동한 그룹의 폴더가 옛 프로젝트 폴더에 남던 점(04f 남은 점) |
| 48 | `src/shared/contract/harness.ts` `AgentMessageRecord.toName`, `src/main/bots/service.ts` `storedRecipient`, `src/main/bots/room.ts` `resolveName` | 프로젝트 범위 메시지가 받는 쪽 세션 id 와 함께 그 시점의 표시 이름을 `toName`으로 저장한다. 방은 현재 이름을 찾으면 그것을, 못 찾으면(그룹 삭제·이동) 저장된 이름을 보인다. 세션 id(UUID)가 사용자에게 보이지 않는다 | 그룹이 지워지거나 옮겨지면 받는 쪽이 UUID 로 보이던 점(review-04f R-04) |

### 배치 F 검토 반영 (review-04f)

| 항목 | 처리 | 내용 |
| --- | --- | --- |
| R-01 | 고침 | 시나리오 5단계가 프로젝트 상태에서 사용자 메시지를 찾을 때 이번 시도 시작 뒤 기록(`seq > projectSince`)만 본다 |
| R-02 | 고침 | 시나리오가 만드는 저장소 폴더 이름에 실행마다 다른 id 를 붙이고, 시작 전에 없던 빈 상위 폴더만 지운다(`이전 외부 작업공간/` 안 사용자 폴더를 지우지 않는다) |
| R-03 | 고침 | 1·3단계가 설계의 실패 조건("CLI exit 2 · `알 수 없는`")을 본다: 모델 세션 파일에서 하네스 CLI 호출의 결과에 `알 수 없는`이 있으면 시도를 실패로 본다 |
| R-04 | 고침(결정 48) | 위 표의 48 |
| R-05 | 문서만 | 하네스 CLI 프로젝트 범위 `say --to <이름>`은 이름을 그대로 저장한다(`src/main/harness/cli.ts` 프로젝트 범위 `say`). 앱이 받는 쪽을 처리한 뒤에 세션 id 와 `toName`으로 바꾼다. 응답 지시문도 `--to "<보낸 이름>"`을 쓴다(`service.ts`의 답장 명령) |
| R-06 | 고침 | 시나리오 정리가 터미널을 저장소 id 로 고른다(워크트리 id 가 `<저장소 id>::<경로>` 꼴) |
| R-07 | 고침 | 0단계 외부 터미널 관리 도구 확인이 `app.running`·`runtime.reachable`을 실제 필드로 본다 |
| R-08 | 고침 | 1단계가 `manual`이 아닌 프리셋(`feature`·`loop`)에만 `--prompt`를 요구한다 |
| R-09 | 고침 | `SCENARIO_PI_CLI`·이전 시나리오 외부 CLI 경로 환경 변수 환경 변수로 에이전트 런타임·외부 터미널 관리 도구 실행 파일 경로를 바꿀 수 있고 `MODULE_TYPELESS_PACKAGE_JSON` 경고만 가린다 |
| R-10 | 남김 | `deleteProject`가 `samePreview` 비교 전에 대기 명령 실패 처리·터미널 닫기를 하는 순서는 [미실측] 설계 의도로 둔다(결정 21) |
| R-11 | 남김 | `세션 M` 숫자가 세션 파일이 있는 역할 세션만 센다는 점은 SPEC에 이미 적혀 있다. 바꾸려면 사용자 확인이 필요해 건드리지 않았다 |

### e2e 두 건 (SPEC-bots 완료 조건 9·11)

- **프로젝트 만들기 성공** — `e2e/bots-project-dialogs.spec.ts`. Electron 메인이 `NODE_OPTIONS`를 지워서(`process.env.NODE_OPTIONS === undefined`로 확인) `--require`로 가짜 외부 터미널 관리 도구를 끼울 수 없다 [실측]. 대신 이전 외부 CLI 경로 환경 변수를 node 실행 파일로 두고 앱을 띄울 때의 작업 폴더에 `repo.js`·`terminal.js` 등 스텁을 둔다. 앱이 `node repo add --path … --json`을 `execFile`하면 node 가 작업 폴더의 `repo.js`를 실행하고, 그 파일이 이전 외부 연동 가짜 실행 파일를 불러 JSON 봉투(`repo add` → `repo.id`, `terminal create` → `terminal.handle`)를 찍는다. 호출은 가짜 외부 호출 기록 환경 변수에 줄마다 남아 테스트가 `repo add --path <작업 폴더>/<슬러그> --kind folder`와 봇 터미널의 `--exclude-tools read,edit,write --no-extensions --no-mcp --session-id <봇 세션 id>`를 확인한다. 프로젝트 기록(폴더 저장소 id·봇 세션·터미널), `launch/<세션 id>/system.md`, 사이드바 선택도 함께 본다. 앱 코드는 바꾸지 않았다.
- **질문 카드 동기화** — `e2e/bots-room.spec.ts`. 같은 세션의 질문 둘이 방(카드), 대화 화면(인라인 카드), 보드 화면(인스펙터 카드)에 같이 뜨고, 인스펙터에서 하나에 답하면 대화 화면 인라인과 방에서 그것이 사라지거나 `답변함`으로 바뀌며, 방에서 나머지에 답하면 인라인·인스펙터 카드도 사라진다. 인스펙터와 대화 화면은 다른 화면이라 한 화면에 동시에 뜨지는 않는다. 사이드바가 세션 줄을 그리려면 외부 터미널 관리 도구 스냅샷에 그 그룹의 워크트리가 있어야 해서 테스트가 이전 외부 연결 픽스처 환경 변수를 채운다.

### 배치 G 검토 반영 (review-04g)

`C:/tmp/gpd-bots/review-04g.md`(높음 1·중간 2·낮음 9). F2·F3 는 코디네이터가 결정 50·51 로 확정했다(코드·문구는 [[30-specs/SPEC-bots]] 결정 표).

| 항목 | 처리 | 내용 |
| --- | --- | --- |
| F1 | 고침 | 이전 외부 등록·정리 시나리오 스크립트 는 임시 저장소를 외부 터미널 관리 도구에 등록하지 못하면(`repo add` 실패·`repo list` 에 없음) 아무것도 지우지 않고 경고한 뒤 종료 코드 1 로 끝난다. 뒤처리의 삭제 조건은 항상 `row.repoId === repoId`(문자열)이면서 경로가 이 실행의 임시 폴더 안이거나 `<작업공간>/<임시 저장소 폴더 이름>/` 아래일 때다. 저장소 등록 해제(`repo hide`)도 등록에 성공했을 때만 한다 |
| F2 | 고침(결정 50) | `worktreeRemoveRefusal` 이 소유 확인 뒤에 스냅샷 행을 보고, 행이 없으면 `WORKTREE_UNKNOWN`(`워크트리를 확인할 수 없어 삭제할 수 없습니다.`)으로 거부한다. 사용자 경로(프로젝트 그룹=소유한 것, `프로젝트 없음`=보드에 보이는 것)와 허브 `remove-worktree`(모든 그룹에서 소유한 것만) 규칙의 차이를 결정 44·50·H-1 에 적었다 |
| F3 | 고침(결정 51) | 방의 보낸 쪽 이름 풀이가 현재 프로젝트 참가자 → 앱이 기록한 다른 그룹(`RoomInput.otherGroups`, 다른 프로젝트·`프로젝트 없음`)의 세션 이름 → `삭제된 참가자` 순이다. 하네스 기록 스키마는 바꾸지 않는다 |
| F4 | 고침 | `groups.setProject` 실패를 `try` 로 감싸 `그룹을 옮기지 못했습니다: <사유>`(`groupMoveFailedMessage`)로 돌려준다. 이동 `move`·`update` 둘 다이며 저장된 것이 없다 |
| F5 | 고침 | 허브 재시작이 옛 터미널을 닫은 뒤 시작에 실패하면 기록의 `hubTerminalId` 를 비운다(`setHubTerminal(null)`) |
| F6 | 문서만 | 저장소를 모르는 워크트리가 있으면 `사용 중 N개` 가 실제보다 많을 수 있다는 점을 SPEC 오류 표에 한 줄로 적었다(보호 방향이라 동작은 그대로) |
| F7 | 고침 | Windows 에서는 드라이브 문자나 UNC 만 절대 경로로 본다(`isAbsoluteRepoPath`). `/x`·`\x` 는 거부한다. 목업의 같은 검사도 맞췄다 |
| F8 | 고침 | `isStrictlyInside` 의 동작은 그대로 두고 `..` 판정을 `rel.split(/[\\/]/)[0] !== '..'` 로 읽기 쉽게 바꿨다 |
| F9 | 고침 | `e2e/bots-project-dialogs.spec.ts` 의 `node:fs` import 를 하나로 합치고 봇 터미널을 고르는 이유를 주석에 정확히 적었다 |
| F10 | 고침 | `e2e/bots-room.spec.ts` 가 `answered` 개수 대신 q2·q3 각각의 최신 상태가 `answered` 인지 본다 |
| F11 | 고침 | `scenario-bots.mjs` 가 `process.removeAllListeners('warning')` 를 하지 않는다. `npm run scenario:bots` 가 `--disable-warning=MODULE_TYPELESS_PACKAGE_JSON` 으로 그 경고만 가린다 |
| F12 | 고침 | 뒤처리의 남은 워크트리 필터가 `typeof state.repoId === 'string'`·비메인·이 실행의 경로 조건을 함께 요구한다 |

### 시나리오 회귀 (hub·loop·manual)

> 이 절은 2026-12-07 시점의 기록이다. 세 시나리오는 2026-12-08 에 프로젝트 필수 그룹 흐름으로 바뀌었다(위 `시나리오 스크립트`). 아래의 이전 외부 등록·정리 시나리오 스크립트 정리는 당시 `--force` 로 워크트리를 지웠으나 지금은 `--force` 없이 지우고 남은 것은 로그로 남긴다.

실행은 환경 변수 `SCENARIO_MODEL=anthropic/claude-haiku-5-5 SCENARIO_THINKING=xhigh`로 했고, 실행 뒤에 외부 터미널 관리 도구 워크트리·터미널과 임시 폴더가 남지 않았다(저장소 등록은 `hiddenAt`이 붙은 채로 남는다).

| 시나리오 | 결과 | 시간 | 내용 |
| --- | --- | --- | --- |
| `scenario-manual` | PASS | 72초 | 허브가 질문 1개를 `ask`로 남겼다(`records=1 types=question`) |
| `scenario-hub` 1차 | FAIL(행 59) | 1100초 | 2단계에서 워크트리 0개. 임시 저장소가 외부 터미널 관리 도구에 등록돼 있지 않아 허브가 외부 터미널 관리 도구의 `repo list`에서 못 찾고 저장소 등록부터 물었다(세션 파일로 확인). 시나리오 환경의 빈틈이지 앱 문제가 아니다 |
| `scenario-hub` 2차 | PASS(행 58·59·60) | 1046초 | 임시 저장소를 시작할 때 외부 터미널 관리 도구에 등록하도록 고친 뒤. 1단계 질문 13개·워크트리 0개, 2단계 워크트리 2개와 목업 질문, 3단계 `say` 두 건이 서로 다른 두 세션에 감 |
| `scenario-loop` 1·2차 | FAIL | 85초·350초 | 워크트리·Loop 0개. 모델이 "이 서비스"가 어느 저장소인지, 승인을 어떻게 받을지 되물으며 멈췄다. 저장소가 비어 있었고 외부 터미널 관리 도구에 다른 저장소가 많이 등록돼 있었다 |
| `scenario-loop` 3차 | row61 PASS · row64 FAIL | 645초 | 첫 요청에 "이 그룹의 저장소"를 적고, 저장소에 `frontend/`·`backend/` 파일을 두고, 되묻는 질문에는 첫 선택지(저장소를 고르는 질문은 이 시나리오의 저장소)로 답하며 최대 6번 이어 실행하도록 고친 뒤. Loop 6개·워크트리 6개(행 61 PASS), 그러나 `goal` 기록은 1개뿐(행 64는 6개 필요, FAIL) |

- `scenario-hub`·`scenario-loop`가 쓰는 이전 외부 등록·정리 시나리오 스크립트(`외부 저장소 등록 함수`)는 임시 저장소를 외부 터미널 관리 도구에 등록하고, 프로세스가 끝날 때(통과·실패·예외) 시작 전에 없던 워크트리·그 터미널·저장소 등록(`repo hide`)·에이전트 세션 폴더와 임시 폴더만 치운다(실패하면 임시 폴더는 남기고 경로를 출력한다). 폴더 이름을 실행마다 다르게 해서 외부 터미널 관리 도구의 `<작업공간>/<저장소 폴더 이름>/`이 사용자 폴더와 섞이지 않는다.
- **행 64가 남은 이유 [미실측 아님, 실측 FAIL].** Loop 프리셋 지시(`src/main/preset.ts` `PRESET_STEPS.loop`)는 `loop` 레코드 6개를 만들라고만 하고 `goal` 6개를 만들라고 하지 않는다. 기록된 이전 관찰(`scripts/acceptance-map.json` 64행, 기본 모델 deepseek)에서는 같은 스크립트가 `goal` 20건을 보았지만, 이번 haiku 는 목표 하나에 Loop 6개를 묶었다. 시나리오 판정(`goals >= 6`)은 약하게 만들지 않았다. 지시에 "loop 마다 하위 Goal 하나"를 넣는 것은 [[40-guides/hub-scenario-check]]의 규칙(실패하면 프리셋 지시를 보강하고 다시 관찰한다)이 가리키는 길이지만 앱이 모든 Loop 그룹 허브에 보내는 문구를 바꾸는 일이라 코디네이터 확인 없이 하지 않았다.
- 행 59(hub)는 deepseek 가 아니어도 통과한다는 점이 새로 확인됐고, 행 61(Loop 6개·워크트리 6개)도 haiku 로 통과했다. 행 64는 모델에 따라 갈린다.

모델 선택 근거: 설계의 기본 모델(`opencode-go/deepseek-v4.1-flash`)은 월 사용 한도(429 `GoUsageLimitError`, 약 2026-12-10에 풀림)로 쓸 수 없었고, 코디네이터가 대체 모델 사용을 승인했다. 네 시나리오 스크립트 모두 `SCENARIO_MODEL`·`SCENARIO_THINKING`으로 모델을 바꿀 수 있다(기본값은 설계 그대로 deepseek `max`).

## 프로젝트 필수 그룹 (ADR-0014)

모든 그룹은 프로젝트 안에 있다. 대상·건너뛰는 경우·워크트리 처리·배너 문구의 규칙은 [[30-specs/SPEC-bots#시작 시 자동 삭제]] 가 단일 기준이고, 결정 근거는 [[20-decisions/ADR-0014-groups-require-project]] 다. 여기에는 구조만 적는다.

### 자동 삭제 모듈

| 모듈 | 책임 | 공개 API | 의존 |
| --- | --- | --- | --- |
| `src/main/state/loose-groups.ts` | 지울 그룹을 고르는 순수 규칙 | `looseGroupIds(groups, projectIds): string[]`(`projectId` 가 null 이거나 없는 프로젝트를 가리키는 그룹), `외부 연결 필요 여부(group): boolean`(워크트리·터미널·폴더 저장소 등록이 있으면 참) | 없음 |
| `src/main/projects/worktree-remove.ts` | 그룹의 워크트리 하나를 force 없이 지운다 | `removeGroupWorktree(deps, { groupId, worktreeId }): Promise<MutationResult>`(사용자 `worktree:remove`), `removeWorktreeForCleanup(deps, groupId, worktreeId): Promise<WorktreeOutcome>`(`removed`·`gone`·`kept`) | 그룹 저장소, 외부 터미널 관리 도구 |
| `src/main/projects/loose-cleanup.ts` | 시작 시 자동 삭제 실행기 | `createLooseGroupCleanup(deps): LooseGroupCleanup` — `run({ 외부 연결 준비 })`, `hasDeferred()`, `pendingIds()`, `summary()` | 위 두 모듈, 그룹 삭제(`groupEditor.remove`), `ProjectStore` |
| `src/main/state/banner.ts` | 지운 그룹이 있으면 배너 `loose-groups-removed` 를 후보에 넣는다(우선순위 외부 터미널 관리 도구 끊김 > 이 알림 > 하네스) | `looseRemovedBanner(removed): Banner \| null` | `looseCleanup.summary()` 가 `app:status` 의 `looseRemoved` 로 들어온다 |

- 실행은 그룹마다 워크트리를 force 없이 하나씩 지우고(외부 터미널 관리 도구가 거부하면 남기고 계속) 그룹을 지운다. 이미 없는 그룹·워크트리는 건너뛰므로 다시 실행해도 안전하다.
- `groups.json`·`projects.json` 을 읽지 못했거나, `projects.json` 이 없는데 프로젝트에 속한 그룹이 있으면 아무것도 지우지 않고 로그만 남긴다(`ProjectStore.missing()`). 모든 그룹이 고아로 보이기 때문이다. `projects.json` 없음으로 건너뛸 때는 그 그룹들의 프로젝트 id 를 앱 설정 `keptProjectIds` 에 저장하고, 이후 시작에서 이 id 를 가리키는 그룹은 지우지 않는다(사이드바에는 그리지 않고 로그만 남김, `loose-cleanup.ts` 의 `knownProjectIds`).
- 외부 터미널 관리 도구가 필요한 그룹(`외부 연결 필요 여부`)은 외부 터미널 관리 도구가 연결될 때까지 미룬다. 미룬 그룹과 지우다 실패한 그룹은 `pendingIds()` 로 화면·펌프에서 숨긴다.

### 시작 순서 (`src/main/index.ts`)

0. `applyFirstRunResetOnce(dataDir())`(`src/main/index.ts:105`, `src/main/first-run-reset.ts`) — `<dataDir>/layout-v3` 표식이 없으면 앱 기록(설정 파일·`projects/`·`groups/`·`launch/`·`terminal-layout.json` 등)을 지우고 표식을 쓴다([[20-decisions/ADR-0025-first-run-reset-marker]]).
1. `createGroupStore`·`createProjectStore`(읽지 못한 파일은 `loadError()` 를 로그에 남기고 쓰기를 막는다).
2. `createLooseGroupCleanup` 를 만들고 창을 열기 전에 실행해 프로젝트 없는 옛 그룹을 정리한다. (당시 기록) 지금은 [[10-architecture/mvp-app-and-harness#데이터 흐름]] 의 시작 흐름과 `src/main/index.ts` 가 기준이다.
3. `createWorktreeService`(`:111`)·`createTerminalManager`(`:115`)·`createTerminalLayoutStore`(`:167`)로 네이티브 워크트리·내장 터미널·도크 레이아웃 저장을 만들고 창·IPC 를 만든다.

> 아래 시나리오 스크립트 절은 2026-12-06 당시 구조 기록이다. 현재 스크립트는 `package.json` 의 `scenario:*`·`smoke:*` 명령과 [[40-guides/build-and-verify]] 가 기준이다.

### 제거된 경로

- 그룹 이동(`group:move`·`ProjectService.moveGroup`)과 그룹 편집의 `parentRepo`.
- `프로젝트 없음` 구역과 그 허브 지시(`hubInitialPrompt`·`LOOP_STEP_NO_PROJECT`)·`adoptByCwd`·`hubByIdOnly` 같은 프로젝트 없는 분기(`hub.ts`·`lineage.ts`·`commands.ts`·`ipc.ts`·`service.ts`, 렌더러 `project-tree.ts`·`Sidebar.tsx`).
- 허브 지시는 프로젝트 그룹용 하나만 남았다(`hubSystemPrompt`·`hubFirstPrompt`). 한 번 쓰는 첫 프롬프트는 `-p` 인자의 `@파일` 로 들어간다.

### 시나리오 스크립트

`scripts/scenario-hub.mjs`·`scenario-loop.mjs`·`scenario-manual.mjs` 는 앱과 같은 순서로 프로젝트·그룹을 만든 뒤 허브를 실제 에이전트 런타임으로 돌린다. 허브 시나리오의 허브는 역할 세션과 같이 외부 터미널 관리 도구 터미널에서(`hubSessions`), loop·manual 의 허브는 한 번에 끝나는 `에이전트 런타임 -p` 로 돈다. 상세 절차·환경 변수·결과 줄은 [[40-guides/hub-scenario-check]] 에 있다.

| 파일 | 책임 | 공개 API |
| --- | --- | --- |
| `scripts/scenario-project.mjs` | 임시 데이터·저장소(`repos` 로 여러 개)·외부 터미널 관리 도구 등록 → 프로젝트 생성(`projectService.create`) → 그룹 생성(`planCreateGroup`·`executeCreateGroup`) → 허브 실행(앱이 만든 `--session-id`·`--append-system-prompt`·모델 인자를 그대로 쓰고 `@첫프롬프트` 만 뺀 이어 실행). 허브가 도는 동안 3초마다 미니 펌프가 돈다: 허브가 남긴 `command` 를 앱 실행기(`runCommands`, 남은 전체 시간을 넘기면 끊고 FAIL)로 처리하고, 대기 질문을 본 지 5초 뒤 첫 선택지(저장소를 고르는 질문이면 시나리오 저장소)로 `appendAnswer` 하며(첫 답을 적기 직전 상태를 `beforeFirstAnswer` 에 남김), 역할 세션이 있으면 세션 사이 메시지를 전달한다. 답은 앱 `answerQuestion` 과 같은 `answeredQuestion`(`src/main/harness/question-records.ts`)으로 만든다. 펌프 안의 모든 대기(명령 읽기·외부 터미널 관리 도구 새로고침·메시지 전달·`afterHub`·세션 입력)는 남은 전체 시간 안에서만 기다리고(`guarded`), 넘으면 FAIL 로 보고한다. 허브가 끝난 뒤에야 남은 질문에 답하고 이어 실행하는 경로는 대비책이다. 마지막 허브 실행이 실행 상한을 넘겼거나 비정상 종료(exit≠0)했으면 `afterHub` 는 건너뛴다(실패로 치지 않는다). 터미널 허브(`hubSessions: 'real'`)면 `에이전트 런타임 -p` 실행 루프 대신 펌프만 돌리고, `afterHub` 는 두 역할 세션이 모두 뜬 뒤에 부르며, 멈춘 이유(`isDone`: 행 59·60 충족, 전체 마감, 실패)를 `hubEnd` 에 남긴다. create-session 의 route 확인은 앱과 같이 그룹 스냅숏의 `routes` 를 읽는다. 전체 마감은 `createDeadline` 이 계산하고, `createSuspendDetector` 가 5초 주기 벽시계 간격이 60초 넘게 건너뛴 것(OS 절전)을 `suspended` 로 남기면 그 실행은 무효 failure 가 된다(허브 시나리오는 행을 INVALID 로 출력). Windows 실제 역할 세션 실행 동안은 `startSleepGuard` 가 유휴 절전만 막는다. 결과에 역할 세션 터미널 정리 `cleanup { closed, failed }` 를 싣는다 | `runProjectScenario(opts)`(`runLimitMs`·`totalLimitMs`·`firstText`·`firstPrompt` 가 빈 문자열이면 첫 요청 없는 그룹), `printEvidence(result)`, `runAndExit(main)`, `MODEL`·`THINKING`, `parseArgs`·`withoutFirstPrompt`, `createDeadline`·`createSuspendDetector`·`startSleepGuard`·`STUCK` |
| `scripts/scenario-roles.mjs` | 허브 시나리오만 켜는 역할 세션 실행기: 앱과 같은 `launchRoleSession`(역할 모델은 앱 설정의 역할 모델 경로)으로 외부 터미널 관리 도구 터미널에 실제 에이전트 런타임을 띄우고(`SCENARIO_ROLES=fake` 면 가짜 에이전트 런타임 자식 프로세스), 앱 `deliverMessages` 와 같은 `deliverBatch`(`src/main/pi/deliver.ts`)로 세션 사이 `message` 를 전달하며, 끝나면 이 시나리오가 띄운 터미널을 닫는다. 터미널은 만들자마자 기록해 세션 실행이 실패해도 닫는다. 닫지 못한 터미널은 수를 센다. `hubInTerminal` 이면 허브도 이 실행기가 띄우므로 허브 앞 `message` 도 전달하고, 허브 질문의 답은 허브 터미널에 재개 지시로 보낸다 | `createRoleRunner(ctx)` → `launch`·`sendPrompt`·`deliverPending`·`tellAnswer`·`closeAll(): { closed, failed }`, `pendingForDelivery(messages, hubSessionId, hubInTerminal)` |
| `scripts/scenario-judge.mjs` | 기록으로 PASS/FAIL 을 가르는 순수 함수(외부 터미널 관리 도구·모델 불필요). 행 58 은 첫 답 직전 상태, 행 59·60 은 수용기준 문장(워크트리·역할 세션·프론트 목업 질문·허브가 쓴 `message`)이다. 목업 질문은 질문 항목(`questions[].header`·`question`)에서만 찾고, 행 60 은 허브가 쓴(`fromSessionId`·`writer` 가 허브) 메시지가 프론트엔드와 백엔드에 각각 1건 이상 전달(`status: delivered`)돼야 한다. 세션 사이 메시지는 참고 숫자로만 센다. 행 61 은 loop·워크트리·그룹 세션 6개 이상이다. 행 62 는 첫 요청이 있는 그룹(a: 허브 프롬프트에 첫 요청이 실리고 Feature·Loop 단계 지시가 없으며 허브가 구조를 정함 = question 또는 create-session ≥ 1)과 없는 그룹(b: 대기 문구가 있고 create-session 0·워크트리 0)이 모두 맞아야 한다. 역할 세션 터미널을 닫지 못하면 모든 행이 FAIL 이다. `featureDone` 은 터미널 허브를 멈출 조건으로, 같은 행 59·60 을 명령·질문·message 레코드만으로 본다(`isDone`) | `judgeFeature`·`featureDone`·`judgeLoop`·`judgeManual`(62a)·`judgeManualWait`(62b)·`judgeManualRow`·`asksMockup`·`summarizeLoop`·`roleMessages`·`hubMessages`·`repoTagOfPath` |
| `scripts/scenario-hub.mjs`·`scenario-loop.mjs`·`scenario-manual.mjs` | 프리셋별 첫 요청·저장소 구성(허브는 백엔드·프론트엔드 저장소 2개, 전체 90분)·판정 출력. 허브만 허브·역할 세션이 모두 터미널의 실제 모델이고(`hubSessions: 'real'`), loop·manual 은 허브만 `에이전트 런타임 -p` 실제 모델이다. `scenario-manual` 은 그룹 둘(첫 요청 있음·없음)을 차례로 돌린다(둘째는 허브 실행 상한 8분) | 없음(스크립트) |
| 이전 외부 등록·정리 시나리오 스크립트 | 임시 외부 터미널 관리 도구 저장소 등록과 정리(`외부 저장소 등록 함수`) | 정리는 시나리오가 만든 워크트리를 `--force` 없이 지우고 못 지운 것은 `scenario cleanup 남김 worktree <경로>` 로 남긴다 |
| `scripts/fake-pi.mjs`·`scripts/check-scenario-project.mjs` | 모델 없는 기계 검증: 판정 순수 함수 단위 확인, `--live` 면 가짜 에이전트 런타임(허브·역할 세션 모두)로 시나리오 3개를 끝까지. 실패하면 임시 폴더를 남긴다 | `npm run check:scenario-project` |

## 관련 문서

- [[30-specs/SPEC-bots]]
- [[30-specs/SPEC-hub-orchestration]]
- [[30-specs/SPEC-ade]]
- [[30-specs/SPEC-mvp-acceptance]]
- [[20-decisions/ADR-0009-hub-command-channel]]
- [[20-decisions/ADR-0011-project-and-bot-coordinator]]
- [[20-decisions/ADR-0012-role-session-launch-via-terminal-create]]
- [[20-decisions/ADR-0013-project-scope-harness-channel]]
- [[20-decisions/ADR-0014-groups-require-project]]
- [[10-architecture/mvp-app-and-harness]]
- [[10-architecture/embedded-terminal]]
- [[40-guides/hub-scenario-check]]
- [[40-guides/build-and-verify]]
- [[external-terminal-manager-and-agent-sessions]]
