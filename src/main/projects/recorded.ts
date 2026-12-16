/**
 * 앱이 기록한 세션(결정 22·59). 방 후보와 프로젝트 삭제가 같은 집합을 쓴다.
 *
 * 기록의 출처는 넷이다: 프로젝트 봇 세션 id, 프로젝트 봇이 만든 질의자(`querySessions` 키), 그룹의 허브 세션 id,
 * 허브가 `create-session` 으로 만든 역할 세션(`sessionRoles` 의 키).
 * cwd 가 그룹 폴더 안이거나 상위라는 이유로 세션을 찾지 않는다 — 사용자가 직접 띄운 pi 세션은 이 집합에 없다(검토 B2·M2).
 */
import type { Project } from '../../shared/contract/bots.ts';
import type { GroupRecord } from '../state/groups.ts';

type RecordedProject = Pick<Project, 'botSessionId' | 'knowledgeSessionId' | 'querySessions'>;
type RecordedGroup = Pick<GroupRecord, 'hubSessionId' | 'sessionRoles'>;

/** 앱이 기록한 세션 id. `groups` 는 이 프로젝트에 속한 그룹이어야 한다(호출자가 거른다). */
export function recordedSessionIds(project: RecordedProject, groups: readonly RecordedGroup[]): Set<string> {
  const ids = new Set<string>();
  if (project.botSessionId !== null) ids.add(project.botSessionId);
  if (project.knowledgeSessionId !== null) ids.add(project.knowledgeSessionId);
  for (const sessionId of Object.keys(project.querySessions)) ids.add(sessionId);
  for (const group of groups) {
    if (group.hubSessionId !== null) ids.add(group.hubSessionId);
    for (const sessionId of Object.keys(group.sessionRoles)) ids.add(sessionId);
  }
  return ids;
}

/** `sessions` 중 앱이 기록한 것만 남긴다. `PiSession`·세션 파일 정보처럼 `id` 만 있으면 되는 어떤 목록에도 쓴다. */
export function recordedSessions<T extends { id: string }>(
  project: RecordedProject,
  groups: readonly RecordedGroup[],
  sessions: readonly T[],
): T[] {
  const ids = recordedSessionIds(project, groups);
  return sessions.filter((session) => ids.has(session.id));
}
