/**
 * `BotsServiceDeps` 의 실제 구현: 저장소·하네스 상태·pi 세션 목록·Orca 를 서비스에 연결한다.
 * 판단은 `room.ts`(방 합성)·`service.ts`(전달 판정)에 있고 여기에는 없다 — 단위 테스트는 가짜 의존으로 그쪽을 시험한다.
 */
import { randomUUID } from 'node:crypto';
import type { PiSession } from '../../shared/contract/pi.ts';
import type { HarnessRecord, HarnessSnapshot } from '../../shared/contract/harness.ts';
import type { OrcaService } from '../orca/index.ts';
import { rootDir } from '../paths.ts';
import type { GroupStore } from '../state/groups.ts';
import type { ProjectStore } from '../state/projects.ts';
import { buildRoom } from './room.ts';
import type { RoleResumer } from './resume.ts';
import type { BotsServiceDeps, TargetState } from './service.ts';

export type BotsWireInput = {
  projects: Pick<ProjectStore, 'get'>;
  groups: Pick<GroupStore, 'list' | 'get'>;
  orca: Pick<OrcaService, 'get' | 'sendPrompt'>;
  resumer: RoleResumer;
  harness: {
    readSnapshot(groupId: string): Promise<HarnessSnapshot>;
    readProjectSnapshot(projectId: string): Promise<HarnessSnapshot>;
    appendProject(projectId: string, record: HarnessRecord): Promise<void>;
  };
  /**
   * 그룹 계보에서 읽은 세션(허브는 기록된 id 로만 판정한다 — 결정 32). `fresh` 면 폴더를 다시 스캔한다:
   * 전달 판정은 "지금 실행 중인가" 에 달려 있어 3초 전 스캔을 쓰면 안 되고, 방 합성은 자주 불려 직전 스캔을 쓴다.
   */
  groupSessions(groupId: string, fresh: boolean): Promise<PiSession[]>;
  /** 프로젝트 폴더 아래의 세션. 봇 세션 상태를 여기서 찾는다. */
  projectSessions(projectId: string, fresh: boolean): Promise<PiSession[]>;
  terminalIdFor(groupId: string, session: PiSession): string | null;
  cliPath(): string;
};

const NONE: TargetState = { terminalId: null, session: null, cwd: null };

export function botsServiceDeps(input: BotsWireInput): BotsServiceDeps {
  const { projects, groups, orca, resumer, harness } = input;

  /** 방 합성에 쓸 세션: 봇 쪽 목록과 그룹별 목록의 합집합. 앱이 기록한 세션인지는 `buildRoom` 이 id 로 거른다. */
  const sessionsOf = async (projectId: string, groupIds: readonly string[]): Promise<PiSession[]> => {
    const lists = await Promise.all([input.projectSessions(projectId, false), ...groupIds.map((id) => input.groupSessions(id, false))]);
    const byId = new Map<string, PiSession>();
    for (const list of lists) for (const session of list) byId.set(session.id, session);
    return [...byId.values()];
  };

  return {
    project: (projectId) => projects.get(projectId),
    orcaReachable: () => orca.get().reachable,
    async loadRoom(projectId) {
      const project = projects.get(projectId);
      if (project === null) return null;
      const projectGroups = groups.list().filter((group) => group.projectId === projectId);
      const groupSnapshots: Record<string, HarnessSnapshot> = {};
      for (const group of projectGroups) groupSnapshots[group.id] = await harness.readSnapshot(group.id);
      return buildRoom({
        project,
        groups: projectGroups,
        otherGroups: groups.list().filter((group) => group.projectId !== projectId),
        projectSnapshot: await harness.readProjectSnapshot(projectId),
        groupSnapshots,
        sessions: await sessionsOf(
          projectId,
          projectGroups.map((group) => group.id),
        ),
      });
    },
    snapshot: (projectId) => harness.readProjectSnapshot(projectId),
    append: (projectId, record) => harness.appendProject(projectId, record),
    async targetState(projectId, participant) {
      const project = projects.get(projectId);
      if (project === null) return NONE;
      if (participant.kind === 'bot') {
        const session = (await input.projectSessions(projectId, true)).find((entry) => entry.id === project.botSessionId) ?? null;
        return { terminalId: project.botTerminalId, session, cwd: project.folder };
      }
      if (participant.kind === 'knowledge') {
        const session = (await input.projectSessions(projectId, true)).find((entry) => entry.id === project.knowledgeSessionId) ?? null;
        return { terminalId: project.knowledgeTerminalId, session, cwd: rootDir(project.folder) };
      }
      // 프로젝트 봇이 만든 질의자는 그룹이 없다(질의자세션 2단계). 그룹 조회보다 먼저 기록된 터미널로 답한다.
      if (participant.kind === 'querier' && participant.groupId === null) {
        const entry = project.querySessions[participant.id];
        if (entry === undefined) return NONE;
        const session = (await input.projectSessions(projectId, true)).find((candidate) => candidate.id === participant.id) ?? null;
        return { terminalId: entry.terminalId ?? (session === null ? null : input.terminalIdFor('', session)), session, cwd: project.folder };
      }
      const group = participant.groupId === null ? null : groups.get(participant.groupId);
      if (group === null || group.projectId !== projectId) return NONE;
      const sessions = await input.groupSessions(group.id, true);
      if (participant.kind === 'hub') {
        const session = sessions.find((entry) => entry.id === group.hubSessionId) ?? null;
        return { terminalId: group.hubTerminalId, session, cwd: group.hubCwd === '' ? null : group.hubCwd };
      }
      const session = sessions.find((entry) => entry.id === participant.id) ?? null;
      return {
        terminalId: group.sessionTerminals[participant.id] ?? (session === null ? null : input.terminalIdFor(group.id, session)),
        session,
        cwd: session?.worktreeId ?? null,
      };
    },
    sendPrompt: (terminalId, text) => orca.sendPrompt(terminalId, text),
    resume: (projectId, participant, cwd, prompt) =>
      resumer.resume({ projectId, sessionId: participant.id, cwd, prompt }),
    cliPath: input.cliPath,
    now: () => new Date().toISOString(),
    newId: () => `m_${randomUUID().slice(0, 12)}`,
  };
}
