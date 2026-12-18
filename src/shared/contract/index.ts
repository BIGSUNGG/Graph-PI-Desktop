/**
 * 계약 배럴 + IPC 채널 정의. main·preload·renderer 가 모두 이 파일을 통해 타입을 공유한다.
 * 규칙: 렌더러는 이 디렉터리만 import 한다.
 */
import type { AppStatus, BannerKind, CloseAction, Settings, PresetKind } from './app.ts';
import type { PiMessage, PiSession, PiWarning } from './pi.ts';
import type { HarnessSnapshot } from './harness.ts';
import type { RefCandidate, RefKind, RefToken, RefValidation } from './refs.ts';
import type { WorktreeSnapshot } from './worktrees.ts';
import type { DockLayout } from './terminal-layout.ts';
import type {
  AuthCancelRequest,
  AuthCancelResult,
  AuthEventPayload,
  AuthLoginApiKeyRequest,
  AuthLoginOAuthRequest,
  AuthLoginResult,
  AuthLogoutRequest,
  AuthPromptReplyRequest,
  AuthPromptReplyResult,
  AuthProvidersResult,
  AuthSearchProvidersRequest,
} from './auth.ts';
import type {
  BotsRoomRequest,
  BotsRoomResult,
  BotsSendRequest,
  GroupUpdateRequest,
  PiModelsResult,
  ProjectCreateRequest,
  ProjectCreateResult,
  ProjectDeletePreviewRequest,
  ProjectDeletePreviewResult,
  ProjectDeleteRequest,
  ProjectDeleteResult,
  ProjectCheckRepoDestRequest,
  ProjectCheckRepoRequest,
  ProjectCheckRepoResult,
  ProjectCancelRequest,
  ProjectCheckFolderRequest,
  ProjectCheckFolderResult,
  ProjectDefaultFolderRequest,
  ProjectDefaultFolderResult,
  ProjectProgress,
  PickFolderRequest,
  PickFolderResult,
  ProjectRepoUsageRequest,
  ProjectRepoUsageResult,
  ProjectRestartBotRequest,
  ProjectUpdateRequest,
} from './bots.ts';

export const CONTRACT_VERSION = 1;

/* ── 요청/응답 타입 ─────────────────────────────────────────────── */

export type MutationResult = { ok: boolean; error: string | null };

/** 자동 이어하기 카드 한 줄의 진행 상태(결정 100). */
export type ResumeState = 'running' | 'done' | 'failed';

export type ResumeItem = {
  sessionId: string;
  title: string;
  role: string;
  state: ResumeState;
  reason: string | null;
};

export type ResumeReport = { items: ResumeItem[] };

/** 창 닫기 대화상자에서 고른 동작. remember 가 참이면 설정에 저장한다. */
export type CloseChoiceRequest = { action: CloseAction; remember: boolean };

/**
 * 대화 화면이 보내는 방식(SPEC-ade §3 채팅 5항). 없으면 `send` 다.
 * - `send`: 세션이 실행 중이면 지금처럼 보내고, 아니면 화면을 읽어 pi 입력창인지 본다.
 * - `deliver`: 사용자가 `터미널에 그대로 보내기` 를 골랐다 — 상태와 상관없이 기록된 터미널로 보낸다.
 * - `resume`: 사용자가 `재개하고 보내기` 를 골랐다 — 기록된 터미널이 pi 입력창이면 거기로, 아니면 새로 띄워 재개한 뒤 보낸다.
 */
export type SendMode = 'send' | 'deliver' | 'resume';

/** 세션이 실행 중이 아닐 때 사용자가 고를 선택지. `canDeliver` 는 기록된 터미널이 있는지다. */
export type SendNeedsResume = { canDeliver: boolean; canResume: boolean };

/**
 * `pi:send` 의 결과. `needsResume` 가 있으면 아무것도 보내지 않았고 사용자가 방식을 골라야 한다.
 * `resumed` 는 새 터미널로 재개했는지다(성공한 `resume` 에서만 의미가 있다).
 */
export type SendResult = { ok: boolean; error: string | null; resumed?: boolean; needsResume?: SendNeedsResume };

export type StartSessionRequest = {
  groupId: string;
  worktreeId: string | null;
  title: string;
  model: string | null;
  /** 첫 프롬프트. null 이면 프롬프트 없이 연다. */
  prompt: string | null;
};

export type StartSessionResult = { ok: boolean; sessionId: string | null; error: string | null };

export type AnswerQuestionRequest = {
  questionId: string;
  answer: Record<string, string[]>;
  /** 프로젝트 범위 질문(봇의 `ask`)이면 프로젝트 id. 없으면 모든 그룹에서 질문을 찾는다(기존 동작). */
  projectId?: string;
};

/** 선택 목록 한 줄. `value` 는 IPC 로 넘길 값, `label` 은 화면에 보이는 이름이다. */
export type SelectOption = { value: string; label: string };

export type CreateWorktreeRequest = {
  groupId: string;
  repo: string;
  name: string;
  branch: string;
  base: string;
  model: string | null;
  /** 첫 프롬프트. 값이 있으면 워크트리를 만든 뒤 그 워크트리에서 pi 를 시작한다. null 이면 만들기만 한다. */
  prompt: string | null;
};

/**
 * 워크트리 만들기 결과. 생성 실패는 `ok: false`+`error`, 생성은 됐는데 첫 프롬프트로 pi 를 시작하지 못하면
 * `ok: true`+`piError` 다(워크트리는 만들어졌으므로 실패로 묶지 않는다).
 */
export type CreateWorktreeResult = {
  ok: boolean;
  error: string | null;
  worktreeId: string | null;
  piError: string | null;
};

export type RemoveWorktreeRequest = {
  groupId: string;
  worktreeId: string;
  deleteRunningSessions: boolean;
};

/**
 * 워크트리 폴더의 미커밋 변경 조회 결과(UX-12). `absent` 는 폴더가 이미 없다는 뜻이라 변경도 없다.
 * `unchecked` 는 폴더나 git 을 읽지 못해 알 수 없다는 뜻이다(깨끗하다로 읽지 않는다).
 */
export type WorktreeChanges =
  | { kind: 'clean' }
  | { kind: 'dirty' }
  | { kind: 'absent' }
  | { kind: 'unchecked'; reason: string };

/** 삭제 확인 대화상자가 열릴 때 보낸다. 경로는 받지 않고 main 이 워크트리 스냅샷의 행에서 찾는다. */
export type WorktreeChangesRequest = {
  groupId: string;
  worktreeId: string;
};

/** 소속 확인(`worktree:remove` 와 같은 규칙)에서 거부되면 `ok: false` 와 사유. */
export type WorktreeChangesResult = { ok: true; changes: WorktreeChanges } | { ok: false; error: string };

/**
 * 워크트리 미커밋 표시(후속-미커밋표시). `clean` 만 표시를 지운다 — `unchecked`(읽지 못함)·`absent`(폴더 없음)는
 * 표시하지 않는다(깨끗하다고 단정하지 않는다).
 */
export type WorktreeDirtyState = 'dirty' | 'clean' | 'unchecked' | 'absent';

/** 워크트리 id → 표시 상태. 그룹 단위 전체 맵이며 빠진 워크트리는 표시가 없다. */
export type WorktreeChangesMap = Record<string, WorktreeDirtyState>;

/** 앱을 다시 켠 렌더러가 첫 화면을 그릴 때 main 이 들고 있는 마지막 맵을 읽는다(결정 D5). */
export type WorktreeChangesStateResult = { groupId: string | null; changes: WorktreeChangesMap };

export type DeleteGroupRequest = { groupId: string };

/**
 * 그룹 삭제 확인을 열 때 그룹의 세션 수를 읽는다(UX-10). 사용자 상태는 바꾸지 않는다: 세션 맵에 쓰지 않고, 세션 목록을 렌더러에 밀지 않고, 허브를 되살리지 않는다.
 * 세션 폴더 스캔의 캐시(스캔 결과·인덱스·통계 캐시)는 갱신될 수 있다.
 * `runningSessions` 는 `state === 'running'` 인 세션(허브 포함), `totalSessions` 는 그룹의 모든 세션이다.
 */
export type GroupDeletePreviewRequest = { groupId: string };
export type GroupDeletePreviewResult =
  | { ok: true; runningSessions: number; totalSessions: number; unreflectedWiki: boolean }
  | { ok: false; error: string };

/* ── IPC 채널 맵 ───────────────────────────────────────────────── */

export type IpcRequests = {
  'app:status': { req: void; res: AppStatus };
  'app:settings:get': { req: void; res: Settings };
  'app:settings:set': { req: Partial<Settings>; res: Settings };
  'app:banner:dismiss': { req: { kind: BannerKind }; res: AppStatus };

  'auth:providers': { req: void; res: AuthProvidersResult };
  'auth:search-providers': { req: AuthSearchProvidersRequest; res: AuthProvidersResult };
  'auth:login-api-key': { req: AuthLoginApiKeyRequest; res: AuthLoginResult };
  'auth:login-oauth': { req: AuthLoginOAuthRequest; res: AuthLoginResult };
  'auth:prompt-reply': { req: AuthPromptReplyRequest; res: AuthPromptReplyResult };
  'auth:cancel': { req: AuthCancelRequest; res: AuthCancelResult };
  'auth:logout': { req: AuthLogoutRequest; res: AuthLoginResult };

  /** 자동 이어하기 진행 상태(현재 실행분). */
  'resume:state': { req: void; res: ResumeReport };
  /** 실패한 자동 이어하기를 다시 시도한다. */
  'resume:retry': { req: { sessionId: string }; res: MutationResult };
  /** 창 닫기 대화상자에서 고른 동작(트레이로 숨기기·종료). */
  'app:close-choice': { req: CloseChoiceRequest; res: MutationResult };

  'worktrees:snapshot': { req: void; res: WorktreeSnapshot };
  'worktrees:refresh': { req: void; res: WorktreeSnapshot };

  'terminal:attach': {
    req: { sessionId: string; cols: number; rows: number };
    res:
      | { ok: true; terminalId: string; state: 'running' | 'exited' | 'error'; snapshot: string; seq: number; error?: string }
      | { ok: false; reason: 'no-terminal' | 'unknown-session'; error: string };
  };
  'terminal:input': { req: { terminalId: string; data: string }; res: { ok: boolean; error?: string } };
  'terminal:resize': { req: { terminalId: string; cols: number; rows: number }; res: { ok: boolean } };
  'layout:get': { req: void; res: DockLayout };
  'layout:set': { req: DockLayout; res: void };

  'pi:sessions': { req: { groupId: string }; res: { sessions: PiSession[]; warnings: PiWarning[] } };
  /** 프로젝트 폴더에서 도는 프로젝트 봇의 질의자(그룹 없음). */
  'pi:project-sessions': { req: { projectId: string }; res: PiSession[] };
  'pi:messages': { req: { sessionId: string; limit: number }; res: { messages: PiMessage[]; warnings: PiWarning[] } };
  'pi:send': { req: { sessionId: string; text: string; mode?: SendMode }; res: SendResult };
  'pi:start': { req: StartSessionRequest; res: StartSessionResult };

  'harness:snapshot': { req: { groupId: string }; res: HarnessSnapshot };
  'harness:answer': { req: AnswerQuestionRequest; res: MutationResult };

  'refs:candidates': { req: { groupId: string; head: string }; res: RefCandidate[] };
  'refs:resolve': { req: { groupId: string; tokens: RefToken[] }; res: RefValidation };
  'refs:create': { req: { groupId: string; kind: RefKind; handle: string }; res: { candidate: RefCandidate | null; error: string | null } };

  'group:delete': { req: DeleteGroupRequest; res: MutationResult };
  'group:delete-preview': { req: GroupDeletePreviewRequest; res: GroupDeletePreviewResult };

  /** `pi --list-models` 로 읽은 모델 후보(앱 설정·새 세션·워크트리 추가 대화상자 공통). 첫 성공 결과는 캐시된다. 실패는 결과 객체. */
  'models:pi': { req: void; res: PiModelsResult };

  /** 프로젝트 만들기·편집·봇 다시 시작(결정 9·10·11). 실패는 결과 객체. */
  'project:create': { req: ProjectCreateRequest; res: ProjectCreateResult };
  'project:update': { req: ProjectUpdateRequest; res: MutationResult };
  'project:cancel': { req: ProjectCancelRequest; res: MutationResult };
  'project:default-folder': { req: ProjectDefaultFolderRequest; res: ProjectDefaultFolderResult };
  'project:check-folder': { req: ProjectCheckFolderRequest; res: ProjectCheckFolderResult };
  /** OS 폴더 선택 창. 프로젝트 경로·상위 폴더 고르기에 쓴다. */
  'dialog:pick-folder': { req: PickFolderRequest; res: PickFolderResult };
  'project:restart-bot': { req: ProjectRestartBotRequest; res: MutationResult };
  'project:check-repo': { req: ProjectCheckRepoRequest; res: ProjectCheckRepoResult };
  'project:check-repo-dest': { req: ProjectCheckRepoDestRequest; res: ProjectCheckRepoResult };
  'project:repo-usage': { req: ProjectRepoUsageRequest; res: ProjectRepoUsageResult };
  'project:delete-preview': { req: ProjectDeletePreviewRequest; res: ProjectDeletePreviewResult };
  'project:delete': { req: ProjectDeleteRequest; res: ProjectDeleteResult };
  'group:update': { req: GroupUpdateRequest; res: MutationResult };
  'bots:room': { req: BotsRoomRequest; res: BotsRoomResult };
  'bots:send': { req: BotsSendRequest; res: MutationResult };

  'worktree:create': { req: CreateWorktreeRequest; res: CreateWorktreeResult };
  'worktree:remove': { req: RemoveWorktreeRequest; res: MutationResult };
  /** 삭제 확인을 열 때 그 워크트리의 미커밋 변경을 git 으로 조회한다. */
  'worktree:changes': { req: WorktreeChangesRequest; res: WorktreeChangesResult };
  /** 렌더러가 처음 열릴 때 main 이 들고 있는 미커밋 표시 맵(선택된 그룹)을 읽는다. */
  'worktree:changes-state': { req: void; res: WorktreeChangesStateResult };
};

export type IpcChannel = keyof IpcRequests;
export type IpcRequest<K extends IpcChannel> = IpcRequests[K]['req'];
export type IpcResult<K extends IpcChannel> = IpcRequests[K]['res'];

/** preload 가 노출하는 invoke 표면. 채널 이름은 여기서만 문자열로 등장한다. */
export type GraphPiApi = {
  invoke<K extends IpcChannel>(channel: K, request: IpcRequest<K>): Promise<IpcResult<K>>;
  subscribe(listener: (event: PushEvent) => void): () => void;
};

/* ── main → renderer 푸시 이벤트 ───────────────────────────────── */

export const EVT_CHANNEL = 'evt:push';

export type PushEvent =
  | { type: 'status'; status: AppStatus }
  /** OAuth 로그인 진행 중 질문·안내. 로그인 결과는 `auth:login-oauth` 응답으로 온다. */
  | { type: 'auth-event'; providerId: string; event: AuthEventPayload }
  | { type: 'worktrees'; snapshot: WorktreeSnapshot }
  | { type: 'terminal-data'; terminalId: string; data: string; seq: number }
  | { type: 'terminal-exit'; terminalId: string; exitCode: number }
  | { type: 'sessions'; groupId: string; sessions: PiSession[]; warnings: PiWarning[] }
  /**
   * 프로젝트 봇이 만든 질의자 목록. 그룹 `sessions` 와 달리 프로젝트 하나만 담는다 — 3초 동기화가 프로젝트마다 한 번씩만 돈다.
   * 렌더러는 `projectId` 로 저장하고, 프로젝트를 고를 때 `pi:project-sessions` 로 직접 읽는다.
   */
  | { type: 'project-sessions'; projectId: string; sessions: PiSession[] }
  /** `groupId` 는 스냅샷의 그룹이다. 렌더러는 선택된 그룹의 푸시만 적용한다(검토 H4). */
  | { type: 'harness'; groupId: string; snapshot: HarnessSnapshot }
  /** 프로젝트 방(상태·그룹 상태·세션)이 바뀌었다. 렌더러는 `bots:room` 을 다시 읽는다. */
  | { type: 'bots'; projectId: string }
  /** 고른 그룹 워크트리의 미커밋 표시. 값이 바뀔 때만 그룹의 전체 맵을 보낸다(결정 D5). */
  | { type: 'worktree-changes'; groupId: string; changes: WorktreeChangesMap }
  /** 프로젝트 만들기·저장 중 저장소 복제/생성 진행 상황. */
  | { type: 'project-progress'; progress: ProjectProgress }
  /** 자동 이어하기 진행 상태가 바뀌었다. */
  | { type: 'resume-progress'; report: ResumeReport }
  /** 창 닫기 동작이 `ask` 일 때 대화상자를 열라고 알린다. */
  | { type: 'app-close-ask' };

/* ── 프리셋·모델 정적 목록(목업과 동일) ────────────────────────── */

export type PresetMeta = {
  id: PresetKind;
  name: string;
  desc: string;
  required: boolean;
  placeholder: string;
  flow: string[];
};

export const PRESETS: readonly PresetMeta[] = [
  {
    id: 'feature',
    name: 'Feature',
    desc: '기획자가 명세를, 설계자가 설계를 정리한 뒤 저장소별 구현 세션을 만들어 목업 선택과 API 중계까지 진행합니다.',
    required: true,
    placeholder: '예: 로그인·회원가입과 채팅 로직을 백엔드에 구현하고, 프론트는 목업 시안을 만든 뒤 선택한 안을 적용해.',
    flow: ['기획', '설계', '구현 세션', '목업 선택', 'API 중계'],
  },
  {
    id: 'loop',
    name: 'Loop',
    desc: '검토 축을 레포별 Loop로 나누고, 각 Loop가 끝날 때 허브가 통합해 다음 주기를 시작합니다.',
    required: true,
    placeholder: '예: 이 쇼핑 서비스의 보안·속도·확장성·유지보수성을 검토해.',
    flow: ['검토 축 분해', 'Loop 6개', '종료 시 통합', '다음 주기'],
  },
  {
    id: 'manual',
    name: 'Manual',
    desc: '허브가 Feature/Loop 구조를 참고해 요청에 맞는 워크트리·세션·Loop 구조를 스스로 정합니다.',
    required: false,
    placeholder: '예: 이 그룹에서 진행할 작업을 설명해. (선택)',
    flow: ['허브가 구조 결정', '필요한 질문', '자율 관리'],
  },
  {
    id: 'merge',
    name: 'Merge',
    desc: '대상 그룹의 워크트리 브랜치를 병합 전용 워크트리에서 병합·검증한 뒤 메인 브랜치에 반영합니다.',
    required: false,
    placeholder: '예: 대상 그룹의 변경을 검증하고 메인에 반영해. (선택)',
    flow: ['대상 확인', '병합·충돌 해결', '검증·메인 반영', 'Root 위키 반영', '정리 질문'],
  },
];

// 값까지 함께 내보낸다: PRESETS·PRESET_KINDS·DEFAULT_SETTINGS·EMPTY_* 는 런타임 값이다.
export * from './app.ts';
export * from './pi.ts';
export * from './harness.ts';
export * from './refs.ts';
export * from './bots.ts';
export * from './worktrees.ts';
export * from './terminal-layout.ts';
export * from './auth.ts';
