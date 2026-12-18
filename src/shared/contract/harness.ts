/**
 * 하네스(그룹 단위 상태 저장소) 계약. `packages/harness` 가 쓰고 앱이 읽는다.
 * 저장 형식: append-only JSONL, 그룹 스코프(`<dataDir>/groups/<groupId>/state.jsonl`) + 세션 스코프 파일.
 * 모든 레코드는 공통 봉투(type·id·groupId·seq·at·schemaVersion·writer)를 갖는다.
 */

import type { PresetKind } from './app.ts';
import type { RoleSlot, SessionRole } from './bots.ts';

export const HARNESS_SCHEMA_VERSION = 1;

export type HarnessRecordType =
  | 'goal'
  | 'list_item'
  | 'route'
  | 'loop'
  | 'audit'
  | 'todo'
  | 'question'
  | 'message'
  | 'command';

/**
 * 봉투는 `groupId`(그룹 범위 기록) 또는 `projectId`(프로젝트 범위 기록) 중 정확히 하나만 가진다(ADR-0013).
 * 프로젝트 범위 기록에 빈 문자열 `groupId` 를 쓰지 않는다 — 그룹 id 를 키로 쓰는 소비자가 빈 값을 그룹으로 오해하지 않게 한다.
 * 타입은 두 필드를 모두 선택으로 두어 기존 스프레드 코드(`{ ...record, status }`)가 그대로 컴파일되게 하고, 정확히 하나라는 규칙은
 * `makeEnvelope`(쓰기)와 저장소 `isRecord`(읽기)가 런타임에 지킨다.
 */
export type HarnessEnvelope = {
  type: HarnessRecordType;
  id: string;
  /** 그룹 범위 기록의 그룹 id. `projectId` 와 정확히 하나만 있다(만드는 쪽 `makeEnvelope`·읽는 쪽 저장소가 검사한다). */
  groupId?: string;
  /** 프로젝트 범위 기록의 프로젝트 id. `groupId` 와 정확히 하나만 있다. */
  projectId?: string;
  /** 파일 내 단조 증가 순서. 재생 시 중복 배제 키. */
  seq: number;
  /** 봉투 기록 시각(ISO). */
  at: string;
  schemaVersion: number;
  /** 기록 주체: 세션 ID 또는 `audit-agent`. */
  writer: string;
};

export type GoalStatus = 'active' | 'auditing' | 'complete' | 'paused' | 'aborted';

/**
 * 일시정지 사유. 스펙 데이터 표의 7종에 상태표가 쓰는 `blocked` 를 더한다(A6 해소).
 * `agent` 는 화면에 그대로 표시한다.
 */
export type PauseReason =
  | 'user'
  | 'agent'
  | 'audit_error'
  | 'question'
  | 'loop_bounds'
  | 'dependency'
  | 'standby'
  | 'blocked';

export type AuditVerdict = 'approved' | 'rejected' | 'impossible' | 'error';

/** 경로 3종(ADR-0017 D3). 허브는 List 항목마다 하나를 고른다. */
export type RoutePath = 'simple' | 'normal' | 'complex';

/** 경로를 정할 때 확인한 위험. 하나라도 있으면 `complex` 여야 한다(D1). */
export type RouteRisk =
  | 'auth'
  | 'payment'
  | 'concurrency'
  | 'db-migration'
  | 'architecture'
  | 'core-feature';

/** `route` 를 왜 만들었는지. `route` 명령은 `initial`, 감사 정산은 나머지 넷을 쓴다(D7). */
export type RouteTrigger = 'initial' | 'retry' | 'promote' | 'knowledge' | 'blocked';

/** 감사 거부 원인(D7). 원인마다 다음 경로가 다르다. */
export type FailureCause = 'impl' | 'design' | 'requirement' | 'wiki' | 'env';

export const ROUTE_PATHS: readonly RoutePath[] = ['simple', 'normal', 'complex'];

export const ROUTE_RISKS: readonly RouteRisk[] = [
  'auth',
  'payment',
  'concurrency',
  'db-migration',
  'architecture',
  'core-feature',
];

export const ROUTE_TRIGGERS: readonly RouteTrigger[] = [
  'initial',
  'retry',
  'promote',
  'knowledge',
  'blocked',
];

/** 화면·CLI 공용 경로 라벨. */
export const ROUTE_PATH_LABELS: Record<RoutePath, string> = {
  simple: '단순',
  normal: '일반',
  complex: '복잡',
};

/** 화면 공용 재라우팅 사유 라벨. */
export const ROUTE_TRIGGER_LABELS: Record<RouteTrigger, string> = {
  initial: '최초',
  retry: '재시도',
  promote: '경로 승격',
  knowledge: '지식 요청',
  blocked: '차단',
};

export const FAILURE_CAUSES: readonly FailureCause[] = [
  'impl',
  'design',
  'requirement',
  'wiki',
  'env',
];

export type AcceptanceCriterion = {
  id: string;
  desc: string;
  passed: boolean;
  evidence: string | null;
};

export type GoalRecord = GroupEnvelope & {
  type: 'goal';
  sessionId: string;
  parentListItemId: string | null;
  parentGoalId: string | null;
  supersededByGoalId: string | null;
  objective: string;
  acceptanceCriteria: AcceptanceCriterion[];
  status: GoalStatus;
  pauseReason: PauseReason | null;
  auditAttemptCount: number;
  revision: number;
  loopId: string | null;
  /** 자동 검증 명령(SPEC §10.1). 감사 전에 앱이 대상 워크트리에서 실행한다. 없으면 `null`. */
  verifyCmd: string | null;
  latestAuditId: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  completedRevision: number | null;
  /** 아카이브로 이동한 시각(§54). */
  archivedAt: string | null;
};

/** 저장되는 상태는 `queued`·`active` 뿐이다. 대기·진행·차단·완료 표시는 파생값이다. */
export type ListItemState = 'queued' | 'active';

export type ListItemRecord = GroupEnvelope & {
  type: 'list_item';
  sessionId: string;
  /** 허브가 만든 항목이면 goalId 가 있고, 세션 큐 항목이면 sessionId 가 있다. */
  goalId: string | null;
  parentGoalId: string | null;
  title: string;
  state: ListItemState;
  queueOrder: number;
  childGoalIds: string[];
  supersededGoalIds: string[];
  /** 하위 Goal 배정이 끝나 목록이 고정됐는지(A5 해소). 고정 후 null 배정만 남으면 차단이다. */
  childGoalsFrozen: boolean;
  childGoalsFrozenAt: string | null;
  integrationNote: string | null;
  createdAt: string;
  activatedAt: string | null;
  completedAt: string | null;
  completedRevision: number | null;
};

export type LoopDirection = 'min' | 'max';

export type LoopStatus = 'idle' | 'running' | 'waiting' | 'paused' | 'done' | 'stopped';

export type LoopStopReason =
  | 'metric_target'
  | 'max_iterations'
  | 'time_limit'
  | 'token_limit'
  | 'plateau'
  | 'user'
  | 'audit_approved';

export type LoopHistoryEntry = {
  iteration: number;
  value: number | null;
  at: string;
  improved: boolean;
};

/**
 * 항목 경로 판정 기록(ADR-0017 D3). 같은 항목의 레코드 중 `seq` 가 가장 큰 것이 현재 경로다.
 * `roles` 는 이 경로에서 허브가 만들 수 있는 세션 역할이다(지식 관리자는 모두에게 더한다).
 */
export type RouteRecord = GroupEnvelope & {
  type: 'route';
  listItemId: string;
  path: RoutePath;
  risks: RouteRisk[];
  roles: SessionRole[];
  /** 그룹 안에서 이 항목에 남긴 경로 판정 횟수(1부터). 감사 정산의 재시도 상한 계산에 쓴다. */
  attempt: number;
  /** 같은 경로 안에서 몇 번째 시도인지(1부터). 4번째 구현 시도는 시니어 구현자다(D5). */
  pathAttempt: number;
  trigger: RouteTrigger;
  cause: FailureCause | null;
  previousRouteId: string | null;
  failedAuditId: string | null;
  /** `cause: 'wiki'` 재라우팅에서 만든 KR id(원 설계 D10). 위키 원인이 아니면 null. `route --kr` 로 붙인 값도 여기 들어간다. */
  krId: string | null;
  reason: string;
};

export type LoopRecord = GroupEnvelope & {
  type: 'loop';
  goalId: string;
  sessionId: string;
  target: string;
  measureCmd: string;
  direction: LoopDirection;
  currentValue: number | null;
  bestValue: number | null;
  iteration: number;
  maxIterations: number;
  timeLimitSeconds: number | null;
  tokenLimit: number | null;
  tokensUsed: number;
  status: LoopStatus;
  pauseKind: 'audit' | 'error' | 'bounds' | null;
  stopReason: LoopStopReason | null;
  /** 측정 실행 실패와 측정값 0 을 구분한다. */
  measureExitCode: number | null;
  measureStderr: string | null;
  measuredAt: string | null;
  history: LoopHistoryEntry[];
  startedAt: string;
  updatedAt: string;
};

export type AuditScope = 'session' | 'parent' | 'group';

export type CriterionResult = {
  criterion: string;
  result: 'pass' | 'fail' | 'unknown';
  evidence: string;
};

export type AuditRecord = GroupEnvelope & {
  type: 'audit';
  goalId: string;
  scope: AuditScope;
  /** 감사 세션 ID. 계보 자식 노드로 그린다(A8 해소). */
  auditSessionId: string | null;
  state: 'skipped' | 'finished' | 'running';
  skipReason: string | null;
  skippedBy: string | null;
  skippedAt: string | null;
  verdict: AuditVerdict | null;
  /** 거부 원인(D7). `rejected` 일 때만 채워진다. */
  cause: FailureCause | null;
  commitHash: string | null;
  worktreeState: string | null;
  criteriaResults: CriterionResult[];
  evidenceSummary: string | null;
  report: string | null;
  model: string | null;
  revision: number;
  createdAt: string;
  finishedAt: string | null;
  durationMs: number | null;
};

export type TodoScope = 'session' | 'group';
export type TodoStatus = 'todo' | 'doing' | 'done';

export type TodoRecord = GroupEnvelope & {
  type: 'todo';
  scope: TodoScope;
  sessionId: string | null;
  title: string;
  status: TodoStatus;
  createdBySessionId: string;
  createdAt: string;
  updatedAt: string;
};

export type QuestionStatus = 'pending' | 'answered' | 'canceled';

export type QuestionOption = {
  label: string;
  description: string;
};

export type QuestionItem = {
  header: string;
  question: string;
  multiSelect: boolean;
  options: QuestionOption[];
};

export type QuestionRecord = HarnessEnvelope & {
  type: 'question';
  sessionId: string;
  /** 대기열 순서. 먼저 온 묶음부터 처리한다. */
  sequence: number;
  questions: QuestionItem[];
  status: QuestionStatus;
  answer: Record<string, string[]> | null;
  createdAt: string;
  deliveredAt: string | null;
  answeredAt: string | null;
  answerAppliedAt: string | null;
};

export type AgentMessageStatus = 'pending' | 'delivered' | 'failed';

export type AgentMessageRecord = HarnessEnvelope & {
  type: 'message';
  fromSessionId: string;
  toSessionId: string;
  /**
   * 받는 쪽을 세션 id 로 저장할 때 같이 남기는 그때의 표시 이름(결정 48, 프로젝트 범위). 그룹이 지워지거나 옮겨져 id 를 더 못 풀 때 방이 이 이름을 보인다.
   * 이름(`--to "<이름>"`)으로 저장된 기록에는 없다.
   */
  toName?: string;
  body: string;
  status: AgentMessageStatus;
  createdAt: string;
  deliveredAt: string | null;
  failureReason: string | null;
  resumeAttempted: boolean;
};

/** 허브 세션이 요청한 보드 조작(수용기준 18). 사용자 확인 없이 실행된다. */
/** 그룹 범위에서만 쓰는 기록(Goal·List·Loop·Audit·Todo)의 봉투. `groupId` 가 항상 있다. */
export type GroupEnvelope = HarnessEnvelope & { groupId: string };

/** 프로젝트 범위 기록의 봉투. `projectId` 가 항상 있다. */
export type ProjectEnvelope = HarnessEnvelope & { projectId: string };

export type AgentCommandAction =
  | 'remove-worktree'
  | 'rename-worktree'
  | 'remove-session'
  | 'rename-session'
  /** 봇이 프로젝트 범위에서 요청한다(ADR-0013). */
  | 'create-group'
  /** 허브가 그룹 범위에서 요청한다(ADR-0013). */
  | 'create-session'
  /** 허브가 그룹 범위에서 요청한다. 워크트리 없는 읽기 전용 질의자 세션을 만든다. */
  | 'create-query'
  /** 허브가 그룹 범위에서 요청한다. 그 그룹의 질의자 세션 터미널을 닫는다. */
  | 'remove-query'
  /** Merge 허브가 그룹 범위에서 요청한다. 병합한 그룹을 Root 위키로 반영한다. */
  | 'reflect'
  /** 프로젝트 봇이 프로젝트 범위에서 요청한다. 그룹과 워크트리·세션을 정리한다. */
  | 'remove-group';

/** `create-group`·`create-session`·`create-query` 가 싣는 인자. `--value`·`--target` 은 기존 `value`·`target` 필드를 쓴다. */
export type AgentCommandArgs = {
  /** create-group: 그룹 폴더 이름(`group_<folder>`). */
  folder?: string;
  /** create-group: 프리셋. */
  preset?: PresetKind;
  /** create-group: 첫 프롬프트, create-session: 세션에 줄 지시. */
  prompt?: string;
  /** create-session: 세션 역할. */
  role?: SessionRole;
  /** create-session: 프로젝트 저장소(경로). */
  repo?: string;
  /** create-session: 과업 List 항목 id. 있으면 그 항목의 경로 역할만 허용한다. */
  item?: string;
};

export type AgentCommandStatus = 'pending' | 'done' | 'failed';

export type AgentCommandRecord = HarnessEnvelope & {
  type: 'command';
  fromSessionId: string;
  action: AgentCommandAction;
  /** create-group 은 빈 문자열 또는 Merge 대상 그룹 이름, create-session 은 선택(`--target`), remove-query 는 질의자 세션 id 또는 `<그룹>/<이름>`, remove-group 은 지울 그룹 이름이다. */
  target: string;
  /** 이름 변경일 때 새 이름, create-group 은 그룹 이름, create-session·create-query 는 표시 이름. */
  value: string | null;
  /** create-group·create-session·create-query 의 추가 인자. 기존 액션에는 없다. */
  args?: AgentCommandArgs;
  status: AgentCommandStatus;
  result: string | null;
  createdAt: string;
  executedAt: string | null;
};

export type HarnessRecord =
  | GoalRecord
  | ListItemRecord
  | RouteRecord
  | LoopRecord
  | AuditRecord
  | TodoRecord
  | QuestionRecord
  | AgentMessageRecord
  | AgentCommandRecord;

/** 앱이 렌더링에 쓰는 그룹 스냅샷. 저장 순서(seq)대로 재생한 결과. */
export type HarnessSnapshot = {
  availability: 'ok' | 'missing' | 'version-mismatch';
  /** 그룹 범위 상태의 그룹 id. 프로젝트 범위 상태에서는 빈 문자열이고 `projectId` 를 쓴다. */
  groupId: string;
  /** 프로젝트 범위 상태의 프로젝트 id. 그룹 범위 상태에는 없다. */
  projectId?: string;
  schemaVersion: number;
  goals: GoalRecord[];
  listItems: ListItemRecord[];
  routes: RouteRecord[];
  loops: LoopRecord[];
  audits: AuditRecord[];
  todos: TodoRecord[];
  questions: QuestionRecord[];
  messages: AgentMessageRecord[];
  commands: AgentCommandRecord[];
  warnings: string[];
};

export const EMPTY_HARNESS_SNAPSHOT: HarnessSnapshot = {
  availability: 'missing',
  groupId: '',
  schemaVersion: 0,
  goals: [],
  listItems: [],
  routes: [],
  loops: [],
  audits: [],
  todos: [],
  questions: [],
  messages: [],
  commands: [],
  warnings: [],
};

/** 허브 List 항목의 표시 상태(파생, 저장하지 않음) — §10.2. */
export type ListDisplayState = 'queued' | 'active' | 'blocked' | 'complete';

/** 감사 gate 계산 결과(파생, 저장하지 않음) — §10.4. */
export type AuditGate = 'passed' | 'pending' | 'none';

/* ── 역할별 리소스 허용 목록(W-S3c) ─────────────────────────────── */

/** 역할별 스킬·확장·MCP 허용 목록 UI 와 main 이 주고받는 형식(설계 W-S3c). */
export const ROLE_RESOURCE_CATEGORIES = ['skills', 'extensions', 'mcp'] as const;
export type RoleResourceCategory = (typeof ROLE_RESOURCE_CATEGORIES)[number];

export type RoleResourceList = { skills: string[]; extensions: string[]; mcp: string[] };
export type RoleResources = Record<RoleSlot, RoleResourceList>;
export type InstalledResourceNames = { skills: string[]; extensions: string[]; mcp: string[] };

export type RoleResourcesSnapshot = {
  /** 사용자가 켠 허용 목록(`role-resources.json`). */
  roles: RoleResources;
  /** 이 컴퓨터의 에이전트 폴더에 설치된 이름. */
  installed: InstalledResourceNames;
  /** 역할 정의의 고정 목록. UI 는 체크된 채 끌 수 없게 보여 준다. */
  fixed: RoleResources;
  warnings: string[];
};

export type RoleResourcesSaveRequest = { roles: RoleResources };
export type RoleResourcesSaveResult =
  | { ok: true; roles: RoleResources }
  | { ok: false; error: string };

export const ROLE_RESOURCES_CHANNELS = {
  get: 'role-resources:get',
  set: 'role-resources:set',
} as const;

/* ── 프로젝트별 검증 명령 허용 목록(W-S3d) ─────────────────────── */

export type VerifyKind = 'exact' | 'prefix';
export type VerifyEntry = {
  command: string;
  kind: VerifyKind;
  addedAt: string;
  addedBy: 'bot' | 'user';
  reason: string;
};

export type VerifyListRequest = { projectId: string };
export type VerifyListResult =
  | { ok: true; entries: VerifyEntry[] }
  | { ok: false; error: string };

export type VerifyAddRequest = { projectId: string; command: string; kind: VerifyKind };
export type VerifyAddResult = VerifyListResult;

export type VerifyRemoveRequest = { projectId: string; command: string };
export type VerifyRemoveResult = VerifyListResult;

export const VERIFY_CHANNELS = {
  list: 'verify:list',
  add: 'verify:add',
  remove: 'verify:remove',
} as const;
