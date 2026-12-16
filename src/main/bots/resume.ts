/**
 * 앱이 기록한 봇·허브·역할 세션을 같은 `--session-id` 로 다시 띄운다(Q-A6, 결정 35).
 * 사용자가 직접 띄운 pi 는 여기로 오지 않는다 — 기록에 없는 세션이기 때문이다(Q-A16).
 * 새 터미널 id 는 해당 레코드(봇·허브·세션)에 저장해 다음 전달이 그 터미널로 가게 한다.
 */
import { botSessionName, hubName, sessionName } from '../../shared/bots/names.ts';
import { SESSION_ROLE_LABELS, type SessionRole } from '../../shared/contract/bots.ts';
import type { OrcaRunResult } from '../orca/cli.ts';
import { groupScope, projectScope } from '../pi/launch.ts';
import type { LaunchRequest } from '../pi/launch.ts';
import { rootDir } from '../paths.ts';
import type { GroupRecord, GroupStore } from '../state/groups.ts';
import type { ProjectStore } from '../state/projects.ts';
import { NO_CWD_MESSAGE, NO_SESSION_MESSAGE } from './messages.ts';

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
  projects: Pick<ProjectStore, 'get' | 'setBot' | 'setQuerySession' | 'setKnowledge'>;
  groups: Pick<GroupStore, 'list' | 'setHubTerminal' | 'setSessionTerminal'>;
  launch(req: LaunchRequest): Promise<OrcaRunResult<{ sessionId: string; terminalId: string }>>;
  /** 이미 다른 경로가 재개해 둔 터미널에는 새로 띄우지 않고 프롬프트만 보낸다(검토 04d M-3). */
  sendPrompt(terminalId: string, text: string): Promise<OrcaRunResult<void>>;
};

const fail = (error: string): OrcaRunResult<{ terminalId: string }> => ({ ok: false, error });

/** 세션 표시 이름: 저장한 이름 → 역할 이름 → 세션 id. */
function displayOf(group: GroupRecord, sessionId: string, role: SessionRole): string {
  const stored = group.sessionNames[sessionId];
  return stored !== undefined && stored !== '' ? stored : SESSION_ROLE_LABELS[role];
}

export function createRoleResumer(deps: RoleResumerDeps): RoleResumer {
  /** 기록된 이 세션의 터미널. 봇은 프로젝트, 허브·역할 세션은 그룹 레코드에 있다. 모르면 null. */
  const recordedTerminal = (projectId: string, sessionId: string): string | null => {
    const project = deps.projects.get(projectId);
    if (project === null) return null;
    if (project.botSessionId === sessionId) return project.botTerminalId ?? null;
    if (project.knowledgeSessionId === sessionId) return project.knowledgeTerminalId ?? null;
    const querier = project.querySessions[sessionId];
    if (querier !== undefined) return querier.terminalId;
    for (const group of deps.groups.list()) {
      if (group.projectId !== projectId) continue;
      if (group.hubSessionId === sessionId) return group.hubTerminalId ?? null;
      const terminal = group.sessionTerminals?.[sessionId];
      if (terminal !== undefined) return terminal;
    }
    return null;
  };

  // 같은 세션을 동시에 두 번 띄우면 같은 --session-id 로 pi 가 둘 떠 JSONL 이 섞인다. 세션마다 한 줄로 세운다.
  const tails = new Map<string, Promise<unknown>>();
  const serial = <T,>(key: string, task: () => Promise<T>): Promise<T> => {
    const run = (tails.get(key) ?? Promise.resolve()).then(task, task);
    const tail = run.catch(() => undefined);
    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return run;
  };

  const launched = async (
    req: LaunchRequest,
    remember: (terminalId: string) => Promise<void>,
  ): Promise<OrcaRunResult<{ terminalId: string }>> => {
    const result = await deps.launch(req);
    if (!result.ok) return result;
    await remember(result.result.terminalId);
    return { ok: true, result: { terminalId: result.result.terminalId } };
  };

  const resumeNow = async (input: ResumeInput): Promise<OrcaRunResult<{ terminalId: string }>> => {
    try {
      const project = deps.projects.get(input.projectId);
      if (project === null) return fail(NO_SESSION_MESSAGE);
      const resume = { prompt: input.prompt };

      if (project.botSessionId === input.sessionId) {
        return await launched(
          { role: 'bot', cwd: rootDir(project.folder), scope: projectScope(project.folder), title: `${project.name} · Bot`, sessionId: input.sessionId, resume },
          (terminalId) => deps.projects.setBot(project.id, { sessionId: input.sessionId, terminalId }),
        );
      }

      if (project.knowledgeSessionId === input.sessionId) {
        return await launched(
          {
            role: 'knowledge',
            cwd: rootDir(project.folder),
            scope: projectScope(project.folder),
            title: botSessionName(SESSION_ROLE_LABELS.knowledge),
            sessionId: input.sessionId,
            resume,
          },
          (terminalId) => deps.projects.setKnowledge(project.id, { sessionId: input.sessionId, terminalId }),
        );
      }

      const querier = project.querySessions[input.sessionId];
      if (querier !== undefined) {
        return await launched(
          { role: 'querier', cwd: rootDir(project.folder), scope: projectScope(project.folder), title: botSessionName(querier.name), sessionId: input.sessionId, resume },
          (terminalId) => deps.projects.setQuerySession(project.id, input.sessionId, { name: querier.name, terminalId }),
        );
      }

      for (const group of deps.groups.list()) {
        if (group.projectId !== project.id) continue;
        if (group.hubSessionId === input.sessionId) {
          return await launched(
            { role: 'hub', cwd: group.hubCwd, scope: groupScope(project.folder, group.hubCwd), title: hubName(group.name), sessionId: input.sessionId, resume },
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
              scope: groupScope(project.folder, group.hubCwd),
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
  };

  return {
    resume(input) {
      // 줄을 서기 전의 터미널을 기억한다. 기다리는 사이 앞선 호출이 터미널을 새로 기록했다면 그 세션은 이미 떠 있다.
      const before = recordedTerminal(input.projectId, input.sessionId);
      return serial(`${input.projectId}:${input.sessionId}`, async () => {
        const now = recordedTerminal(input.projectId, input.sessionId);
        if (now !== null && now !== before) {
          const sent = await deps.sendPrompt(now, input.prompt);
          return sent.ok ? { ok: true, result: { terminalId: now } } : sent;
        }
        return resumeNow(input);
      });
    },
  };
}
