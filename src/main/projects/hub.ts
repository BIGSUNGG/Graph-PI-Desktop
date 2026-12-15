/**
 * 프로젝트 그룹 허브 재시작(결정 43).
 *
 * 펌프가 `planHub` 로 "허브가 없다"고 판정했을 때만 부른다. 봇(`ensureBot`)과 같은 규칙이다:
 * 기록된 허브 세션 id 로만 판정하고(결정 35), 세션 파일이 있으면 같은 세션을 이어 시작하고(처음 프롬프트를 다시 넣지 않는다),
 * 없으면 같은 id 로 새로 시작한다. 삭제 중인 프로젝트·Orca 연결 없음은 건너뛴다.
 */
import { hubName } from '../../shared/bots/names.ts';
import type { PresetKind } from '../../shared/contract/app.ts';
import { hubFirstPrompt, hubSystemPrompt } from '../preset.ts';
import { groupScope } from '../pi/launch.ts';
import type { GroupRecord, GroupStore } from '../state/groups.ts';
import type { ProjectStore } from '../state/projects.ts';
import type { ProjectServiceDeps } from './service.ts';
import type { OrcaWorktree } from '../../shared/contract/orca.ts';

export const HUB_RESUME_PROMPT = '허브를 다시 시작했다. 이어서 사용자의 지시와 세션의 보고를 기다려라.';

/** 옛 그룹 기록에 프리셋이 없을 때의 값(`ipc.ts` 의 `HUB_FALLBACK_PRESET` 과 같다). */
const FALLBACK_PRESET: PresetKind = 'manual';

export type ProjectHubDeps = Pick<
  ProjectServiceDeps,
  'orcaReachable' | 'launch' | 'closeTerminal' | 'sessionFileExists' | 'cliPath' | 'newSessionId'
> & {
  projects: Pick<ProjectStore, 'get'>;
  groups: Pick<GroupStore, 'get' | 'setHubSession' | 'setHubTerminal'>;
  worktrees?(): readonly OrcaWorktree[];
  repoPathOf?(repoId: string): string | null;
};

export type ProjectHub = {
  /** 프로젝트 그룹의 허브를 다시 띄운다. 프로젝트 그룹이 아니거나 삭제 중이면 아무것도 하지 않는다. */
  relaunch(groupId: string): Promise<void>;
};

export function createProjectHub(deps: ProjectHubDeps): ProjectHub {
  const isGone = (group: GroupRecord): boolean => {
    if (group.projectId === null) return true;
    const project = deps.projects.get(group.projectId);
    return project === null || project.deleting !== null;
  };

  return {
    async relaunch(groupId) {
      const group = deps.groups.get(groupId);
      if (group === null || isGone(group) || !deps.orcaReachable()) return;
      const project = deps.projects.get(group.projectId ?? '');
      if (project === null) return;

      const recorded = group.hubSessionId;
      const sessionId = recorded ?? deps.newSessionId();
      if (recorded === null) await deps.groups.setHubSession(group.id, sessionId);
      if (group.hubTerminalId !== null) await deps.closeTerminal(group.hubTerminalId).catch(() => undefined);

      const context = (id: string) => {
        const target = group.preset === 'merge' && group.mergeTarget != null ? deps.groups.get(group.mergeTarget.groupId) : null;
        const rows = deps.worktrees?.() ?? [];
        const worktrees =
          target === null
            ? []
            : target.worktreeIds.flatMap((worktreeId) => {
                const row = rows.find((candidate) => candidate.id === worktreeId);
                if (row === undefined) return [];
                const repo = deps.repoPathOf?.(row.repoId) ?? row.repoId;
                return [{ repo, branch: row.branch.replace(/^refs\/heads\//, '') }];
              });
        return {
          groupId: group.id,
          groupName: group.name,
          groupCwd: group.hubCwd,
          cliPath: deps.cliPath(),
          preset: group.preset ?? FALLBACK_PRESET,
          firstPrompt: group.firstPrompt ?? '',
          mergeTarget:
            target === null ? null : { groupId: target.id, name: target.name, worktrees },
          project: {
            projectId: project.id,
            projectName: project.name,
            hubSessionId: id,
            repos: project.repos.map((repo) => repo.path),
          },
        };
      };
      const resume = recorded !== null && deps.sessionFileExists(recorded);
      const launched = await deps.launch({
        role: 'hub',
        cwd: group.hubCwd,
        scope: groupScope(project.folder, group.hubCwd),
        title: hubName(group.name),
        sessionId,
        systemPrompt: (id) => hubSystemPrompt(context(id)),
        firstPrompt: (id) => hubFirstPrompt(context(id)),
        ...(resume ? { resume: { prompt: HUB_RESUME_PROMPT } } : {}),
      });
      if (!launched.ok) {
        // 위에서 옛 터미널을 닫았으므로 기록에 닫힌 터미널 id 를 남기지 않는다(다음 시도는 세션 id 로 판정한다, 검토 04g F5).
        if (group.hubTerminalId !== null) await deps.groups.setHubTerminal(group.id, null);
        return;
      }

      // 띄우는 동안 그룹이 지워졌거나 프로젝트 삭제가 시작됐으면 방금 띄운 허브를 거두고 기록하지 않는다.
      const current = deps.groups.get(group.id);
      if (current === null || isGone(current)) {
        await deps.closeTerminal(launched.result.terminalId).catch(() => undefined);
        return;
      }
      await deps.groups.setHubTerminal(group.id, launched.result.terminalId);
    },
  };
}
