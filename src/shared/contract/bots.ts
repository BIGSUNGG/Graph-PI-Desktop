/**
 * 프로젝트·봇·Bots 방 계약 타입. 렌더러·메인·공유 순수 함수가 같은 타입을 쓴다(ADR-0006).
 * 설계: `docs/10-architecture/projects-and-bots.md` §공개 API·§데이터 모델.
 */

/** 허브가 `create-session` 으로 만드는 역할 세션. 3종으로 고정이다(결정 3). */
export type SessionRole = 'planner' | 'implementer' | 'reviewer';

/** pi `--thinking` 이 받는 단계(`pi --help` 실측). 모델 id 뒤 `:level` 접미사는 쓰지 않는다. */
export type ThinkingLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export const THINKING_LEVELS: readonly ThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/** 앱 설정의 역할별 모델 슬롯 5개(결정 12). */
export type RoleSlot = 'bot' | 'hub' | SessionRole;

export const ROLE_SLOTS: readonly RoleSlot[] = ['bot', 'hub', 'planner', 'implementer', 'reviewer'];

/** 둘 다 `null` 이면 pi 기본값을 쓴다(인자를 만들지 않는다). */
export type RoleModelSetting = { model: string | null; thinking: ThinkingLevel | null };

export type RoleModels = Record<RoleSlot, RoleModelSetting>;

/** 모든 슬롯이 pi 기본값인 설정. 호출마다 새 객체를 돌려준다(공유 객체를 바꾸지 않게). */
export function emptyRoleModels(): RoleModels {
  return {
    bot: { model: null, thinking: null },
    hub: { model: null, thinking: null },
    planner: { model: null, thinking: null },
    implementer: { model: null, thinking: null },
    reviewer: { model: null, thinking: null },
  };
}

/** `pi --list-models` 한 줄. `id` 는 `--model` 에 그대로 넘기는 값(`provider/model[:suffix]`)이다. */
export type PiModel = { id: string };

export type PiModelsResult = { ok: true; models: PiModel[] } | { ok: false; error: string };

/** Bots 방 참가자. `name` 은 `-` 형식의 표시 이름이고 @ 입력도 같은 형식이다(결정 15). */
export type RoomParticipant = {
  id: string;
  name: string;
  kind: 'user' | 'bot' | 'hub' | 'session';
  groupId: string | null;
};

/** 프로젝트가 가진 저장소 하나. `path` 는 `normalizeRepoPath` 결과로 저장한다. */
export type ProjectRepo = { path: string; orcaRepoId: string | null };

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
  /** 삭제를 시작하면 켠다(결정 21). 켜져 있으면 봇·전달·실행기가 이 프로젝트를 건너뛴다. */
  deleting: { startedAt: string; lastError: string | null } | null;
  createdAt: string;
};

/** `project:create`. `repos` 는 사용자가 입력한 경로 목록이고 앱이 정규화해 저장한다. */
export type ProjectCreateRequest = { name: string; repos: string[] };

/**
 * 검증 실패는 `error`(프로젝트를 만들지 않음). 프로젝트는 만들어졌지만 봇을 시작하지 못했으면 `ok: true` 와 `botError`(`봇을 시작하지 못했습니다: <사유>`)다.
 */
export type ProjectCreateResult = { ok: boolean; projectId: string | null; error: string | null; botError: string | null };

/** `project:update`. 이름과 저장소 목록 전체를 보낸다(저장소는 하나씩 추가·제거한 결과). */
export type ProjectUpdateRequest = { projectId: string; name: string; repos: string[] };

export type ProjectRestartBotRequest = { projectId: string };
