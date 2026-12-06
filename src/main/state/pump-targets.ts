/**
 * 앱 펌프가 돌보는 그룹을 고르는 순수 규칙(검토 C5·H4·H6).
 * 펌프는 선택된 그룹 하나가 아니라 모든 그룹을 돌본다 — 봇이 만든 그룹은 선택되지 않아도 전달·실행되어야 한다.
 * 삭제 중인 프로젝트(`deleting`)의 그룹은 건너뛴다(삭제 도중에 새 일이 시작되면 안 된다, 결정 16·21).
 */
import type { Project } from '../../shared/contract/bots.ts';

export type PumpGroup = { id: string; projectId: string | null };
export type PumpProject = Pick<Project, 'id' | 'botSessionId' | 'deleting'>;

/** 그룹이 속한 프로젝트. 프로젝트 없음(옛 그룹)이거나 기록이 없으면 null. */
function projectOf(group: PumpGroup, projects: readonly PumpProject[]): PumpProject | null {
  if (group.projectId === null) return null;
  return projects.find((project) => project.id === group.projectId) ?? null;
}

/** 삭제 중인 프로젝트의 그룹인가. 펌프·명령 실행기·메시지 전달·허브 재생성이 모두 이것을 본다. */
export function isGroupPaused(group: PumpGroup, projects: readonly PumpProject[]): boolean {
  const project = projectOf(group, projects);
  return project !== null && project.deleting !== null;
}

/** 이번 주기에 돌볼 그룹 id. 입력 순서를 지킨다. */
export function pumpGroupIds(groups: readonly PumpGroup[], projects: readonly PumpProject[]): string[] {
  return groups.filter((group) => !isGroupPaused(group, projects)).map((group) => group.id);
}

/**
 * 그룹 계보에서 뺄 세션 id. 프로젝트의 봇 세션은 프로젝트 폴더(모든 그룹 폴더의 상위)에서 돌아
 * 모든 그룹의 허브로 잡히므로 뺀다(검토 B2). 프로젝트 없음 그룹은 뺄 것이 없다.
 */
export function excludedSessionIds(group: PumpGroup, projects: readonly PumpProject[]): string[] {
  const botSessionId = projectOf(group, projects)?.botSessionId ?? null;
  return botSessionId === null ? [] : [botSessionId];
}

/**
 * 허브 재생성(`ensureHub`) 대상인가. 프로젝트 소속 그룹은 앱이 허브를 관리하므로 항상 대상이고,
 * 프로젝트 없음 그룹은 이전처럼 사용자가 고른 그룹만 대상이다 — 오래된 그룹의 허브를 앱을 켜자마자 한꺼번에 되살리지 않는다.
 */
export function shouldEnsureHub(group: PumpGroup, selectedGroupId: string | null, projects: readonly PumpProject[]): boolean {
  if (isGroupPaused(group, projects)) return false;
  return group.projectId !== null || group.id === selectedGroupId;
}

/**
 * 같은 키(그룹)의 작업이 겹쳐 돌지 않게 한다(검토 04b M2). 앞 실행이 끝나기 전에 다시 불리면 실행하지 않고 false 를 돌려준다.
 * 감사 세션 시작처럼 3초 주기보다 오래 걸릴 수 있는 작업이 다음 주기에 한 번 더 시작되는 것을 막는다.
 */
export function createExclusiveRunner(): (key: string, task: () => Promise<void>) => Promise<boolean> {
  const running = new Set<string>();
  return async (key, task) => {
    if (running.has(key)) return false;
    running.add(key);
    try {
      await task();
      return true;
    } finally {
      running.delete(key);
    }
  };
}

/**
 * 값이 바뀐 때만 true 를 돌려준다(검토 04b M1). 주기 동기화가 같은 세션 목록을 3초마다 렌더러에 다시 보내지 않게 한다.
 * 키마다 마지막 값을 직렬화해 비교한다 — 값이 작고(그룹당 세션 목록) 주기당 한 번이라 비용이 작다.
 */
export function createChangeGate(): (key: string, value: unknown) => boolean {
  const last = new Map<string, string>();
  return (key, value) => {
    const next = JSON.stringify(value);
    if (last.get(key) === next) return false;
    last.set(key, next);
    return true;
  };
}
