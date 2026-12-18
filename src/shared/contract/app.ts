/**
 * 앱 전체에서 쓰는 화면·선택·그룹·설정 타입.
 * 렌더러는 이 파일과 다른 `@contract` 모듈만 import 한다 (ADR-0006).
 */
import { emptyRoleModels, type Project, type RoleModels } from './bots.ts';

export type ViewId = 'board' | 'chat';

export type SessionState = 'running' | 'done' | 'idle' | 'failed';

/** 목업 `MOCK.groups`(:118-125) 와 동일한 필드. */
export type Group = {
  id: string;
  name: string;
  note: string;
  /** 그룹을 관리하는 허브 세션. null 이면 아직 시작 전. */
  hubSessionId: string | null;
  /** 그룹 생성 다이얼로그에서 고른 프리셋. 구버전 레코드는 'manual' 로 읽는다. */
  preset: PresetKind;
  /** 프리셋 지시가 들어간 첫 프롬프트. 비어 있으면 Manual 로 보고 사용자 입력을 기다린다. */
  firstPrompt: string;
};

/** 목업 `MOCK.worktrees`(:127-159) 의 런타임 필드. loop 는 Loop 탭이 하네스 상태에서 채운다. */
export type WorktreeView = {
  id: string;
  groupId: string;
  repo: string;
  name: string;
  branch: string;
  parentWorktreeId: string | null;
  dirty: boolean;
  /** 목록에서 사라졌지만 이전에 있던 워크트리. */
  missing: boolean;
  path: string | null;
};

export type Selection =
  | { kind: 'none' }
  | { kind: 'group'; groupId: string }
  | { kind: 'worktree'; worktreeId: string }
  | { kind: 'session'; sessionId: string };

export type InspectorTab = 'goal' | 'list' | 'loop' | 'audit';

export type ListFilter = 'all' | 'queued' | 'active' | 'blocked' | 'done';

export type BannerKind = 'loose-groups-removed' | 'no-login' | 'harness-missing' | 'harness-version' | 'model-download' | 'error';

export type Banner = {
  kind: BannerKind;
  message: string;
  actionLabel: string | null;
  /** false 면 화면에 닫기 버튼을 두지 않는다(모델 다운로드 진행 중). 없으면 닫을 수 있다. */
  dismissible?: boolean;
};

export type HarnessAvailability = 'ok' | 'missing' | 'version-mismatch';

/** 사이드바가 쓰는 그룹 요약. 그룹 파일(groups.json)이 단일 기준이다. */
export type GroupSummary = {
  id: string;
  name: string;
  note: string;
  /** 이 그룹이 속한 프로젝트. null 은 자동 삭제를 기다리는 옛 기록이다(상태 요약에는 싣지 않는다). */
  projectId: string | null;
  /** 허브가 바꾼 워크트리 표시 이름(수용기준 18). 비어 있으면 원래 이름을 그대로 쓴다. */
  worktreeNames: Record<string, string>;
  /** 허브가 바꾼 세션 표시 이름. */
  sessionNames: Record<string, string>;
  /** 이 그룹이 쓰는 워크트리 id(프로젝트 그룹은 이것만 사이드바에 보인다). */
  worktreeIds: string[];
  /** 그룹 폴더(허브 세션의 cwd). 그룹 편집이 안내 문구로 보여 준다. */
  hubCwd: string;
};

/**
 * 답을 기다리는(`pending`) 질문 수(AI-04). main 이 상태 파일을 읽을 때마다 갱신해 상태에 싣는다. 항목이 없으면 0 이다.
 * 그룹 = 그 그룹의 질문, 프로젝트 = 프로젝트 범위 질문(봇의 `ask`) + 소속 그룹의 합(Bots 방의 `pendingQuestions` 와 같은 정의).
 */
export type PendingQuestionCounts = {
  byGroup: Record<string, number>;
  byProject: Record<string, number>;
};

export type AppStatus = {
  /** 저장된 그룹 목록. 새 데이터 디렉터리에서도 첫 그룹을 고를 수 있어야 한다. */
  groups: GroupSummary[];
  /** 저장된 프로젝트 목록(`projects.json`). 삭제 중인 프로젝트도 포함한다(`deleting`). */
  projects: Project[];
  harness: HarnessAvailability;
  /** 선택과 무관하게 모든 그룹·프로젝트의 질문 대기 수. 사이드바 머리와 Bots 탭이 읽는다. */
  pendingQuestions: PendingQuestionCounts;
  banner: Banner | null;
};

/** 앱 로컬 설정. `src/main/state/store.ts` 가 JSON 으로 저장한다. */
export type Settings = {
  lastGroupId: string | null;
  /**
   * 마지막으로 고른 프로젝트 id(SPEC-bots 선택된 프로젝트). Bots 방이 이 프로젝트의 방이다.
   * 저장된 id 의 프로젝트가 없으면 화면이 첫 프로젝트로 대신한다(`selectedProjectId`).
   */
  lastProjectId: string | null;
  view: ViewId;
  listFilter: ListFilter;
  inspectorTab: InspectorTab;
  /** 보드 하단 인스펙터 높이(px). */
  inspectorHeight: number;
  /** 보드 캔버스 배경 그라디언트. 켜면 `.graph-wrap.has-bg` 가 칠해진다. */
  background: boolean;
  /** 봇·허브·기획자·구현자·리뷰어·지식 관리자 슬롯별 모델·사고 수준(결정 12). 비어 있으면(null) pi 기본값이다. 새로 시작하는 세션부터 적용된다. */
  roleModels: RoleModels;
  /** 시작 시 자동 삭제가 지키는 프로젝트 id. 규칙은 [[30-specs/SPEC-bots]] `시작 시 자동 삭제`. 앱이 쓰고 화면은 건드리지 않는다. */
  keptProjectIds: string[];
  /** 창 닫기 동작(결정 100). ask=매번 묻기, tray=트레이로 숨기기, quit=종료. */
  closeAction: CloseAction;
  /** 트레이 첫 숨김 때 OS 알림을 한 번만 보여 준다. */
  trayNoticeShown: boolean;
};

export type CloseAction = 'ask' | 'tray' | 'quit';

export const CLOSE_ACTIONS: readonly CloseAction[] = ['ask', 'tray', 'quit'];

export const CLOSE_ACTION_LABELS: Record<CloseAction, string> = {
  ask: '매번 묻기',
  tray: '트레이로 숨기기 (다시 묻지 않음)',
  quit: '종료 (다시 묻지 않음)',
};

export const DEFAULT_SETTINGS: Settings = {
  lastGroupId: null,
  lastProjectId: null,
  view: 'chat',
  listFilter: 'all',
  inspectorTab: 'goal',
  inspectorHeight: 260,
  background: true,
  roleModels: emptyRoleModels(),
  keptProjectIds: [],
  closeAction: 'ask',
  trayNoticeShown: false,
};

/** 목업 `MOCK.presets`(:15-19). 그룹 생성 다이얼로그의 3분기. */
export type PresetKind = 'feature' | 'loop' | 'manual' | 'merge';

export const PRESET_KINDS: readonly PresetKind[] = ['feature', 'loop', 'manual', 'merge'];

/** 목업 `MOCK.models`(:9-14) 는 하드코딩 목록이다. 앱은 Pi 설정에서 읽지 않고 이 목록을 쓴다. */
export type ModelChoice = { id: string; label: string };
