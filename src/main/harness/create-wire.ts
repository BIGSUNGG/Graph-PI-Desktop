/**
 * `create-group`·`create-session` 실행에 필요한 실제 연결(파일·터미널·pi). 순서와 판정은 `create-commands.ts` 에 있고
 * 여기에는 판단이 없다(단위 테스트는 create-commands.test.ts 가 가짜 deps 로 한다).
 */
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { addWikiWriter, appendGroupEvent, groupReflectionInfo } from '../../../packages/harness/src/wiki/store.ts';
import { artifactDirOf } from './artifact-paths.ts';
import type { HarnessSnapshot } from '../../shared/contract/harness.ts';
import type { KnowledgeManager } from '../projects/knowledge.ts';
import { removeGroupWorktree } from '../projects/worktree-remove.ts';
import { launchRoleSession } from '../pi/launch.ts';
import { dataDir, wikiDir } from '../paths.ts';
import { normalizeRepoPath, repoPathKey } from '../state/projects.ts';
import type { TerminalManager } from '../terminal/manager.ts';
import type { WorktreeService } from '../worktree-service.ts';
import { ensureFolderOnDisk, removeFolderIfEmptyOnDisk } from '../projects/wire.ts';
import type { GroupStore } from '../state/groups.ts';
import type { ProjectStore } from '../state/projects.ts';
import type { SettingsStore } from '../state/store.ts';
import {
  executeCreateGroup,
  executeCreateProjectQuery,
  executeCreateQuery,
  executeCreateSession,
  executeRemoveProjectQuery,
  executeRemoveQuery,
} from './create-commands.ts';
import type { CreateCommandDeps, CreateExecDeps } from './create-commands.ts';

export type CreateWireInput = {
  projects: ProjectStore;
  groups: GroupStore;
  settings: SettingsStore;
  worktrees: Pick<WorktreeService, 'get' | 'refresh' | 'createWorktree' | 'removeWorktree'>;
  terminals: Pick<TerminalManager, 'create' | 'close'>;
  cliPath(): string;
  readSnapshot(groupFolder: string | null, groupId: string): Promise<HarnessSnapshot>;
  /** 가드 확장 경로. 앱은 `wikiGuardPath()`, 앱 밖(시나리오)은 null 을 넘긴다(electron 없이 이 모듈을 불러오기 위해). */
  guardExtension?: string | null;
  /** 지식 관리자 세션을 띄울 때 임베딩 모델 다운로드를 시작한다. */
  ensureModel?: () => void;
  /** 프로젝트 전용 지식 관리자(reflect). */
  knowledge?: KnowledgeManager;
  /** 그룹 기록·터미널·폴더 정리. 앱은 groupEditor.remove 를 넘긴다. */
  removeGroupRecord?: (groupId: string) => Promise<{ ok: boolean; error: string | null }>;
};

export function createExecDeps(input: CreateWireInput): CreateExecDeps {
  const { projects, groups, settings, worktrees, terminals } = input;
  return {
    projects,
    groups,
    ensureFolder: ensureFolderOnDisk,
    removeFolderIfEmpty: removeFolderIfEmptyOnDisk,
    baseBranchOf(repoPath) {
      const key = repoPathKey(normalizeRepoPath(repoPath));
      const main = worktrees.get().worktrees.find((worktree) => repoPathKey(worktree.repoId) === key && worktree.isMainWorktree === true);
      const branch = main?.branch.replace(/^refs\/heads\//, '') ?? '';
      return branch === '' ? null : branch;
    },
    createWorktree: (req) =>
      worktrees.createWorktree({
        repoPath: req.repoPath,
        repoFolderName: req.repoFolderName,
        groupFolder: req.groupFolder,
        name: req.name,
        branch: req.branch,
        base: req.base,
      }),
    worktrees: () => worktrees.get().worktrees,
    repoPathOf: (repoId) => repoId,
    launch: (req) =>
      launchRoleSession(
        {
          dataDir: dataDir(),
          roleModels: settings.get().roleModels,
          guardExtension: input.guardExtension ?? null,
          createTerminal: async (terminal) => terminals.create(terminal),
        },
        req,
      ),
    closeTerminal: async (terminalId) => await terminals.close(terminalId),
    isOpen(projectId, groupId) {
      const project = projects.get(projectId);
      if (project === null || project.deleting !== null) return false;
      return groupId === null || groups.get(groupId) !== null;
    },
    cliPath: input.cliPath,
    newSessionId: () => randomUUID(),
    ensureModel: () => { input.ensureModel?.(); },
    addWikiWriter: (wikiDirPath, sessionId) => addWikiWriter(wikiDirPath, sessionId),
    appendGroupEvent: async (projectId, event) => {
      const project = projects.get(projectId);
      if (project === null) throw new Error(`프로젝트를 찾을 수 없습니다: ${projectId}`);
      await appendGroupEvent(wikiDir(project.folder), event);
    },
    artifactDir: (groupFolder, listItemId) => artifactDirOf(groupFolder, listItemId),
    scratchDir: () => join(dataDir(), 'scratch'),
    ...(input.knowledge === undefined ? {} : { knowledge: input.knowledge }),
    reflectionOf: async (projectId, groupId) => {
      const project = projects.get(projectId);
      if (project === null) return { state: 'none' as const, mergeGroupId: null };
      return groupReflectionInfo(wikiDir(project.folder), groupId);
    },
    removeWorktree: (groupId, worktreeId) => removeGroupWorktree({ groups, worktrees }, { groupId, worktreeId }),
    removeGroupRecord: input.removeGroupRecord ?? (async (groupId) => { await groups.remove(groupId); return { ok: true, error: null }; }),
  };
}

export function createCommandDeps(input: CreateWireInput): CreateCommandDeps {
  const { projects, groups, worktrees } = input;
  const exec = createExecDeps(input);
  return {
    ...exec,
    project: (projectId) => projects.get(projectId),
    group: (groupId) => groups.get(groupId),
    groupsOf: () => groups.list(),
    botProjectOf: (sessionId) => projects.list().find((project) => project.botSessionId === sessionId)?.id ?? null,
    worktrees: () => worktrees.get().worktrees,
    repoPathOf: (repoId) => repoId,
    routesOf: async (groupId) => {
      const group = groups.get(groupId);
      return group === null ? [] : (await input.readSnapshot(group.hubCwd, groupId)).routes;
    },
    createGroup: (project, plan) => executeCreateGroup(exec, project, plan),
    createSession: (group, project, plan) => executeCreateSession(exec, group, project, plan),
    createQuery: (group, project, plan) => executeCreateQuery(exec, group, project, plan),
    removeQuery: (group, target) => executeRemoveQuery(exec, group, target),
    createProjectQuery: (project, plan) => executeCreateProjectQuery(exec, project, plan),
    removeProjectQuery: (project, target) =>
      executeRemoveProjectQuery(
        exec,
        project,
        groups.list().filter((group) => group.projectId === project.id),
        target,
      ),
  };
}
