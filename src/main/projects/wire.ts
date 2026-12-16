/**
 * `ProjectServiceDeps` 의 실제 구현: 파일·git·Orca·pi 를 서비스에 연결한다.
 * 순서와 검증은 `service.ts` 에 있고 여기에는 판단이 없다(단위 테스트는 service.test.ts 가 가짜로 한다).
 * 세션 시작은 역할별 도구 설정을 `pi/launch.ts` 에 맡긴다 — 질의자도 같은 경로로 뜬다.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm, rmdir, stat } from 'node:fs/promises';
import type { OrcaProject, OrcaSnapshot } from '../../shared/contract/orca.ts';
import type { SessionFileInfo } from '../../shared/contract/pi.ts';
import type { OrcaService } from '../orca/index.ts';
import { firstVisibleRepoId } from '../orca/types.ts';
import { launchRoleSession } from '../pi/launch.ts';
import { dataDir, defaultProjectFolder } from '../paths.ts';
import type { GroupStore } from '../state/groups.ts';
import { normalizeRepoPath, repoPathKey, type ProjectStore } from '../state/projects.ts';
import type { SettingsStore } from '../state/store.ts';
import { usedRepoPathsOf, type OrcaRepoRef, type ProjectServiceDeps } from './service.ts';
import { runRepoItems } from './repos.ts';
import type { KnowledgeManager } from './knowledge.ts';

const GIT_TIMEOUT_MS = 15_000;

/** Orca 저장소 id → 그 저장소의 경로. 프로젝트 목록(`repoIds`)에서 찾고, 없으면 null. */
export function repoPathOfRepoId(snapshot: Pick<OrcaSnapshot, 'projects'>, repoId: string): string | null {
  const project = snapshot.projects.find((candidate) => candidate.repoIds?.includes(repoId) === true);
  return project === undefined ? null : project.path;
}

/**
 * Orca 프로젝트 목록에서 경로가 같은 프로젝트의 저장소 id. 숨기지 않은 첫 저장소를 쓴다(UX-14: 숨긴 저장소와 보이는 저장소를
 * 함께 가진 프로젝트의 `repoIds[0]` 가 숨긴 저장소일 수 있다). 경로가 같은 프로젝트가 없으면 null.
 */
export function repoIdOfPath(projects: readonly OrcaProject[], path: string): string | null {
  const key = repoPathKey(normalizeRepoPath(path));
  const project = projects.find((candidate) => repoPathKey(normalizeRepoPath(candidate.path)) === key);
  return project === undefined ? null : (firstVisibleRepoId(project) ?? null);
}

/** 서비스가 경로로 저장소를 찾을 때 쓰는 Orca 저장소 목록. 저장소 id 는 숨기지 않은 첫 저장소다(UX-14). */
export function orcaRepoRefs(projects: readonly OrcaProject[]): OrcaRepoRef[] {
  return projects.map((project) => ({ path: project.path, repoId: firstVisibleRepoId(project) ?? null }));
}

/** 폴더를 만든다. 이미 있었는지 알려 줘서 실패했을 때 우리가 만든 것만 되돌리게 한다. */
export async function ensureFolderOnDisk(path: string): Promise<{ existed: boolean }> {
  const existed = await stat(path).then((info) => info.isDirectory(), () => false);
  await mkdir(path, { recursive: true });
  return { existed };
}

/** 비어 있지 않으면 rmdir 이 실패한다 — 그때는 건드리지 않는다. */
export async function removeFolderIfEmptyOnDisk(path: string): Promise<void> {
  await rmdir(path).catch(() => undefined);
}

/** 폴더를 통째로 지운다(없으면 성공). */
export async function removeFolderOnDisk(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

export type ProjectWireInput = {
  projects: ProjectStore;
  groups: GroupStore;
  settings: SettingsStore;
  orca: OrcaService;
  files(): SessionFileInfo[];
  cliPath(): string;
  guardExtension: string | null;
  knowledge?: KnowledgeManager;
  ensureModel?: () => void;
};

export function projectServiceDeps(input: ProjectWireInput): ProjectServiceDeps {
  const { projects, groups, settings, orca } = input;
  return {
    projects,
    orcaReachable: () => orca.get().reachable,
    orcaRepos: () => orcaRepoRefs(orca.get().projects),
    async listFolderNames() {
      try {
        const entries = await readdir(defaultProjectFolder(''), { withFileTypes: true });
        return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
      } catch {
        return [];
      }
    },
    async isFolderEmpty(path) {
      try {
        const info = await stat(path);
        if (!info.isDirectory()) return false;
        return (await readdir(path)).length === 0;
      } catch {
        return true;
      }
    },
    gitTopLevel: (path) =>
      new Promise((resolve) => {
        execFile('git', ['-C', path, 'rev-parse', '--show-toplevel'], { timeout: GIT_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
          resolve(error === null && stdout.trim() !== '' ? stdout.trim() : null);
        });
      }),
    ensureFolder: ensureFolderOnDisk,
    removeFolderIfEmpty: removeFolderIfEmptyOnDisk,
    removeFolder: removeFolderOnDisk,
    runRepoItems: (items, options) => runRepoItems(items, options),
    registerFolder: (path) => orca.registerFolder(path),
    hideRepo: (repoId) => orca.hideRepo(repoId),
    usedRepoPaths(project) {
      const snapshot = orca.get();
      const worktreeRepo = new Map(snapshot.worktrees.map((worktree) => [worktree.id, worktree.repoId] as const));
      return usedRepoPathsOf(project, groups.list(), (worktreeId) => {
        const repoId = worktreeRepo.get(worktreeId);
        return repoId === undefined ? null : repoPathOfRepoId(snapshot, repoId);
      });
    },
    launch: (req) =>
      launchRoleSession(
        { dataDir: dataDir(), roleModels: settings.get().roleModels, guardExtension: input.guardExtension, createTerminal: (terminal) => orca.createTerminal(terminal) },
        req,
      ),
    closeTerminal: (terminalId) => orca.closeTerminal(terminalId),
    sessionFileExists: (sessionId) => input.files().some((file) => file.sessionId === sessionId),
    cliPath: input.cliPath,
    now: () => Date.now(),
    newSessionId: () => randomUUID(),
    ...(input.knowledge === undefined ? {} : { knowledge: input.knowledge }),
    ...(input.ensureModel === undefined ? {} : { ensureModel: input.ensureModel }),
  };
}
