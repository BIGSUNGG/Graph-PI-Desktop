/**
 * 대화 화면의 `전체` 가 쓰는 프로젝트 판정(순수). React·DOM 을 쓰지 않아 `node --test` 가 직접 읽는다.
 */
import type { Project, RoomParticipant } from '../../../shared/contract/bots.ts';

/**
 * 지금 보는 프로젝트 id. 저장된 id 가 있고 그 프로젝트가 아직 있으면 그것, 아니면 첫 프로젝트, 없으면 null.
 * (삭제로 사라진 프로젝트를 계속 가리키지 않는다.)
 */
export function selectedProjectId(projects: readonly Pick<Project, 'id'>[], lastProjectId: string | null): string | null {
  if (lastProjectId !== null && projects.some((project) => project.id === lastProjectId)) return lastProjectId;
  return projects[0]?.id ?? null;
}

/**
 * 방 머리의 `세션 M`: 역할 세션(기획자·구현자·리뷰어) 수. 봇과 허브는 넣지 않는다 — 허브 수는 `그룹 N` 과 같아 중복이다(결정 39).
 * 사용자 참가자도 세션이 아니다. 질의자도 세션 수에 넣는다(터미널이 살아 있는 역할 세션이다).
 */
export function roleSessionCount(participants: readonly Pick<RoomParticipant, 'kind'>[]): number {
  return participants.filter((participant) => participant.kind === 'session' || participant.kind === 'querier').length;
}

export type BotPill = { tone: 'running' | 'idle' | 'failed'; label: string };

/**
 * 헤더의 봇 상태 알약. 앱이 아는 것은 기록뿐이다: 삭제 중이면 그 상태, 터미널이 있으면 실행 중, 없으면 대기.
 * 삭제가 실패한 채 멈췄으면(`lastError`) 실패로 보인다.
 */
export function botPill(project: Pick<Project, 'botTerminalId' | 'deleting'>): BotPill {
  if (project.deleting !== null) {
    return project.deleting.lastError === null ? { tone: 'idle', label: '삭제 중' } : { tone: 'failed', label: '삭제 실패' };
  }
  return project.botTerminalId === null ? { tone: 'idle', label: '대기' } : { tone: 'running', label: '실행 중' };
}

/**
 * 헤더 아래 알림 문구. 없으면 null.
 * - 삭제가 멈췄으면 사유를 그대로 보인다.
 * - 삭제 중이면 진행 문구.
 * - 봇 터미널이 없으면 시작하지 못한 것이다. 다시 시작이 실패한 사유가 있으면 그것을, 없으면 기록이 없다는 사실을 말한다.
 */
export function botBanner(project: Pick<Project, 'botTerminalId' | 'deleting'>, restartError: string | null): string | null {
  if (project.deleting !== null) return project.deleting.lastError ?? '프로젝트를 삭제하는 중입니다.';
  if (project.botTerminalId !== null) return null;
  return `봇을 시작하지 못했습니다: ${restartError ?? '실행 중인 봇 터미널이 없습니다'}`;
}

/** 입력창 안내 문구(placeholder). 못 보내는 이유가 있으면 그것이 우선한다. */
export function composerPlaceholder(input: { hasProject: boolean; deleting: boolean; orcaOk: boolean }): string {
  if (!input.hasProject) return '프로젝트가 없습니다';
  if (input.deleting) return '프로젝트를 삭제하는 중입니다.';
  if (!input.orcaOk) return 'Orca 연결이 없어 프롬프트를 보낼 수 없습니다';
  return '@로 받는 이름을 고르세요. 생략하면 @Bot 으로 보냅니다 (Enter 전송 · Shift+Enter 줄바꿈)';
}
