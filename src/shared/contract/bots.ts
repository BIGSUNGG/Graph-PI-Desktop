/**
 * 프로젝트·봇·Bots 방 계약 타입. 렌더러·메인·공유 순수 함수가 같은 타입을 쓴다(ADR-0006).
 * 설계: `docs/10-architecture/projects-and-bots.md` §공개 API·§데이터 모델.
 */
import type { QuestionRecord } from './harness.ts';

/**
 * 허브가 만드는 역할 세션. 작업 세션 6종에 질의자 1종을 더한다(ADR-0017 D4).
 * 질의자는 워크트리 없이 그룹 폴더에서 읽기 전용으로 돌고, `create-session` 이 아니라 `create-query` 로만 만든다.
 */
export type SessionRole =
  | 'planner'
  | 'architect'
  | 'implementer'
  | 'senior'
  | 'reviewer'
  | 'knowledge'
  | 'merger'
  | 'querier';

/** 역할 라벨. 표시 이름이 없는 세션의 방 이름 대체값이다(Q-A20). */
export const SESSION_ROLE_LABELS: Record<SessionRole, string> = {
  planner: '기획자',
  architect: '설계자',
  implementer: '구현자',
  senior: '시니어 구현자',
  reviewer: '리뷰어',
  knowledge: '지식 관리자',
  merger: '병합자',
  querier: '질의자',
};

/** pi `--thinking` 이 받는 단계(`pi --help` 실측). 모델 id 뒤 `:level` 접미사는 쓰지 않는다. */
export type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export const THINKING_LEVELS: readonly ThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/** 앱 설정의 역할별 모델 슬롯. 세션 역할 7종과 봇·허브, 그리고 감사자 슬롯이다(ADR-0017 D8). 감사자는 세션 역할이 아니다. */
export type RoleSlot =
  | 'bot'
  | 'hub'
  | SessionRole
  | 'auditor';

export const ROLE_SLOTS: readonly RoleSlot[] = [
  'bot',
  'hub',
  'planner',
  'architect',
  'implementer',
  'senior',
  'reviewer',
  'knowledge',
  'merger',
  'querier',
  'auditor',
];

/** 둘 다 `null` 이면 pi 기본값을 쓴다(인자를 만들지 않는다). */
export type RoleModelSetting = { model: string | null; thinking: ThinkingLevel | null };

export type RoleModels = Record<RoleSlot, RoleModelSetting>;

/** 모든 슬롯이 pi 기본값인 설정. 호출마다 새 객체를 돌려준다(공유 객체를 바꾸지 않게). */
export function emptyRoleModels(): RoleModels {
  return {
    bot: { model: null, thinking: null },
    hub: { model: null, thinking: null },
    planner: { model: null, thinking: null },
    architect: { model: null, thinking: null },
    implementer: { model: null, thinking: null },
    senior: { model: null, thinking: null },
    reviewer: { model: null, thinking: null },
    knowledge: { model: null, thinking: null },
    merger: { model: null, thinking: null },
    querier: { model: null, thinking: null },
    auditor: { model: null, thinking: null },
  };
}

/** `pi --list-models` 한 줄. `id` 는 `--model` 에 그대로 넘기는 값(`provider/model[:suffix]`)이다. */
export type PiModel = { id: string };

export type PiModelsResult = { ok: true; models: PiModel[] } | { ok: false; error: string };

/** Bots 방 참가자. `name` 은 `-` 형식의 표시 이름이고 @ 입력도 같은 형식이다(결정 15). */
/** 방 참가자 종류. 질의자는 역할 세션과 같은 세션이지만 목록·@ 표기에서 따로 구분한다. */
export type RoomParticipantKind = 'user' | 'bot' | 'hub' | 'session' | 'querier' | 'knowledge';

export type RoomParticipant = {
  id: string;
  name: string;
  kind: RoomParticipantKind;
  groupId: string | null;
};

/** 프로젝트가 가진 저장소 하나. `path` 는 `normalizeRepoPath` 결과로 저장한다. */
export type ProjectRepo = { path: string; orcaRepoId: string | null };

/**
 * 프로젝트 봇이 만든 질의자 하나. 세션 파일은 지우지 않고 이름과 터미널만 기록한다(그룹 `sessionNames`·`sessionTerminals` 와 같은 규칙).
 * 방 이름은 `Bot/<이름>` 이다(질의자세션 2단계).
 */
export type ProjectQuerySession = { name: string; terminalId: string | null };

/**
 * 프로젝트 레코드(`<dataDir>/projects.json`)이자 `AppStatus.projects` 의 항목이다.
 * 렌더러가 쓰지 않는 필드(`folderRepoId`·`botTerminalId`)도 그대로 싣는다 — 따로 투영하면 같은 모양을 두 번 관리하게 된다.
 */
export type Project = {
  /** `p_` + base36. */
  id: string;
  /** 표시 이름. 이름을 바꿔도 `slug`·`folder`·`botSessionId` 는 그대로다. */
  name: string;
  slug: string;
  /** `<작업 폴더 루트>\<slug>`. 봇 cwd 이자 그룹 폴더의 부모. */
  folder: string;
  /** 앱이 이 폴더를 Orca 폴더 작업공간으로 등록한 결과(`registerFolder`). 삭제 때 `repo hide` 에 쓴다. */
  folderRepoId: string | null;
  repos: ProjectRepo[];
  botSessionId: string | null;
  botTerminalId: string | null;
  /** 프로젝트 전용 지식 관리자 세션·터미널(설계 §4.5.3). 없으면 null. */
  knowledgeSessionId: string | null;
  knowledgeTerminalId: string | null;
  /**
   * 프로젝트 봇이 만든 질의자: 세션 id → 이름·터미널. 그룹 밖에서 돌아 방 이름이 `Bot/<이름>` 이다(질의자세션 2단계).
   * 그룹 허브가 만든 질의자는 그룹 기록(`sessionRoles`·`sessionNames`)에 남는다.
   */
  querySessions: Record<string, ProjectQuerySession>;
  /** 삭제를 시작하면 켠다(결정 21). 켜져 있으면 봇·전달·실행기가 이 프로젝트를 건너뛴다. */
  deleting: { startedAt: string; lastError: string | null; branches?: DeletingBranch[] } | null;
  createdAt: string;
};

/**
 * 삭제가 워크트리를 지운 뒤 브랜치에서 멈춰도 다시 시도할 때 그 브랜치를 지울 수 있게 기록한 목록(검토 04d M-1).
 * 브랜치는 연결된 워크트리 행에서만 계획되는데, 워크트리를 지우면 그 행이 Orca 에서 사라지기 때문이다.
 */
export type DeletingBranch = { repoPath: string; branch: string; force: boolean };

/**
 * 저장소 목록의 한 항목(프로젝트 만들기·편집).
 * `existing` 은 이미 있는 로컬 저장소, `clone` 은 URL 을 받을 폴더로 복제, `init` 은 그 폴더에 새 저장소를 만든다.
 */
export type ProjectRepoInput =
  | { kind: 'existing'; path: string }
  | { kind: 'clone'; url: string; dest: string }
  | { kind: 'init'; dest: string };

/** 실행 중인 저장소 작업의 진행 상태. `index` 는 요청 `repos` 배열의 항목 위치다. */
export type ProjectRepoPhase = 'cloning' | 'creating' | 'done' | 'failed';
export type ProjectProgress = { jobId: string; index: number; status: ProjectRepoPhase };

/** `project:create`. `repos` 는 사용자가 입력한 저장소 목록이고 앱이 정규화해 저장한다. */
/** `folder` 가 없으면 기본 프로젝트 폴더(`<dataDir>/projects/<name>`)를 쓴다. 있으면 반드시 비어 있거나 없는 폴더여야 한다. */
export type ProjectCreateRequest = { name: string; repos: ProjectRepoInput[]; folder?: string; jobId: string };

/**
 * 검증 실패는 `error`(프로젝트를 만들지 않음). 프로젝트는 만들어졌지만 봇을 시작하지 못했으면 `ok: true` 와 `botError`(`봇을 시작하지 못했습니다: <사유>`)다.
 */
export type ProjectCreateResult = { ok: boolean; projectId: string | null; error: string | null; botError: string | null; knowledgeError: string | null };

/** `project:update`. 이름과 저장소 목록 전체를 보낸다(저장소는 하나씩 추가·제거한 결과). */
export type ProjectUpdateRequest = { projectId: string; name: string; repos: ProjectRepoInput[]; jobId: string };

/** `project:cancel`. 실행 중인 만들기·저장 작업을 취소하면 이번 실행에서 만든 것을 되돌린다. */
export type ProjectCancelRequest = { jobId: string };

/** `project:default-folder`. 이름으로 기본 프로젝트 폴더 경로를 만든다(디스크는 건드리지 않는다). */
export type ProjectDefaultFolderRequest = { name: string };
export type ProjectDefaultFolderResult = { path: string };

/** `project:check-folder`. 프로젝트 폴더로 쓸 수 있는지(절대 경로·다른 프로젝트와 겹침·비어 있지 않음) 확인한다. */
export type ProjectCheckFolderRequest = { folder: string; projectId?: string };
export type ProjectCheckFolderResult = { ok: true; path: string } | { ok: false; error: string };

/** `dialog:pick-folder`. OS 폴더 선택 창을 연다. 취소하면 `path: null` 이다. */
export type PickFolderRequest = { defaultPath?: string };
export type PickFolderResult = { ok: true; path: string | null } | { ok: false; error: string };

export type ProjectRestartBotRequest = { projectId: string };

/**
 * 프로젝트 삭제 미리보기(결정 16·21). `runningSessions` 는 멈춘 뒤 줄어드는 값이라 비교(`samePreview`)에서 뺀다.
 * `excluded` 는 지우지 않는 항목(저장소의 메인 워크트리와 그 현재 브랜치, 검토 H7)이다.
 */
export type ProjectDeletePreview = {
  groups: number;
  worktrees: number;
  /** 끝낼 질의자 수(프로젝트 봇이 만든 것 + 그룹 질의자, 질의자세션 2단계). */
  queriers: number;
  /** 개수만으로는 "하나 지우고 하나 만든" 변화를 못 잡는다. 결정 21 의 비교(`samePreview`)가 id 를 비교하도록 싣는다. */
  groupIds: string[];
  worktreeIds: string[];
  dirty: { name: string; branch: string; path: string }[];
  unmerged: { repo: string; branch: string }[];
  excluded: { kind: 'main-worktree' | 'main-branch'; name: string }[];
  /**
   * 확인 불가(검토 04c R-01): git 조회가 실패해 미커밋 변경·미병합 여부를 알 수 없는 워크트리·저장소.
   * 이 항목은 강제로 지우지 않는다: 워크트리는 `--force` 없이, 브랜치는 `git branch -d`(병합 안 된 것은 거부)로 지운다.
   * `kind: 'worktree'` 는 `path` 가 워크트리 경로, `'branches'` 는 `path` 가 저장소 경로다.
   */
  unchecked: { kind: 'worktree' | 'branches'; name: string; path: string; reason: string }[];
  /** 남겨 둘 항목(결정 33): 프로젝트 작업 폴더 안에 있지만 앱이 만들지 않은 파일·폴더의 전체 경로. 삭제는 이것과 이것을 담은 폴더를 지우지 않는다. */
  kept: string[];
  /**
   * `kept` 중 **다른 그룹**(다른 프로젝트)이 쓰는 폴더와 그 그룹 이름(결정 41). 있을 때만 싣는다.
   * 그 폴더를 담은 프로젝트 작업 폴더도 함께 남는다.
   */
  keptOwners?: { path: string; group: string }[];
  runningSessions: number;
};

export type ProjectDeletePreviewRequest = { projectId: string };
export type ProjectDeletePreviewResult = { ok: true; preview: ProjectDeletePreview } | { ok: false; error: string };

/** `confirmedPreview` 는 대화상자가 사용자에게 보여 준 목록이다. 앱이 멈춘 뒤 다시 계산해 비교한다(결정 21). */
export type ProjectDeleteRequest = { projectId: string; confirmName: string; confirmedPreview: ProjectDeletePreview };

/** 목록이 바뀌었으면 아무것도 지우지 않고 `changed` 와 새 미리보기를 돌려준다. */
export type ProjectDeleteResult =
  /** `kept` 는 지우지 않고 남긴 경로(결정 33). 남긴 것이 있어도 삭제는 성공이다. */
  | { ok: true; error: null; kept: string[]; keptOwners?: { path: string; group: string }[] }
  | { ok: false; error: string }
  | { ok: false; changed: true; preview: ProjectDeletePreview; error: string };

/**
 * `project:check-repo`. 저장소를 하나 추가할 때 대화상자가 즉시 보이는 오류(경로 비었음·git 아님·중복·폴더 이름 충돌)를 낸다.
 * `repos` 는 이미 추가한 경로 목록이다. 성공하면 앱이 저장할 정규화된 경로를 돌려준다.
 */
export type ProjectCheckRepoRequest = { path: string; repos: string[] };
export type ProjectCheckRepoResult = { ok: true; path: string } | { ok: false; error: string };

/** `project:check-repo-dest`. 복제·새 저장소가 받을 폴더를 추가할 때의 즉시 검사(빈 경로·상대 경로·중복·이름 충돌·비어 있지 않은 폴더). */
export type ProjectCheckRepoDestRequest = { dest: string; repos: string[] };

/** `project:repo-usage`. 프로젝트 편집에서 저장소마다 워크트리가 몇 개 쓰는지(쓰는 저장소는 제거할 수 없다). */
export type ProjectRepoUsageRequest = { projectId: string };
export type ProjectRepoUsageResult = { ok: true; used: { path: string; count: number }[] } | { ok: false; error: string };

/** `group:update`(결정 24). 그룹 편집은 이름과 메모만 바꾼다. 프로젝트 이동은 없다(ADR-0014). */
export type GroupUpdateRequest = { groupId: string; name: string; note: string };

/**
 * Bots 방 줄 하나. 방은 저장하지 않고 하네스 상태에서 계산한다(결정 14, `src/main/bots/room.ts`).
 * `from`·`to` 는 `-` 형식의 참가자 이름이다. 이름으로 풀 수 없는 원문은 그대로 담는다.
 */
export type RoomEntry =
  | {
      kind: 'message';
      id: string;
      at: string;
      from: string;
      to: string;
      body: string;
      status: 'pending' | 'delivered' | 'failed';
      failureReason: string | null;
      /** 명령 `--prompt` 에서 합성한 줄이면 어느 명령인지. 전달 상태가 없고 항상 delivered 다. */
      via?: 'create-group' | 'create-session';
    }
  | { kind: 'question'; id: string; at: string; from: string; question: QuestionRecord; groupId: string | null };

export type BotsRoomView = {
  projectId: string;
  participants: RoomParticipant[];
  entries: RoomEntry[];
  /** 답을 기다리는 질문 수(프로젝트 범위 + 소속 그룹). 사이드바 Bots 버튼의 숫자는 `AppStatus.pendingQuestions.byProject` 에서 오고, 이 값은 같은 정의로 방을 합성할 때 센 것이다. */
  pendingQuestions: number;
};

export type BotsRoomRequest = { projectId: string };
export type BotsRoomResult = { ok: true; room: BotsRoomView } | { ok: false; error: string };

/** `bots:send`. `text` 는 사용자가 입력한 그대로(앞 `@이름` 포함)다. */
export type BotsSendRequest = { projectId: string; text: string };
