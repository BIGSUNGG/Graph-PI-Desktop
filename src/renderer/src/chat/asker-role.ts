/**
 * 질문 카드 머리에 보여 줄 질문자 역할. 하네스 질문 레코드는 `sessionId` 만 가지므로(R1, 계약 변경 없음)
 * 렌더러가 이미 가진 프로젝트·세션 상태에서 세션의 역할을 찾는다. 찾지 못하면 null — 호출부는 '에이전트' 를 쓴다(U5).
 */
import { SESSION_ROLE_LABELS, type PiSession, type Project } from '../../../shared/contract/index.ts';

export type AskerRoleSources = {
  projects: readonly Pick<Project, 'botSessionId'>[];
  /** 그룹별 세션(`AppState.sessionsByGroup`). 허브의 `isHub` 와 역할 세션의 `role` 이 여기 붙여 있다. */
  sessionsByGroup: Readonly<Record<string, readonly PiSession[]>>;
  /** 프로젝트 질의자 세션(`AppState.projectSessions`). 질의자 역할 라벨을 찾는 데 쓴다. */
  projectSessions?: Readonly<Record<string, readonly PiSession[]>>;
};

export function askerRoleLabel(sessionId: string, sources: AskerRoleSources): string | null {
  if (sources.projects.some((project) => project.botSessionId === sessionId)) return '봇';
  const sessions = [
    ...Object.values(sources.sessionsByGroup).flat(),
    ...Object.values(sources.projectSessions ?? {}).flat(),
  ];
  const session = sessions.find((candidate) => candidate.id === sessionId);
  if (session === undefined) return null;
  if (session.isHub) return '허브';
  const role = session.role ?? null;
  return role === null ? null : SESSION_ROLE_LABELS[role];
}
