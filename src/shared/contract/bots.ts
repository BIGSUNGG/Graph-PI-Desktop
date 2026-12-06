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
