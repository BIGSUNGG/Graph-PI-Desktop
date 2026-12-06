/**
 * 앱이 기록한 봇·허브·역할 세션을 같은 `--session-id` 로 다시 띄운다(Q-A6, 결정 35).
 * 사용자가 직접 띄운 pi 는 여기로 오지 않는다 — 기록에 없는 세션이기 때문이다(Q-A16).
 * 새 터미널 id 는 해당 레코드(봇·허브·세션)에 저장해 다음 전달이 그 터미널로 가게 한다.
 */
import { hubName, sessionName } from '../../shared/bots/names.ts';
import { SESSION_ROLE_LABELS, type SessionRole } from '../../shared/contract/bots.ts';
import type { OrcaRunResult } from '../orca/cli.ts';
import type { LaunchRequest } from '../pi/launch.ts';
import type { GroupRecord, GroupStore } from '../state/groups.ts';
import type { ProjectStore } from '../state/projects.ts';
import { NO_CWD_MESSAGE, NO_SESSION_MESSAGE } from './service.ts';

export type ResumeInput = {
  projectId: string;
  sessionId: string;
  /** 역할 세션의 작업 폴더(세션 파일에서 읽은 cwd). 봇·허브는 레코드가 폴더를 안다. */
  cwd: string | null;
  prompt: string;
};

export type RoleResumer = {
  resume(input: ResumeInput): Promise<OrcaRunResult<{ terminalId: string }>>;
};

export type RoleResumerDeps = {
  projects: Pick<ProjectStore, 'get' | 'setBot'>;
  groups: Pick<GroupStore, 'list' | 'setHubTerminal' | 'setSessionTerminal'>;
  launch(req: LaunchRequest): Promise<OrcaRunResult<{ sessionId: string; terminalId: string }>>;
};

const fail = (error: string): OrcaRunResult<{ terminalId: string }> => ({ ok: false, error });

/** 세션 표시 이름: 저장한 이름 → 역할 이름 → 세션 id. */
function displayOf(group: GroupRecord, sessionId: string, role: SessionRole): string {
  const stored = group.sessionNames[sessionId];
  return stored !== undefined && stored !== '' ? stored : SESSION_ROLE_LABELS[role];
}

export function createRoleResumer(deps: RoleResumerDeps): RoleResumer {
  const launched = async (
    req: LaunchRequest,
    remember: (terminalId: string) => Promise<void>,
  ): Promise<OrcaRunResult<{ terminalId: string }>> => {
    const result = await deps.launch(req);
    if (!result.ok) return result;
    await remember(result.result.terminalId);
    return { ok: true, result: { terminalId: result.result.terminalId } };
  };

  return {
    async resume(input) {
      try {
        const project = deps.projects.get(input.projectId);
        if (project === null) return fail(NO_SESSION_MESSAGE);
        const resume = { prompt: input.prompt };

        if (project.botSessionId === input.sessionId) {
          return await launched(
            { role: 'bot', cwd: project.folder, title: `${project.name} · Bot`, sessionId: input.sessionId, resume },
            (terminalId) => deps.projects.setBot(project.id, { sessionId: input.sessionId, terminalId }),
          );
        }

        for (const group of deps.groups.list()) {
          if (group.projectId !== project.id) continue;
          if (group.hubSessionId === input.sessionId) {
            return await launched(
              { role: 'hub', cwd: group.hubCwd, title: hubName(group.name), sessionId: input.sessionId, resume },
              (terminalId) => deps.groups.setHubTerminal(group.id, terminalId),
            );
          }
          const role = group.sessionRoles[input.sessionId];
          if (role !== undefined) {
            if (input.cwd === null || input.cwd === '') return fail(NO_CWD_MESSAGE);
            return await launched(
              {
                role,
                cwd: input.cwd,
                title: sessionName(group.name, displayOf(group, input.sessionId, role)),
                sessionId: input.sessionId,
                resume,
              },
              (terminalId) => deps.groups.setSessionTerminal(group.id, input.sessionId, terminalId),
            );
          }
        }
        return fail(NO_SESSION_MESSAGE);
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error));
      }
    },
  };
}
