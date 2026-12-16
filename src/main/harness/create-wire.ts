/**
 * `create-group`·`create-session` 실행에 필요한 실제 연결(파일·Orca·pi). 순서와 판정은 `create-commands.ts` 에 있고
 * 여기에는 판단이 없다(단위 테스트는 create-commands.test.ts 가 가짜 deps 로 한다).
 */
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { addWikiWriter, appendGroupEvent, groupReflectionInfo } from '../../../packages/harness/src/wiki/store.ts';
import { artifactDirOf } from './artifact-paths.ts';
import type { HarnessSnapshot } from '../../shared/contract/harness.ts';
import type { OrcaService } from '../orca/index.ts';
import type { KnowledgeManager } from '../projects/knowledge.ts';
import { removeGroupWorktree } from '../projects/worktree-remove.ts';
import { launchRoleSession } from '../pi/launch.ts';
import { dataDir, wikiDir } from '../paths.ts';
import { ensureFolderOnDisk, removeFolderIfEmptyOnDisk, repoIdOfPath, repoPathOfRepoId } from '../projects/wire.ts';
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
  orca: OrcaService;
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

/** Orca 에서 이 경로의 저장소 id 를 찾는다. 없으면 등록하고 다시 찾는다. */
async function resolveRepoId(orca: OrcaService, path: string): Promise<{ ok: true; result: string } | { ok: false; error: string }> {
  const known = repoIdOfPath(orca.get().projects, path);
  if (known !== null) return { ok: true, result: known };
  const added = await orca.addProject(path);
  if (!added.ok) return { ok: false, error: added.error };
  const registered = repoIdOfPath(added.result, path);
  return registered === null ? { ok: false, error: '저장소를 Orca에서 찾을 수 없습니다' } : { ok: true, result: registered };
}

export function createExecDeps(input: CreateWireInput): CreateExecDeps {
  const { projects, groups, settings, orca } = input;
  return {
    projects,
    groups,
    ensureFolder: ensureFolderOnDisk,
    removeFolderIfEmpty: removeFolderIfEmptyOnDisk,
    registerFolder: (path) => orca.registerFolder(path),
    hideRepo: (repoId) => orca.hideRepo(repoId),
    resolveRepoId: (repo) => resolveRepoId(orca, repo.path),
    baseBranchOf(repoId) {
      const main = orca.get().worktrees.find((worktree) => worktree.repoId === repoId && worktree.isMainWorktree === true);
      const branch = main?.branch.replace(/^refs\/heads\//, '') ?? '';
      return branch === '' ? null : branch;
    },
    worktrees: () => orca.get().worktrees,
    repoPathOf: (repoId) => repoPathOfRepoId(orca.get(), repoId),
    createWorktree: (req) => orca.createWorktree(req),
    launch: (req) =>
      launchRoleSession({ dataDir: dataDir(), roleModels: settings.get().roleModels, guardExtension: input.guardExtension ?? null, createTerminal: (terminal) => orca.createTerminal(terminal) }, req),
    closeTerminal: (terminalId) => orca.closeTerminal(terminalId),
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
    removeWorktree: (groupId, worktreeId) => removeGroupWorktree({ groups, orca }, { groupId, worktreeId }),
    removeGroupRecord: input.removeGroupRecord ?? (async (groupId) => { await groups.remove(groupId); return { ok: true, error: null }; }),
  };
}

export function createCommandDeps(input: CreateWireInput): CreateCommandDeps {
  const { projects, groups, orca } = input;
  const exec = createExecDeps(input);
  return {
    ...exec,
    project: (projectId) => projects.get(projectId),
    group: (groupId) => groups.get(groupId),
    groupsOf: () => groups.list(),
    botProjectOf: (sessionId) => projects.list().find((project) => project.botSessionId === sessionId)?.id ?? null,
    worktrees: () => orca.get().worktrees,
    repoPathOf: (repoId) => repoPathOfRepoId(orca.get(), repoId),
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
