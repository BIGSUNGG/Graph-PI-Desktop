---
type: architecture
status: active
updated: 2026-12-06
tags: [architecture, project, bot, hub, room, harness, launch]
---

# projects-and-bots — 프로젝트·봇·Bots 방 설계

한 줄 요약: 프로젝트(저장소 묶음) 아래에 그룹을 두고 프로젝트마다 봇 코디네이터를 `orca terminal create --command pi …`로 띄우며, 봇·허브·세션의 `say`·`ask` 기록을 하네스 상태에서 시간순으로 합쳐 Bots 방을 만든다. 변경할 모듈, 공개 API, 데이터, 메시지 흐름, 검증, 커밋 분할안, 실측 결과를 적는다.

관련 문서: [[30-specs/SPEC-bots]], [[20-decisions/ADR-0011-project-and-bot-coordinator]], [[20-decisions/ADR-0012-role-session-launch-via-terminal-create]], [[20-decisions/ADR-0013-project-scope-harness-channel]], [[10-architecture/mvp-app-and-harness]]

이 문서의 표기: **[실측]**은 2026-12-06에 실제로 실행해 확인한 것, **[코드]**는 이 저장소 코드를 읽어 확인한 것, **[설계]**는 이번에 정한 구조, **[미실측]**은 확인하지 않은 것이다. 코드 위치는 HEAD `0eb691d` 기준이다.

## 설계 원칙

- 기존 모듈과 패턴을 쓴다: 저장은 `createGroupStore` 방식(JSON + tmp·rename), 하네스는 append-only JSONL과 `command` 레코드(ADR-0009), 전달은 `planDelivery`·`deliveryText`, 목록 계산은 순수 함수.
- 순수 함수는 `src/shared/`(렌더러와 메인이 같이 씀)나 모듈 안에 두고 단위 테스트한다. 부수효과(Orca·파일·git)는 어댑터와 서비스에 둔다.
- 새 클래스·인터페이스·계층은 실제 문제가 있을 때만 만든다. 새 서비스 둘(`projects/service.ts`, `bots/service.ts`)을 두는 이유는 `src/main/ipc.ts`(765줄)가 이미 22개 채널을 조립하고 있어 프로젝트 삭제·방 전송 같은 긴 순서를 더 얹으면 한 파일이 둘 이상의 일을 하기 때문이다. 둘 다 `createGroupStore`처럼 의존을 인자로 받는 팩토리 함수다.
- 봇·허브가 파일을 읽지 못하므로 그룹·워크트리·세션 생성은 앱이 실행한다(ADR-0013). 앱은 사용자가 만든 결정을 뒤집는 정책을 더하지 않는다.

## 모듈별 변경

### 공유(순수, `src/shared/`)

| 모듈 | 책임 | 공개 API | 변경 이유 |
| --- | --- | --- | --- |
| `src/shared/slug.ts` (신규) | 이름 → 폴더 슬러그. [[30-specs/SPEC-graph-pi-ade]] §6의 규칙(예 `고객 온보딩` → `gogaek-onboding`)을 앱 코드로 옮긴다. 지금 앱에는 슬러그 함수가 없고 `src/main/ipc.ts:578`이 정규식 치환만 쓴다 [코드]. 기준 구현은 `mock/mock-data.js`의 `M.slug` | `slugify(name: string): string` | 프로젝트 폴더·그룹 폴더·이름 검증이 같은 규칙을 써야 한다 |
| `src/shared/bots/names.ts` (신규) | 참가자 이름 규칙. 공백 → `-`, 예약어, 번호 | `ROOM_BOT = 'Bot'`, `ROOM_USER = '사용자'`, `toNameForm(name): string`, `hubName(groupName): string`, `sessionName(groupName, display): string`, `nextDisplayName(base, taken): string`, `validateGroupName(name, others): string \| null`, `validateDisplayName(name): string \| null` | 결정 3·15·18. 표시·@ 입력·검증이 같은 함수를 쓴다 |
| `src/shared/bots/mention.ts` (신규) | 앞의 `@이름` 해석 | `parseLeadingMention(text, names): MentionParse` — `{ kind: 'none', body } \| { kind: 'mention', name, body } \| { kind: 'unknown', typed }` | 결정 4·15. 이름에 공백이 없으므로 가장 긴 이름 매칭이 필요 없고 첫 공백까지가 토큰이다 |
| `src/shared/bots/route.ts` (신규) | 해석 결과를 대상 참가자로 | `routeUserInput(parsed, participants): RouteResult` — `{ ok: true, target, body } \| { ok: false, error }`. `@사용자`·알 수 없는 이름은 오류 | 결정 4, 상태·오류 표 |
| `src/shared/contract/bots.ts` (신규) | 계약 타입 | `Project`, `ProjectRepo`, `SessionRole`, `ThinkingLevel`, `RoleModels`, `RoomParticipant`, `RoomEntry`, `BotsRoomView`, `ProjectDeletePreview`, 요청·결과 타입 | 렌더러·메인이 같은 타입을 쓴다 |
| `src/shared/contract/index.ts` | IPC 채널 맵 | `group:create` 항목 제거, 아래 [[10-architecture/projects-and-bots#IPC]] 채널 추가, `AppStatus.projects`, `Settings.roleModels`·`lastProjectId`, `ViewId`에 `'bots'` | 단일 계약 |
| `src/shared/contract/harness.ts` | 레코드 계약 | `HarnessEnvelope.projectId?: string` 추가(프로젝트 범위 기록은 `groupId: ''`), `AgentCommandAction`에 `create-group`·`create-session`, `AgentCommandRecord`에 선택 필드 `args?: { preset?, prompt?, role?, repo? }`(`--value`·`--target`은 기존 `value`·`target` 필드를 그대로 쓴다) | ADR-0013 |

### 메인(`src/main/`)

| 모듈 | 책임 | 공개 API | 변경 이유 |
| --- | --- | --- | --- |
| `paths.ts` | 데이터·작업 폴더 경로 | `workspacesDir()`(`GRAPH_PI_WORKSPACES_DIR` 없으면 `os.homedir()/orca/workspaces`), `projectsFile()`, `projectStateFile(projectId)`, `launchDir(sessionId)` | Q-A1, 결정 9. 기존 `dataDir()`·`groupStateFile()`은 그대로 [코드: `paths.ts:8,:17`] |
| `state/projects.ts` (신규) | 프로젝트 저장소(JSON, tmp+rename) | `createProjectStore(file?): ProjectStore` — `list()`, `get(id)`, `create(input)`, `update(id, patch)`, `setBot(id, { sessionId, terminalId })`, `remove(id)`. 검증은 순수 함수 `validateProjectName(name, projects, existingFolders)`, `validateRepoList(repos, usedRepoPaths)` | 결정 9·10. `createGroupStore`(`state/groups.ts:54`)와 같은 동기 읽기·비동기 쓰기 큐 |
| `state/groups.ts` | 그룹 레코드 | `GroupRecord`에 `projectId: string \| null`, `sessionRoles: Record<string, SessionRole>`, `hubRepoId: string \| null`(Orca 폴더 작업공간 id) 추가. `withDefaults`(`:199` 근처)가 `null`·`{}`를 채운다. `GroupStore`에 `setProject(groupId, projectId)`, `setSessionRole(groupId, sessionId, role)` 추가. 세션 표시 이름은 기존 `setAlias('session', id, name)`을 쓴다 | 결정 7·11·17·18. 파일 `version: 1`은 유지한다 |
| `state/store.ts` | 앱 설정 | `sanitize`(`:77-90`)에 `roleModels`(알 수 없는 값 → `null`)와 `lastProjectId` 추가. `DEFAULT_SETTINGS`에 기본값 | 결정 12. `sanitize`는 알 수 없는 필드를 버리므로 추가하지 않으면 저장되지 않는다 [코드] |
| `orca/terminals.ts` | PTY 터미널 | `createTerminal({ cwd, title, command, shell }): Promise<OrcaRunResult<{ terminalId: string }>>`, `closeTerminal(terminalId)` 추가. 기존 `sendToTerminal`·`readTerminal`·`waitTerminal` 유지 | ADR-0012 |
| `orca/projects.ts` | 저장소·폴더 등록 | `registerFolder(path): Promise<OrcaRunResult<{ repoId: string }>>`(`repo add --path <p> --kind folder`), `hideRepo(repoId)`(`repo hide`). 기존 `addProject(path)`는 저장소 검증용으로 유지 | 폴더 작업공간이 아니면 `selector_not_found`(실측 P0) |
| `orca/index.ts` | Orca 서비스 | `OrcaService`에 위 네 함수 노출. `launchPi`는 사용자가 직접 만드는 세션(수동 경로, Q-A16)에서 계속 쓴다 | 한 표면 |
| `pi/launch.ts` (신규) | pi 실행 인자·쉘 명령 조립, 시작 | `buildPiArgs(input): string[]`, `toShellCommand(args, shell): string`, `launchRoleSession(deps, req): Promise<OrcaRunResult<{ sessionId: string; terminalId: string }>>` | ADR-0012. 봇·허브·역할 세션 시작이 한 곳을 지난다 |
| `pi/models.ts` | 모델 목록 | 기존 `readModelOptions()`(`models-store.json`, `models:list`용) 유지. `parseListModels(stdout): PiModel[]`, `listPiModels(): Promise<{ ok: true; models: PiModel[] } \| { ok: false; error: string }>` 추가 | 결정 12. 실행 경로는 실측 P7 |
| `pi/lineage.ts` | 세션 ↔ 그룹 매칭 | `GroupSessionsOptions.excludeSessionIds?: readonly string[]` 추가 | 봇 세션의 cwd(프로젝트 폴더)는 그룹 허브 폴더의 상위 경로라 `groupSessions`의 `ancestorOfRoot`(`lineage.ts:73-107`)가 이 세션을 모든 그룹의 허브(`isHub`)로 잡는다 [코드]. 봇 세션 id를 제외한다 |
| `pi/hub.ts` | 허브 재생성 계획 | `planHub` 재사용(Q-A10). 봇 재생성도 같은 함수를 `hubCwd = project.folder`, `hubSessionId = project.botSessionId`로 호출한다 | 재사용 |
| `preset.ts` | 지시문 | `botSystemPrompt(ctx)`, `botInitialPrompt(ctx)`, `roleSystemPrompt(role, ctx)`, `roleInitialPrompt(role, ctx)` 추가. `hubSystemPrompt`·`hubInitialPrompt`에 프로젝트 id·`say --to Bot`·`create-session`·`say --to 사용자` 규칙 추가 | 결정 6·8·14, [[30-specs/SPEC-bots#지시문 요건]] |
| `harness/commands.ts` | 명령 계획·실행 | `planCommand`에 `create-group`·`create-session` 분기. 순수 함수 `planCreateGroup(input, project, groups): CreateGroupPlan`, `planCreateSession(input, group, project, existingNames): CreateSessionPlan`. `CommandDeps`에 `launchRole`, `registerFolder`, `createWorktree`(기존), `groups`, `projects` | ADR-0013. 판정(계획)과 실행을 나누는 기존 구조(`commands.ts:32`, `:66`) |
| `harness/bridge.ts` | 하네스 읽기·쓰기 | `readSnapshot(groupId)`와 같은 방식의 `readProjectSnapshot(projectId)`, `appendProject(projectId, record)` | 프로젝트 상태 파일 |
| `projects/service.ts` (신규) | 프로젝트 수명 | `createProjectService(deps): ProjectService` — `create(req)`, `update(req)`, `restartBot(projectId)`, `deletePreview(projectId)`, `delete(req)`, `moveGroup(req)` | 결정 9·10·11·16·17. 긴 순서를 ipc.ts 밖으로 |
| `bots/room.ts` (신규) | 방 합성(순수) | `buildRoom(input): BotsRoomView` — 입력은 프로젝트, 그룹 목록, 프로젝트 스냅샷, 그룹 스냅샷들, 세션 목록 | 결정 2·3·14. 저장하지 않고 계산한다 |
| `bots/service.ts` (신규) | 방 조회·전송 | `createBotsService(deps): BotsService` — `room(projectId)`, `send(projectId, text)` | 결정 4 |
| `ipc.ts` | 조립 | `group:create` 핸들러(`:577-607`)와 채널 항목(`:761`) 삭제, 새 채널 등록, `deliverMessages`를 프로젝트 범위까지 확장(`deliverProjectMessages`), `executePendingCommands`(`:257`)를 프로젝트 범위까지 확장, 펌프(`:443`, `:466`)를 `lastGroupId` 하나가 아니라 모든 프로젝트·그룹으로 확장, `harness:answer`(`:539`) 범위 확장 | 봇이 만든 그룹은 선택되지 않아도 전달·실행되어야 한다 |
| `index.ts` | 앱 시작 | 프로젝트 저장소·서비스 생성, 시작 시 각 프로젝트의 봇 확인(`ensureBot`, `ensureHub`와 같은 방식, `ipc.ts:346`) | 봇은 앱이 꺼졌다 켜져도 있어야 한다 |

### 하네스 패키지(`packages/harness/src/`)

| 모듈 | 변경 | 이유 |
| --- | --- | --- |
| `store.ts` | `createHarnessStore({ dataDir, scope })`: `scope`는 `'group'`(기본, 지금 동작) 또는 `'project'`. 경로만 다르다(`projects/<id>/state.jsonl`). 메서드 이름·시그니처는 그대로(키 인자는 범위 id) | `ctx.groupId`를 키로 쓰는 곳이 모두 그대로 동작한다 [코드: `cli.ts:60`, `:736-755`] |
| `paths.ts`·`src/main/paths.ts` | `projectStateFile(projectId)` 추가(두 곳이 같은 규칙, 기존 주석 `paths.ts:3-5`) | 앱과 CLI가 같은 파일을 본다 |
| `envelope.ts` | `EnvelopeInput.projectId?` | 프로젝트 기록 봉투 |
| `cli.ts` | 공통 플래그 `--project <id>`. `resolveScope(args)`가 `--group`·`--project` 중 정확히 하나를 요구한다(둘 다 또는 둘 다 없음 → usage 오류, exit 2, 아무것도 쓰지 않음). `Ctx`에 `scopeId`(저장소 키)를 더하고 `groupId`는 봉투 값으로 둔다. `COMMAND_ACTIONS`(`:94`)에 두 액션. `command`가 `--preset`·`--prompt`·`--role`·`--repo`·`--target`을 받는다. 프로젝트 범위에서는 `say --to`가 이름을 받는다 | ADR-0013. `groupFlagLines`(`:383`)가 지금 `--group`을 필수로 검사한다 [코드] |
| `cli-help.ts` | 새 플래그·액션·예시 | 모든 명령·플래그는 도움말에 있어야 한다(AX-07). `cli-help.test.ts`가 예시를 실행한다 |
| `records.ts` | `applyRecords`는 범위와 무관하게 재생한다. 변경 없음 | 재사용 |

### 렌더러(`src/renderer/src/`)

| 모듈 | 변경 |
| --- | --- |
| `shell/ViewSwitch.tsx`, `App.tsx`, `shell/…` | `Bots` 버튼을 목록 맨 위에 추가, `ViewId`에 `'bots'`, `VIEWS`(`state/store.ts:23`) 갱신. 기본 화면은 보드 유지 |
| `views/BotsView.tsx` (신규) | 방 머리, 줄 목록, 질문 카드(`chat/QuestionCards.tsx`가 받는 목록 인자 확장), 입력창과 @ 팝업. 팝업 키보드 규칙은 [[30-specs/SPEC-hub-orchestration]] §9.1 8항이고 `chat/refMenuKeys.ts`의 순수 함수 사용 가능 여부는 구현 때 코드를 읽고 정한다 |
| `shell/Sidebar.tsx` | 섹션 머리 `프로젝트`, 프로젝트 ⊃ 그룹 ⊃ 워크트리, `프로젝트 없음` 구역. `새 그룹` 버튼(`:208-212` 근처) 삭제 |
| `dialogs/ProjectDialog.tsx`, `ProjectDeleteDialog.tsx`, `SettingsDialog.tsx`, `GroupEditDialog.tsx` (신규) | 목업의 대화상자를 구현한다. `GroupEditDialog`는 `프로젝트` 선택만 가진다(앱에는 지금 그룹 편집 대화상자가 없다: `Sidebar.tsx:268` `.grp-more`는 장식 [코드]) |
| `dialogs/DialogHost.tsx` | 대화상자 종류 갱신. `GroupCreateDialog.tsx` 삭제와 `:43,:71,:145,:328` 참조 정리 |
| `state/app-store.tsx` | 프로젝트·방 상태, 선택된 프로젝트(`lastProjectId`), `bots` 푸시 구독 |

## 공개 API

### IPC

모든 응답은 실패를 결과 객체로 돌려준다(throw 금지, [[10-architecture/mvp-app-and-harness#데이터 흐름]]).

| 채널 | 요청 → 응답 | 비고 |
| --- | --- | --- |
| `project:create` | `{ name, repos: string[] }` → `{ ok, projectId, error?, botError? }` | 검증 실패는 `error`. 봇 시작 실패는 프로젝트를 남기고 `botError` |
| `project:update` | `{ projectId, name, repos: string[] }` → `MutationResult` | 사용 중 저장소 제거는 오류 |
| `project:restart-bot` | `{ projectId }` → `MutationResult` | `봇 다시 시작` |
| `project:delete-preview` | `{ projectId }` → `ProjectDeletePreview` — `{ groups, worktrees, dirty: { name, branch, path }[], unmerged: { repo, branch }[], runningSessions }` | 미커밋은 `git -C <path> status --porcelain`(짧은 시간 제한), 경로가 없으면 없음으로 센다 |
| `project:delete` | `{ projectId, confirmName }` → `MutationResult` | 앱이 이름 일치를 다시 검사한다 |
| `group:move` | `{ groupId, projectId: string \| null }` → `MutationResult` | 저장소 불일치·이름 중복은 오류 문구 반환 |
| `bots:room` | `{ projectId }` → `BotsRoomView` | 계산 결과. 푸시 `{ type: 'bots', projectId }`로 다시 읽는다 |
| `bots:send` | `{ projectId, text }` → `MutationResult` | 오류 문구는 [[30-specs/SPEC-bots#상태·오류 처리]] |
| `models:pi` | → `{ ok: true, models } \| { ok: false, error }` | `pi --list-models` |
| `harness:answer` | 요청에 `projectId?` 추가 | 프로젝트 범위 질문 답변 |
| 제거 | `group:create` | 결정 7 |
| 확장 | `app:status`(`projects`), `app:settings:set`(`roleModels`, `lastProjectId`) | |

### 하네스 CLI

호출은 지금처럼 `node "<harnessCliPath>" …`이다(`src/main/ipc.ts:60`). 앱과 같은 `GRAPH_PI_DATA_DIR`을 써야 한다.

| 쓰는 쪽 | 명령 |
| --- | --- |
| 봇 | `command --project <id> --action create-group --value "<그룹 이름>" --preset feature\|loop\|manual --prompt "<첫 프롬프트>"` |
| 봇 | `say --project <id> --to "<그룹>/허브" --text "…"`, `say --project <id> --to 사용자 --text "…"` |
| 봇 | `ask --project <id> --header … --question … --option …` |
| 봇 | `show --project <id>` — 프로젝트 기록, 소속 그룹(id·이름·허브 표시 이름·프리셋), 명령 결과 |
| 허브 | `command --group <gid> --action create-session --role planner\|implementer\|reviewer --value "<표시 이름>" --repo "<저장소>" [--target <워크트리 id>] --prompt "<지시>"` — 결과 `session=<id> name=<표시 이름> worktree=<id>` |
| 허브 | `say --project <id> --session <허브 세션 id> --to Bot --text "…"` |
| 허브·세션 | `say --group <gid> --session <id> --to 사용자 --text "…"` |
| 허브 | 기존 `command --action remove-worktree` 등은 그룹 범위로 그대로 |

### 함수 시그니처(핵심)

```ts
// src/main/pi/launch.ts
type LaunchRole = 'bot' | 'hub' | 'planner' | 'implementer' | 'reviewer';
type PiLaunchInput = {
  role: LaunchRole; sessionId: string; name: string;
  model: string | null; thinking: ThinkingLevel | null;
  systemPromptFile: string | null; firstPromptFile: string | null;
};
function buildPiArgs(input: PiLaunchInput): string[];
function toShellCommand(args: readonly string[], shell: 'powershell' | 'cmd'): string;

// src/shared/bots/names.ts
function nextDisplayName(base: string, taken: readonly string[]): string; // 겹치면 2부터 비어 있는 가장 작은 번호

// src/main/bots/room.ts
type RoomParticipant = { id: string; name: string; kind: 'user' | 'bot' | 'hub' | 'session'; groupId: string | null };
type RoomEntry =
  | { kind: 'message'; id: string; at: string; from: string; to: string; body: string;
      status: 'pending' | 'delivered' | 'failed'; failureReason: string | null }
  | { kind: 'question'; id: string; at: string; from: string; question: QuestionRecord; groupId: string | null };
type BotsRoomView = { projectId: string; participants: RoomParticipant[]; entries: RoomEntry[]; pendingQuestions: number };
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
  repos: { path: string; orcaRepoId: string | null }[];
  botSessionId: string | null; // 시작 때 앱이 정해 --session-id로 준다
  botTerminalId: string | null;
  createdAt: string;
};

// <dataDir>/groups.json (version 1 유지) — GroupRecord에 더하는 필드
type GroupRecordAdded = {
  projectId: string | null;                    // null = 프로젝트 없음
  sessionRoles: Record<string, SessionRole>;   // sessionId → 'planner' | 'implementer' | 'reviewer'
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

- 번호 고정: 세션을 만들 때 `nextDisplayName(base, takenNames)`를 한 번 호출해 결과를 `sessionNames`에 저장한다. 이후 어느 코드도 이 값을 다시 계산하지 않는다. 앞 세션이 지워져도 `구현자2`는 그대로다.
- 이름 계산: 방의 참가자 이름 `<그룹>/<표시 이름>`은 저장하지 않고 `toNameForm(group.name)` + `/` + 표시 이름으로 계산한다. 표시 이름이 없으면 세션 별칭 → 역할 라벨 → 세션 제목 순서(Q-A20)이고, 세션 제목은 `titleForFile`(`lineage.ts:42`)이 쓴다.
- 하네스 상태 파일은 `<dataDir>/groups/<groupId>/state.jsonl`(그대로)과 `<dataDir>/projects/<projectId>/state.jsonl`(신규)이다.
- 지시문·첫 프롬프트 파일은 `<dataDir>/launch/<sessionId>/{system,first}.md`에 쓴다. 프로젝트 삭제 때 함께 지운다.

## 메시지 흐름

### 사용자 → 에이전트 (`bots:send`)

1. 렌더러 입력 `text`. `parseLeadingMention(text, participantNames)`가 앞 `@이름`을 뗀다. `@`가 없으면 `Bot`이 붙는다.
2. `routeUserInput`이 대상 참가자(`bot` | `hub` | `session`)를 정한다. 알 수 없는 이름·`@사용자`·빈 본문은 여기서 오류로 끝난다(기록 없음).
3. 프로젝트 상태 파일에 사용자 메시지(`AgentMessageRecord`, 보낸 쪽 `사용자`)를 append한다. 방에는 `사용자 : @<이름> 본문`으로 보인다.
4. 대상의 터미널을 찾는다: 봇은 `project.botTerminalId`, 허브·세션은 `terminalIdFor(groupId, session)`(`ipc.ts:111-118`). 터미널이 있고 살아 있으면 `orca.sendPrompt(terminalId, body)`로 **본문만** 보낸다(`deliveryText` 포장 없음, 결정 4). 꺼져 있으면 `planDelivery`(`pi/messages.ts:44`)의 재개 정책을 따른다: 세션 id를 아는 대상은 `launchRoleSession`을 같은 `--session-id`로 다시 시작해 프롬프트를 전달하고, 재개에 실패하면 메시지를 `failed`로 정리한다(Q-A6).
5. 전달 결과는 같은 id의 전이 레코드로 append한다(기존 `settled` 패턴, `ipc.ts:725`).

### 에이전트 → 에이전트·사용자

- `say`는 범위에 따라 프로젝트 또는 그룹 상태 파일에 `pending`으로 쌓인다. 앱 펌프가 읽는다.
  - 받는 쪽이 `사용자`이면 전달할 터미널이 없다. 앱이 바로 `delivered`로 정리한다(방에서 보인다). 지금 `deliverMessages`(`ipc.ts:143`)는 받는 세션이 없으면 `failed`로 정리하므로 이 분기를 먼저 넣는다.
  - 받는 쪽이 세션이면 지금처럼 `planDelivery` + `deliveryText`(보낸 이름과 답장 명령 포함, AX-09)로 보낸다. 프로젝트 범위 메시지는 같은 로직을 `deliverProjectMessages(projectId)`가 처리하며 답장 명령은 `say --project … --session <받는 세션 id> --to "<보낸 이름>"`이다.
- 프로젝트 범위의 `--to` 이름은 앱이 해석한다. 이름이 참가자 목록에 없으면 메시지를 `failed`(`받는 이름을 찾을 수 없습니다: <이름>`)로 정리하고 보낸 쪽은 `show`로 읽는다.

### 방 합성 (`buildRoom`)

1. 입력: 프로젝트 상태의 `messages`·`questions`, 프로젝트 소속 그룹마다의 그룹 상태 `messages`·`questions`, 세션 목록(`pi.sessions`), 그룹 레코드(`sessionNames`·`sessionRoles`).
2. 참가자: `Bot`(봇 세션 id), 그룹마다 `<그룹>/허브`, 살아 있는 세션마다 `<그룹>/<표시 이름>`, `사용자`. 이름은 `toNameForm` 결과.
3. 줄: 메시지 레코드를 `{from, to}` 이름으로 바꿔 `createdAt`, 같으면 `seq`·id 순으로 합친다. `command` 레코드·도구 호출·사고 기록은 넣지 않는다. 질문은 `question` 줄(보낸 이름 포함)로 넣는다.
4. 사용자에게 가는 답은 `say --to 사용자` 기록뿐이다(결정 14). 세션 JSONL은 읽지 않는다. 삭제된 세션이 남긴 줄은 저장된 표시 이름(`sessionNames`)으로 계속 보인다.
5. 이름 해석은 `toSessionId` 원문이 세션 id인 경우(그룹 범위)와 이름인 경우(프로젝트 범위) 둘 다 받는다.
6. `group` 상태·프로젝트 상태·세션이 바뀌면 `{ type: 'bots', projectId }`를 푸시해 렌더러가 `bots:room`을 다시 읽는다.

### 질문 응답

`harness:answer`가 `projectId` 또는 `groupId`를 받아 해당 범위 상태 파일에 응답 레코드를 append하고 질문한 세션에 응답을 전달한다(`answerQuestion`·`resumeAfterAnswer`, `ipc.ts:645`, `:669`를 범위 인자로 일반화). 인스펙터 카드·세션 채팅 인라인 카드는 같은 스냅샷에서 그리므로 함께 갱신된다(결정 5).

## 봇·허브 실행 인자 조립 위치

1. 지시문은 `src/main/preset.ts`의 `botSystemPrompt`·`hubSystemPrompt`·`roleSystemPrompt`가 문자열로 만든다. 프로젝트 id, 그룹 id, 자기 세션 id, 하네스 CLI 경로(`ipc.ts:60`)를 받는다.
2. `launchRoleSession`이 지시문·첫 프롬프트를 `<dataDir>/launch/<sessionId>/`에 파일로 쓰고 `buildPiArgs`로 인자를 만든다.
   - 봇·허브만 `--exclude-tools read,edit,write`.
   - `--model <id>`·`--thinking <수준>`은 `Settings.roleModels[role]`에 값이 있을 때만(빈칸이면 pi 기본값). 모델 id에 `:`가 들어갈 수 있으므로 `:수준` 접미사 대신 `--thinking`을 쓴다.
   - `--session-id <새 id>`, `--name "<표시 이름>"`, `--append-system-prompt <system.md 경로>`, 마지막에 `@<first.md 경로>`.
3. `toShellCommand`가 PowerShell 규칙(작은따옴표, `'` → `''`)으로 한 줄로 만들고 `orca terminal create --worktree path:<cwd> --title <표시 이름> --shell powershell.exe --command "<한 줄>" --json`을 부른다. 쉘은 `powershell.exe`로 명시한다(Windows에 항상 있다). 반환된 터미널 핸들을 저장한다.
4. 호출하는 곳: 프로젝트 생성·봇 재시작(`projects/service.ts`), `create-group` 실행(허브), `create-session` 실행(역할 세션), 꺼진 대상 재개(`bots/service.ts`·`ipc.ts`).
5. 시작 전 폴더가 Orca 작업공간이어야 한다: 프로젝트 폴더와 허브 폴더는 `registerFolder`를 먼저 부른다(실측 P0).
6. 사용자가 직접 만드는 세션(`pi:start`, `worktree:create`)은 지금처럼 `launchPi`(`orca agent launch`)를 쓴다(Q-A16).

## 삭제·이동

### 프로젝트 삭제 순서 (`ProjectService.delete`)

1. 이름 일치 재검사. Orca 연결이 없으면 중단.
2. 터미널 정리: 봇, 모든 그룹의 허브·세션 터미널을 `orca terminal close`.
3. 그룹마다 워크트리: `orca worktree rm --worktree <id> --force`, 이어서 그 브랜치를 `git -C <저장소> branch -D <브랜치>`로 지운다(결정 16).
4. 세션 기록(JSONL) 삭제: 봇·허브·세션의 `PiSession.filePath`.
5. 하네스 상태 삭제: `<dataDir>/groups/<groupId>/`, `<dataDir>/projects/<projectId>/`, `<dataDir>/launch/<sessionId>/`.
6. 그룹 레코드 제거, `orca repo hide`(프로젝트 폴더·허브 폴더 작업공간), 프로젝트 작업 폴더 삭제.
7. 프로젝트 레코드 제거(마지막).

각 단계의 결과를 모은다. 하나라도 실패하면 프로젝트 레코드를 남기고 `삭제하지 못했습니다: <사유>`에 남은 항목을 적는다(UX-10 원칙). `repo hide`가 폴더가 이미 지워진 뒤에도 동작하는지는 [미실측]이다. 순서를 6단계의 `hide` → 폴더 삭제로 둔 이유다.

### 병합되지 않은 브랜치

후보 판정: 프로젝트 워크트리 브랜치 중 해당 저장소 본 체크아웃의 현재 브랜치에 병합되지 않은 것. 판정 명령(예: `git branch --no-merged`)은 **[미실측]**이며 구현 단계에서 임시 저장소로 실측한 뒤 확정한다.

### 그룹 이동 (`ProjectService.moveGroup`)

`projectId`가 `null`이 아니면 그룹의 워크트리가 쓰는 저장소(`GroupRecord.worktreePaths`의 저장소 경로)가 모두 대상 프로젝트의 `repos`에 있어야 한다. 아니면 SPEC 오류 문구로 막는다. 같은 이름(`toNameForm` 비교)의 그룹이 대상에 있으면 막는다. `null`로 빼는 것은 허용한다. 그룹 폴더(`hubCwd`)는 옮기지 않는다. 워크트리가 쓰는 저장소를 알아내는 방법(워크트리 경로 → 저장소)은 Orca 워크트리 정보(`OrcaWorktree`)를 쓰며 구현 단계에서 필드 이름을 확정한다 [미실측].

## 검증 설계

### 단위 테스트 (`node --test`, 기존 방식)

| 파일 | 검증 |
| --- | --- |
| `src/shared/slug.test.ts` | SPEC-graph-pi-ade §6 예시, 빈 슬러그 거부 |
| `src/shared/bots/names.test.ts` | `-` 변환, 예약어(`Bot`·`사용자`)·`/` 거부, `nextDisplayName`(`구현자` → `구현자2` → `구현자3`, 앞 세션 삭제 뒤 번호 유지), 그룹 사이 번호 독립 |
| `src/shared/bots/mention.test.ts` | `@` 없음 → `none`, 알 수 없는 이름 → `unknown`, 본문 중간 `@` 보존, 빈 본문, 앞 공백 처리 |
| `src/shared/bots/route.test.ts` | `Bot`·허브·세션 분기, `@사용자` 거부, 삭제된 세션, 다른 프로젝트 그룹 거부 |
| `src/main/pi/launch.test.ts` | 봇·허브만 `--exclude-tools`, 빈칸이면 `--model`·`--thinking` 없음, `:` 든 모델 id, 공백·작은따옴표·한글 경로 인용, `--session-id` 형식 |
| `src/main/pi/models.test.ts` | `parseListModels`(머리글 무시, `:free` 접미사, 빈 출력, 깨진 줄) |
| `src/main/state/projects.test.ts` | 원자 저장, 이름·폴더 중복, 저장소 추가·제거, 사용 중 저장소 제거 거부 |
| `src/main/state/store.test.ts` | `roleModels` sanitize(알 수 없는 값 → `null`), `view: 'bots'` 보존 |
| `src/main/harness/commands.test.ts` | `create-group`(첫 프롬프트 필수 규칙: 기존 e2e `group-create.spec.ts`의 프리셋 규칙을 여기로 옮김), 저장소가 프로젝트 밖이면 실패, 번호 고정, 실패 사유 |
| `src/main/bots/room.test.ts` | 프로젝트·그룹 메시지 시간순 합성, 질문 줄, `say --to 사용자`만 사용자 답, 다른 프로젝트 그룹 제외, 삭제된 세션 이름 유지 |
| `src/main/pi/lineage.test.ts` | 봇 세션이 그룹 허브로 잡히지 않음(`excludeSessionIds`) |
| `src/main/preset.test.ts` | 봇·허브 지시문이 [[30-specs/SPEC-bots#지시문 요건]]을 모두 포함(`say --to 사용자`, `--exclude-tools` 규칙 문장 등) |
| `packages/harness/src/cli-project.test.ts`, `cli-help.test.ts` | `--project`와 `--group` 동시 → exit 2·무기록, 새 액션 플래그 검증, 프로젝트 상태 경로, 도움말 예시 실행 |

### e2e (Playwright + Electron, 기존 방식)

환경: `GRAPH_PI_DATA_DIR`(mkdtemp), `GRAPH_PI_WORKSPACES_DIR`(mkdtemp), `GP_ORCA_FIXTURE`, `PI_SESSIONS_DIR`, `NODE_ENV=production`, 창 1240×860. 상태 파일을 직접 시드한다. 실제 pi·Orca 생성은 e2e가 다루지 않는다.

| 파일 | 검증 |
| --- | --- |
| `e2e/bots-nav.spec.ts` | `Bots` 버튼이 목록 맨 위, 누르면 방, 기존 4화면 탭 순서 규칙 |
| `e2e/bots-room.spec.ts` | 줄 형식, `-` 이름, 시간순 혼합, 도구·사고 로그 없음 |
| `e2e/bots-composer.spec.ts` | `@` 팝업, `@Bot` 자동, 알 수 없는 이름·`@사용자` 차단 |
| `e2e/bots-question.spec.ts` | 방의 질문 카드 답변이 인스펙터 카드·인라인 카드와 함께 갱신 |
| `e2e/project-dialog.spec.ts` | 생성(저장소 하나씩, 오류 문구) |
| `e2e/project-edit-delete.spec.ts` | 편집(사용 중 저장소 제거 불가), 삭제 대화상자(수·미커밋·미병합·이름 입력) |
| `e2e/project-sidebar.spec.ts` | 프로젝트 ⊃ 그룹 ⊃ 워크트리, `프로젝트 없음`, 그룹 이동·불일치 오류 |
| `e2e/role-models.spec.ts` | 설정 대화상자 5칸 저장·복원, 빈칸 |

### 시나리오 `scripts/scenario-bots.mjs`

`scripts/scenario-hub.mjs`·[[40-guides/hub-scenario-check]]와 같은 방식(임시 데이터 폴더와 임시 git 저장소, 실제 pi, 출력 `phaseN=ok|fail`·`PASS|FAIL`, exit 0/1). pi는 `process.execPath`로 `cli.js`를 직접 실행한다(`pi.cmd` 쉘 경유는 인용·도구 제한이 깨진다, hub-scenario-check.md 근거).

| 단계 | 내용 |
| --- | --- |
| 준비 | 임시 `projects.json`·빈 `groups.json`·임시 git 저장소 |
| 1 봇 | `buildPiArgs({ role: 'bot' })` + `-p`로 "새 기능: 로그인 화면 추가" → `create-group` 명령 또는 `ask`가 기록되는지 |
| 2 실행기 흉내 | 기록된 `create-group`을 `planCreateGroup`으로 계획하고 그룹 레코드를 만든다 |
| 3 허브 | `buildPiArgs({ role: 'hub' })`로 시작 → `create-session`이 역할 enum·`--repo`(프로젝트 저장소)로 기록되는지, Feature면 `ask` 후 `-c`로 이어서 |
| 4 보고 | 허브의 `say --to Bot` 기록 |
| 5 제한 | 세션 JSONL의 도구 목록에 `read`·`edit`·`write`가 없고 호출도 0건 |
| 정리 | `orca worktree rm`, 임시 폴더 삭제 |

실패 조건: 단계 누락, 제한 도구 사용, CLI exit 2(`알 수 없는`), 남은 워크트리. 모델 출력은 확률적이라 재시도 기준은 가이드의 방식을 따른다.

### 실행 순서

`npm run typecheck && npm run build && npm test && npx playwright test && npm run check:acceptance`, 이어서 `node --check scripts/scenario-bots.mjs && node scripts/scenario-bots.mjs`. 전체 관문은 [[40-guides/build-and-verify]].

## 커밋 단위 구현 분할안

영향 분석의 20개 단위를 결정 14~18 반영해 갱신한 것이다. 순서: 1 → 2 → (3, 4) → 5 → 6 → 7 → 9 → 10 → 11 → 12 → 13 → 14 → 15 → 16 → 17 → 18 → 19 → 20, 8은 7 뒤. `src/main/ipc.ts`를 고치는 7·11·12·13·15는 같은 파일이라 반드시 순차로 진행한다. 각 단위의 게이트는 그 단위가 건드린 범위의 단위 테스트와 `npm run typecheck`다.

| # | 단위 | 주요 파일 | 결정 14~18 반영 |
| --- | --- | --- | --- |
| 1 | 기획 문서 | `SPEC-bots.md`, glossary | (이번 단계) |
| 2 | ADR와 문서 충돌 정리 | ADR-0011~0013, 기존 SPEC 3종 | (이번 단계) |
| 3 | 목업 ① Bots 방 | `mock/index.html`, `mock-data.js`, `_check.js` | (이번 단계) |
| 4 | 목업 ② 사이드바·프로젝트 대화상자·역할 모델·그룹 생성 제거 | 같음 + `verify-planning.mjs`, `COVERAGE.md` | 결정 16·17 대화상자·오류 |
| 5 | 공유 순수 함수 | `shared/slug.ts`, `shared/bots/{names,mention,route}.ts` + 테스트 | 결정 15(`-` 이름), 18(`nextDisplayName`) |
| 6 | 실행 조립 | `pi/launch.ts`, `orca/terminals.ts`(`createTerminal`·`closeTerminal`), `orca/projects.ts`(`registerFolder`·`hideRepo`), `orca/index.ts` | ADR-0012. 실측 P1·P2·P4 반영 |
| 7 | 모델 목록·설정 | `pi/models.ts`(`listPiModels`), `Settings.roleModels`, `state/store.ts`, `models:pi` | 결정 12 |
| 8 | 설정 UI (7 뒤) | `dialogs/SettingsDialog.tsx`, `e2e/role-models.spec.ts` | |
| 9 | 프로젝트 저장소·경로·계약 | `state/projects.ts`, `state/groups.ts`(`projectId`·`sessionRoles`·`hubRepoId`), `paths.ts`, `contract/bots.ts`, `AppStatus.projects` | 결정 18 저장 필드 |
| 10 | 하네스 프로젝트 범위 | `packages/harness/src/{cli,store,paths,envelope,cli-help}.ts`, `contract/harness.ts`, `cli-project.test.ts` | ADR-0013 |
| 11 | 봇 세션 제외·다중 펌프 | `pi/lineage.ts`(`excludeSessionIds`), `ipc.ts` 펌프(`:443`, `:466`)를 전체 그룹으로 | C5 |
| 12 | 프로젝트 IPC | `projects/service.ts`, `ipc.ts`(`project:*`, `group:move`, `ensureBot`) | 결정 16 삭제 범위(JSONL·상태 파일·폴더·브랜치)와 미병합 미리보기, 결정 17 이동 차단·역방향 허용 |
| 13 | 명령 실행기 | `harness/commands.ts`(`create-group`·`create-session`), `planCreateGroup`·`planCreateSession` | 결정 18 번호를 생성 시 한 번 저장 |
| 14 | 지시문 | `preset.ts`, `preset.test.ts`, `cli-help.ts` | 결정 14: `say --to 사용자` 규칙 문장, 결정 8 |
| 15 | 방 합성·전송 | `bots/room.ts`, `bots/service.ts`, `bots:room`·`bots:send`, `harness:answer` 범위 | 결정 14: `say --to 사용자` 기록만, 결정 15 이름 |
| 16 | Bots 화면 | `ViewId`·`VIEWS`, `ViewSwitch.tsx`, `App.tsx`, `views/BotsView.tsx`, `QuestionCards.tsx`, `app-store.tsx`, e2e `bots-*` | |
| 17 | 사이드바·프로젝트 대화상자·그룹 편집 | `Sidebar.tsx`, `dialogs/Project*.tsx`, `GroupEditDialog.tsx`, e2e `project-*` | 결정 16·17 UI |
| 18 | 사용자 그룹 생성 제거 | `GroupCreateDialog.tsx` 삭제, `DialogHost.tsx`, `App.tsx`, `ipc.ts:577-607`, 계약, e2e 수정, `acceptance-map.json` | 결정 7 |
| 19 | 시나리오 | `scripts/scenario-bots.mjs`, `package.json`, `hub-scenario-check.md`, `scenario-hub.mjs`의 워크트리 수 기준 | |
| 20 | 문서 마무리 | 작업일지, `mvp-app-and-harness.md` 상태 저장 표, `build-and-verify.md`, `ux-ax-audit.md`, `SPEC-mvp-acceptance.md` | |

### 기존 검사 중 이번 변경으로 깨지는 것

`e2e/group-create.spec.ts`(삭제, 프리셋 규칙은 단위로 이동), `e2e/dialog-focus.spec.ts:127`, `e2e/flows.spec.ts:54`, `e2e/sidebar-a11y.spec.ts:180-182`, `e2e/keyboard-tabs.spec.ts:95,:110-117`(화면 전환 목록에 Bots 추가), `scripts/acceptance-map.json` 16·17·62행(`scripts/check-acceptance.mjs:148`), `scripts/scenario-hub.mjs:58,:59`의 워크트리 수 기준, `src/main/preset.test.ts`의 문자열 단언 [미실측].

## 실측 결과 (2026-12-06)

환경: Windows, Orca 1.4.282, pi 1.6.1, Node v26.13.0, Orca 터미널 기본 쉘 PowerShell 7.7.0. 모든 측정은 `C:/tmp/gpd-bots/probe/` 아래 임시 폴더에서 했다. 사용자 저장소·기존 그룹·워크트리는 만들거나 지우지 않았다.

### 영향 분석 7.C 1번 — `orca terminal create --command` 인용 [실측]

- `orca terminal create --worktree path:<폴더> --title <제목> --command "<한 줄>" --json`의 `--command`는 호스트 쉘에 입력된다. 옵션: `--worktree --title --command --shell --focus --keep-open --json`. 결과: `terminal.{handle, processId, tabId, paneKey, ptyId, worktreeId, title}`.
- 다음 인자가 자식 프로세스에 **정확히 그대로** 도착했다(인자 에코 스크립트로 확인): `--exclude-tools read,edit,write`, `--thinking high`, `--session-id probe1abc`, `--name "프로 브/구현자2"`, `--append-system-prompt "<공백 든 경로>"`, `"@<공백 든 경로>"`. 터미널 cwd는 `--worktree` 경로였다.
- 인용 규칙: PowerShell은 작은따옴표 리터럴이 그대로 전달된다(`'a''b c $x & y'` → `a'b c $x & y`). 따옴표 없는 `(get-date)`는 계산되므로 인용이 필수다. PowerShell 쌍따옴표 안의 `\"`는 이스케이프가 아니어서 터미널이 `>>` 연속 입력에 멈췄다(Ctrl+C로 해제). `--shell pwsh.exe`·`powershell.exe`(작은따옴표)와 `--shell cmd.exe`(쌍따옴표)가 같은 인자를 만들었다.
- 쉼표 목록(`read,edit,write`)은 pwsh 7.7에서 한 인자로 도착했다(따옴표로 감싸는 것을 유지한다).
- [미실측]: WSL·bash 쉘, Windows PowerShell 5.1에서의 인자 안 쌍따옴표.
- 결론: `toShellCommand(args, shell)`이 쉘별로 인용한다. 설계는 `powershell.exe`를 명시한다.

### 7.C 2번 — `@파일`과 `--session-id`가 세션 파일 헤더 id가 되는가 [실측]

- `pi --session-dir <임시> --no-extensions --no-skills --no-context-files --no-mcp --exclude-tools read,edit,write --thinking off --session-id probe2abc --name "probe 이름 구현자2" --append-system-prompt <파일> @<첫 프롬프트 파일>`를 Orca 터미널에서 실행했다.
- 세션 파일 `<ISO시각>_probe2abc.jsonl`의 1행 `{"type":"session","version":3,"id":"probe2abc",…,"cwd":"…"}` — 헤더 id가 `--session-id`와 같다. pi는 `No project session found with id 'probe2abc'; creating a new session with that id.`를 표시했다.
- `@파일` 내용은 첫 사용자 메시지에 `<file name="…">…</file>`로 붙었다. `--append-system-prompt` 파일은 `[Context]`로 로드됐다.
- 기록된 시스템 섹션의 도구 목록에는 `bash`만 남았다(`read`·`edit`·`write` 제외). 이 측정은 `--no-extensions --no-mcp`로 했으므로 확장·MCP 도구까지 막는지는 **[미실측]**이다.
- `--thinking off`를 줬는데 `thinking_level_change`는 `low`였다(모델 한계에 맞춰짐, pi 문서 `cli.md:72`와 같다).
- 같은 폴더에서 같은 `--session-id`로 다시 시작하면 경고 없이 같은 파일에 이어 썼다(7줄 → 8줄). 단 이 측정에서 모델 호출은 사용량 한도(HTTP 429)로 실패했으므로 **정상 모델로의 재개는 [미실측]**이다.

### 7.C 3번 — `--name`이 세션 파일·제목에 반영되는가 [실측]

- `--name`은 세션 파일 2행 `{"type":"session_info",…,"name":"probe 이름 구현자2"}`로 기록되고 pi 푸터에 `<cwd> • <이름>`으로 보인다.
- 앱은 `session_info`를 읽지 않는다(`src/`에서 참조 없음). 앱의 제목은 파일명에서 오는 `sessionNameFromFileName`(`session-file.ts:105`)인데 `--session-id`를 쓰면 파일명이 `<ISO시각>_<id>.jsonl`이라 `null`이다. 그래서 앱 표시는 별칭(`sessionNames`) → 역할 라벨 → 세션 제목 순서(Q-A20)를 따른다. `--name`은 pi 쪽 보조 표시일 뿐이다. 코드 주석 "Pi 는 세션 제목을 JSONL 에 남기지 않는다"는 이 pi 버전에서는 사실과 다르다.

### 7.C 4번 — `orca agent launch --model`·`--effort` [실측]

- `orca agent launch --agent pi --worktree path:<폴더 작업공간> --model opencode-go/deepseek-v4.1-flash --effort low --prompt "…" --json`이 **성공**했다. Orca가 만든 명령은 `pi '--model' '<id>' '--thinking' 'low' '<prompt>'`이다(`--effort`가 `--thinking`으로 전달).
- 그러나 `--exclude-tools`·`--session-id`·`--append-system-prompt`·`--name`은 전달할 수 없고 세션 id는 Orca가 만든 uuid다. 그래서 결정 8을 지키려면 `orca terminal create --command pi …`가 필요하다([[20-decisions/ADR-0012-role-session-launch-via-terminal-create]]).
- `src/main/orca/agents.ts:25-29`의 주석과 2026-11-24 메모의 "launch-time model selection 미지원"은 Orca 1.4.282에서는 사실이 아니다(버전에 따라 다르다).

### 7.C 7번 — Electron에서 `pi --list-models` [실측]

| 방법 | 결과 |
| --- | --- |
| `execFile('pi')`(쉘 없음) | `ENOENT` |
| `execFile('pi.cmd')` | 동기 예외 `spawn EINVAL`(Node의 `.cmd` 차단) |
| `execFile('pi', { shell: true })` | 동작하지만 DEP0190 경고 |
| `execFile(process.execPath, [<npm 전역>/@earendil-works/pi-coding-agent/dist/bundle/cli.js, '--list-models'])` | 동작. 162줄(머리글 1 + 모델 161), 약 6초. 검색어를 주면 줄어든다(`deepseek` → 13줄) |
| `ELECTRON_RUN_AS_NODE=1 electron.exe cli.js --list-models deepseek` | 동작. 첫 실행 약 21초 |

- 저장소 선례: `scripts/scenario-hub.mjs:10-12`가 같은 `cli.js` 경로를 직접 쓴다.
- 설계: `listPiModels`는 `cli.js` 경로를 `GP_PI_BIN`(있으면) 또는 npm 전역 경로로 찾고, `process.execPath`(Electron이면 `ELECTRON_RUN_AS_NODE=1`)로 실행한다. 결과를 캐시하고 실패는 결과 객체로 돌려준다. 첫 호출이 느리므로 설정 대화상자를 열 때 불러오고 로딩 상태를 보인다.

### 추가 실측 — 폴더 작업공간

- `orca worktree show --worktree path:<등록 안 된 폴더>`, `orca terminal create --worktree path:<등록 안 된 폴더> …`, `orca agent launch --worktree path:<등록 안 된 폴더> …` 모두 `selector_not_found`였다. `orca repo add --path <폴더> --kind folder`로 등록하면 폴더가 작업공간(워크트리 id `<repoId>::<경로>`)이 되어 `terminal create`가 동작했다. 따라서 봇 폴더와 허브 폴더는 시작 전에 `registerFolder`가 필요하다.
- 지금 앱이 허브 폴더를 `orca repo add`로 등록하는 코드는 없다(`src/main/orca/projects.ts:36`은 기본 종류의 저장소 등록뿐) [코드]. 이 Orca 버전에서 지금의 허브 시작(`agent launch --worktree path:<데이터 폴더 아래 그룹 폴더>`)이 등록 없이 동작하는지는 **[미실측]**이다(등록 안 된 임의 폴더는 거부됨).
- Orca `repo` 하위 명령: `list`, `add`, `show`, `set`, `hide`, `unhide`, `set-base-ref`, `search-refs`. **`repo rm`은 없다.** 앱이 만든 폴더 작업공간은 삭제 때 `repo hide`로 숨긴다. 사용자 저장소는 숨기지 않는다. `hide` 뒤 폴더가 이미 지워진 경우의 동작은 [미실측].
- 부수효과: 측정용 폴더 `C:\tmp\gpd-bots\probe\botfolder`가 Orca에 한 번 등록된 뒤 숨김 처리됐다(Orca에 `repo rm`이 없다). 측정으로 만든 터미널은 모두 닫았고 남은 pi 프로세스는 없다. 측정 중 pi가 만든 `~/.pi/agent/sessions/--C--tmp-gpd-bots-probe-botfolder--`는 지웠다.

### 구현 단계 실측으로 남기는 것 [미실측]

- 영향 분석 7.C 5번: 허브 세션에 앱의 `pi:send`가 동작하는지.
- 영향 분석 7.C 6번: 허브가 bash로 만든 워크트리가 그룹에 연결되어 보이는지(설계는 `create-session` 실행기가 `linkWorktree`를 호출하므로 앱이 만든 워크트리만 연결한다).
- 확장·MCP 도구를 `--exclude-tools`가 막는지, 정상 모델로 `--session-id` 재개, 병합되지 않은 브랜치 판정 명령, 워크트리 경로 → 저장소 매핑 필드, 하위 폴더가 상위 폴더 작업공간으로 인식되는지, `repo hide` 뒤 폴더 삭제.

## 변경 시 영향 범위

- 계약(`src/shared/contract/`)을 바꾸면 렌더러·메인·하네스 세 곳이 함께 바뀐다.
- `GroupRecord`에 필드를 더하는 것은 `withDefaults`로 흡수하고 `groups.json`은 `version: 1`로 둔다. 기존 e2e가 `groups.json`을 직접 시드하는 곳(`e2e/board-order.spec.ts:42-64` 등)은 필드가 없어도 동작해야 한다.
- 앱과 하네스 CLI의 `GRAPH_PI_DATA_DIR`이 다르면 조용히 다른 폴더를 쓴다(2026-11-24 실패 기록). 지시문에 적는 CLI 호출은 앱이 같은 환경을 넘겨 주는 방식을 유지한다.
- `ViewId`·`VIEWS`에 `bots`를 더하면 화면 전환 단위 테스트·e2e의 탭 개수·순서 가정이 바뀐다.

## 관련 문서

- [[30-specs/SPEC-bots]]
- [[30-specs/SPEC-hub-orchestration]]
- [[30-specs/SPEC-graph-pi-ade]]
- [[30-specs/SPEC-mvp-acceptance]]
- [[20-decisions/ADR-0009-hub-command-channel]]
- [[20-decisions/ADR-0011-project-and-bot-coordinator]]
- [[20-decisions/ADR-0012-role-session-launch-via-terminal-create]]
- [[20-decisions/ADR-0013-project-scope-harness-channel]]
- [[10-architecture/mvp-app-and-harness]]
- [[40-guides/hub-scenario-check]]
- [[40-guides/build-and-verify]]
- [[orca-cli-and-pi-sessions]]
