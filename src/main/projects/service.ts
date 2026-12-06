/**
 * 프로젝트 수명: 만들기·편집·봇 시작과 재시작(결정 9·10·11, 설계 `projects-and-bots.md` §모듈별 변경 `projects/service.ts`).
 *
 * Orca·파일·git·pi 는 모두 `ProjectServiceDeps` 로 받는다. `ipc.ts` 는 이미 채널이 많아 긴 순서를 더 얹지 않고,
 * 순서(폴더 등록 → 레코드 → 봇 시작)와 실패 처리를 주입한 가짜로 테스트하기 위해서다(검토 H8).
 * 모든 실패는 throw 가 아니라 결과 객체다(IPC 계약).
 */
import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { slugify } from '../../shared/slug.ts';
import type {
  Project,
  ProjectCheckRepoRequest,
  ProjectCheckRepoResult,
  ProjectCreateRequest,
  ProjectCreateResult,
  ProjectRepo,
  ProjectRepoUsageResult,
  ProjectUpdateRequest,
} from '../../shared/contract/bots.ts';
import type { MutationResult } from '../../shared/contract/index.ts';
import type { PiSession } from '../../shared/contract/pi.ts';
import type { OrcaRunResult } from '../orca/cli.ts';
import { planHub } from '../pi/hub.ts';
import type { LaunchRequest } from '../pi/launch.ts';
import { botFirstPrompt, botSystemPrompt } from '../preset.ts';
import type { GroupRecord } from '../state/groups.ts';
import {
  normalizeRepoPath,
  repoPathKey,
  takenFolderNames,
  validateProjectName,
  validateRepoAdd,
  validateRepoList,
  type ProjectStore,
} from '../state/projects.ts';

export const ORCA_REQUIRED_CREATE_MESSAGE = 'Orca 연결이 없어 만들 수 없습니다';
export const NOT_GIT_MESSAGE = 'git 저장소가 아닙니다.';
export const ORCA_REQUIRED_REPO_REMOVE_MESSAGE = 'Orca 연결이 없어 저장소를 제거할 수 없습니다';
export const ORCA_REQUIRED_REPO_USAGE_MESSAGE = 'Orca 연결이 없어 사용 중인 저장소를 확인할 수 없습니다';
export const PROJECT_DELETING_MESSAGE = '프로젝트를 삭제하는 중입니다.';
export const PROJECT_MISSING_MESSAGE = '프로젝트를 찾을 수 없습니다.';
export const BOT_RESUME_PROMPT = '봇을 다시 시작했다. 이어서 사용자의 요청을 기다려라.';

export const botStartError = (reason: string): string => `봇을 시작하지 못했습니다: ${reason}`;

/** Orca 에 등록된 저장소 하나. `repoId` 는 워크트리 생성의 `--repo` 선택자로 쓰는 값이다. */
export type OrcaRepoRef = { path: string; repoId: string | null };

export type ProjectServiceDeps = {
  projects: ProjectStore;
  /** 프로젝트 폴더의 부모(`<루트>/<슬러그>`, 결정 9). */
  workspaceRoot: string;
  orcaReachable(): boolean;
  orcaRepos(): OrcaRepoRef[];
  /** 작업 폴더 루트에 이미 있는 항목 이름. 루트가 없으면 빈 목록. 같은 이름의 폴더가 Orca 워크트리 폴더일 수 있다(검토 B3). */
  listFolderNames(): Promise<string[]>;
  /** `git -C <path> rev-parse --show-toplevel`. git 저장소가 아니면 null. */
  gitTopLevel(path: string): Promise<string | null>;
  /** 폴더를 만든다(이미 있으면 `existed`). */
  ensureFolder(path: string): Promise<{ existed: boolean }>;
  /** 우리가 방금 만든 빈 폴더를 되돌린다. 비어 있지 않으면 건드리지 않는다. */
  removeFolderIfEmpty(path: string): Promise<void>;
  registerFolder(path: string): Promise<OrcaRunResult<{ repoId: string }>>;
  /** 등록했던 폴더 작업공간을 숨긴다. 프로젝트 기록을 못 만든 뒤 되돌릴 때만 쓴다(검토 04c R-15). */
  hideRepo(repoId: string): Promise<OrcaRunResult<void>>;
  /** 이 프로젝트의 워크트리가 쓰는 저장소 경로(워크트리 하나에 항목 하나). 사용 중 저장소 제거를 막는 데 쓴다. */
  usedRepoPaths(project: Project): string[];
  launch(req: LaunchRequest): Promise<OrcaRunResult<{ sessionId: string; terminalId: string }>>;
  closeTerminal(terminalId: string): Promise<unknown>;
  sessionFileExists(sessionId: string): boolean;
  cliPath(): string;
  now(): number;
  newSessionId(): string;
};

export type ProjectService = {
  create(request: ProjectCreateRequest): Promise<ProjectCreateResult>;
  update(request: ProjectUpdateRequest): Promise<MutationResult>;
  /** 저장소를 하나 추가할 때의 즉시 검사(대화상자가 오류를 바로 보이게). 저장하지 않는다. */
  checkRepo(request: ProjectCheckRepoRequest): Promise<ProjectCheckRepoResult>;
  /** 프로젝트 저장소마다 워크트리가 몇 개 쓰는지(편집 대화상자가 `제거` 를 막는 근거). */
  repoUsage(projectId: string): Promise<ProjectRepoUsageResult>;
  restartBot(projectId: string): Promise<MutationResult>;
  /**
   * 봇이 없으면 띄운다(앱이 꺼졌다 켜져도 봇이 있어야 한다). 허브와 같은 판정(`planHub`)이라 1분 안에는 다시 시도하지 않는다.
   * 삭제 중인 프로젝트는 건너뛴다(검토 M7).
   */
  ensureBot(projectId: string, active: readonly PiSession[]): Promise<void>;
};

const fail = (error: string): MutationResult => ({ ok: false, error });

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 워크트리 id → 그 워크트리를 만든 저장소 경로(찾지 못하면 null). 그룹의 워크트리만 센다.
 * 저장소를 알 수 없는 워크트리는 어느 저장소를 쓰는지 모르므로 프로젝트의 모든 저장소를 쓰는 것으로 센다(결정 42, 결정 10·17 보호 우선).
 */
export function usedRepoPathsOf(
  project: Pick<Project, 'id' | 'repos'>,
  groups: readonly Pick<GroupRecord, 'projectId' | 'worktreeIds'>[],
  repoPathOfWorktree: (worktreeId: string) => string | null,
): string[] {
  const used: string[] = [];
  for (const group of groups) {
    if (group.projectId !== project.id) continue;
    for (const worktreeId of group.worktreeIds) {
      const path = repoPathOfWorktree(worktreeId);
      if (path === null) used.push(...project.repos.map((repo) => repo.path));
      else used.push(path);
    }
  }
  return used;
}

export function createProjectService(deps: ProjectServiceDeps): ProjectService {
  const { projects } = deps;
  /** 프로젝트별 마지막 봇 시작 시도(ISO). `planHub` 의 재시도 간격에 쓴다. */
  const attempts = new Map<string, string>();

  const orcaRepoIdOf = (path: string): string | null => {
    const key = repoPathKey(path);
    return deps.orcaRepos().find((repo) => repoPathKey(repo.path) === key)?.repoId ?? null;
  };

  /** 이미 있는 작업 폴더 이름: Orca 저장소 폴더 + 작업 폴더 루트에 있는 항목. `own` 은 이름 변경 때 자기 폴더를 뺀다. */
  const folderNamesFor = async (own?: Project): Promise<string[]> => {
    const fromOrca = deps.orcaRepos().map((repo) => basename(normalizeRepoPath(repo.path)));
    const names = [...fromOrca, ...(await deps.listFolderNames())];
    if (own === undefined) return names;
    const ownSlug = own.slug.toLowerCase();
    return names.filter((name) => name.toLowerCase() !== ownSlug);
  };

  /** 저장소 경로를 정규화하고 git 저장소 루트인지 확인한다. 오류 문구는 SPEC 상태·오류 표 그대로다. */
  const checkRepos = async (paths: readonly string[]): Promise<string | null> => {
    for (const path of paths) {
      const top = await deps.gitTopLevel(path);
      if (top === null || repoPathKey(top) !== repoPathKey(path)) return NOT_GIT_MESSAGE;
    }
    return null;
  };

  const toRepo = (path: string, previous: readonly ProjectRepo[]): ProjectRepo => {
    const key = repoPathKey(path);
    const kept = previous.find((repo) => repoPathKey(repo.path) === key);
    const normalized = normalizeRepoPath(path);
    return { path: normalized, orcaRepoId: kept?.orcaRepoId ?? orcaRepoIdOf(path) };
  };

  const isGone = (projectId: string): boolean => {
    const current = projects.get(projectId);
    return current === null || current.deleting !== null;
  };

  /**
   * 봇을 띄운다. 세션 id 는 시작 전에 저장한다 — 시작이 실패해도 계보에서 봇 세션을 제외하는 기준이 남고(검토 L5),
   * 다시 시도할 때 같은 id 를 쓴다. `resume` 이면 같은 `--session-id` 로 이어 시작한다.
   */
  const startBot = async (project: Project, resume: boolean): Promise<OrcaRunResult<{ sessionId: string; terminalId: string }>> => {
    attempts.set(project.id, new Date(deps.now()).toISOString());
    // 삭제가 시작됐으면 봇을 띄우지 않는다(검토 04c R-03). 삭제는 `deleting` 을 먼저 저장하고 시작하므로 여기서 읽는다.
    if (isGone(project.id)) return { ok: false, error: PROJECT_DELETING_MESSAGE };
    const sessionId = project.botSessionId ?? deps.newSessionId();
    if (project.botSessionId !== sessionId) await projects.setBot(project.id, { sessionId, terminalId: project.botTerminalId });
    const context = (id: string) => ({
      projectId: project.id,
      projectName: project.name,
      projectFolder: project.folder,
      repos: project.repos.map((repo) => repo.path),
      cliPath: deps.cliPath(),
      sessionId: id,
    });
    const request: LaunchRequest = {
      role: 'bot',
      cwd: project.folder,
      title: `${project.name} · Bot`,
      sessionId,
      systemPrompt: (id) => botSystemPrompt(context(id)),
      firstPrompt: (id) => botFirstPrompt(context(id)),
      ...(resume ? { resume: { prompt: BOT_RESUME_PROMPT } } : {}),
    };
    const launched = await deps.launch(request);
    if (!launched.ok) return launched;
    // 띄우는 동안 삭제가 시작됐으면 방금 띄운 봇을 닫고 기록하지 않는다.
    if (isGone(project.id)) {
      await deps.closeTerminal(launched.result.terminalId).catch(() => undefined);
      return { ok: false, error: PROJECT_DELETING_MESSAGE };
    }
    await projects.setBot(project.id, { sessionId: launched.result.sessionId, terminalId: launched.result.terminalId });
    return launched;
  };

  return {
    async create(request) {
      const failed = (error: string): ProjectCreateResult => ({ ok: false, projectId: null, error, botError: null });
      try {
        const name = request.name.trim();
        const all = projects.list();
        const nameError = validateProjectName(name, all, takenFolderNames(all, await folderNamesFor()));
        if (nameError !== null) return failed(nameError);
        const listError = validateRepoList(request.repos, [], 'create');
        if (listError !== null) return failed(listError);
        for (const path of request.repos) {
          const addError = validateRepoAdd(path, all);
          if (addError !== null) return failed(addError);
        }
        const gitError = await checkRepos(request.repos);
        if (gitError !== null) return failed(gitError);
        if (!deps.orcaReachable()) return failed(ORCA_REQUIRED_CREATE_MESSAGE);

        const slug = slugify(name);
        const folder = join(deps.workspaceRoot, slug);
        const { existed } = await deps.ensureFolder(folder);
        const registered = await deps.registerFolder(folder);
        if (!registered.ok) {
          if (!existed) await deps.removeFolderIfEmpty(folder);
          return failed(`프로젝트 폴더를 Orca에 등록하지 못했습니다: ${registered.error}`);
        }
        let project: Project;
        try {
          project = await projects.create({
            name,
            slug,
            folder,
            folderRepoId: registered.result.repoId,
            repos: request.repos.map((path) => toRepo(path, [])),
          });
        } catch (error) {
          // 프로젝트 기록을 못 만들면 방금 한 등록과 (우리가 만든) 폴더를 되돌린다. 다시 시도할 때 "같은 이름의 폴더" 로 막히지 않게 한다.
          await deps.hideRepo(registered.result.repoId).catch(() => undefined);
          if (!existed) await deps.removeFolderIfEmpty(folder).catch(() => undefined);
          throw error;
        }
        const started = await startBot(project, false);
        return { ok: true, projectId: project.id, error: null, botError: started.ok ? null : botStartError(started.error) };
      } catch (error) {
        return failed(errorText(error));
      }
    },

    async update(request) {
      try {
        const project = projects.get(request.projectId);
        if (project === null) return fail(PROJECT_MISSING_MESSAGE);
        if (project.deleting !== null) return fail(PROJECT_DELETING_MESSAGE);
        const name = request.name.trim();
        const all = projects.list();
        // 이름을 바꿔도 슬러그·폴더·봇 세션은 그대로다. 자기 폴더 이름은 겹침 검사에서 뺀다.
        const nameError = validateProjectName(name, all, takenFolderNames(all, await folderNamesFor(project), project.id), project.id);
        if (nameError !== null) return fail(nameError);
        // 저장소를 빼려면 워크트리가 그 저장소를 쓰는지 알아야 하고, 그 정보는 Orca 에서 온다(결정 42).
        const kept = new Set(request.repos.map((path) => repoPathKey(path)));
        const removing = project.repos.some((repo) => !kept.has(repoPathKey(repo.path)));
        if (removing && !deps.orcaReachable()) return fail(ORCA_REQUIRED_REPO_REMOVE_MESSAGE);
        const listError = validateRepoList(request.repos, deps.usedRepoPaths(project), 'edit');
        if (listError !== null) return fail(listError);
        const keptKeys = new Set(project.repos.map((repo) => repoPathKey(repo.path)));
        const added = request.repos.filter((path) => !keptKeys.has(repoPathKey(path)));
        for (const path of added) {
          const addError = validateRepoAdd(path, all);
          if (addError !== null) return fail(addError);
        }
        const gitError = await checkRepos(added);
        if (gitError !== null) return fail(gitError);
        await projects.update(project.id, { name, repos: request.repos.map((path) => toRepo(path, project.repos)) });
        return { ok: true, error: null };
      } catch (error) {
        return fail(errorText(error));
      }
    },

    async checkRepo(request) {
      try {
        const path = request.path.trim();
        const addError = validateRepoAdd(path, projects.list(), request.repos);
        if (addError !== null) return { ok: false, error: addError };
        const gitError = await checkRepos([path]);
        if (gitError !== null) return { ok: false, error: gitError };
        return { ok: true, path: normalizeRepoPath(path) };
      } catch (error) {
        return { ok: false, error: errorText(error) };
      }
    },

    async repoUsage(projectId) {
      try {
        const project = projects.get(projectId);
        if (project === null) return { ok: false, error: PROJECT_MISSING_MESSAGE };
        if (!deps.orcaReachable()) return { ok: false, error: ORCA_REQUIRED_REPO_USAGE_MESSAGE };
        const counts = new Map<string, number>();
        for (const path of deps.usedRepoPaths(project)) {
          const key = repoPathKey(path);
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        const used = project.repos
          .map((repo) => ({ path: repo.path, count: counts.get(repoPathKey(repo.path)) ?? 0 }))
          .filter((entry) => entry.count > 0);
        return { ok: true, used };
      } catch (error) {
        return { ok: false, error: errorText(error) };
      }
    },

    async restartBot(projectId) {
      try {
        const project = projects.get(projectId);
        if (project === null) return fail(PROJECT_MISSING_MESSAGE);
        // 삭제 중인 프로젝트의 봇은 되살리지 않는다(검토 M7).
        if (project.deleting !== null) return fail(PROJECT_DELETING_MESSAGE);
        if (project.botTerminalId !== null) await deps.closeTerminal(project.botTerminalId).catch(() => undefined);
        const resume = project.botSessionId !== null && deps.sessionFileExists(project.botSessionId);
        const started = await startBot(project, resume);
        return started.ok ? { ok: true, error: null } : fail(botStartError(started.error));
      } catch (error) {
        return fail(errorText(error));
      }
    },

    async ensureBot(projectId, active) {
      const project = projects.get(projectId);
      if (project === null || project.deleting !== null || !deps.orcaReachable()) return;
      const plan = planHub({
        hubCwd: project.folder,
        hubSessionId: project.botSessionId,
        hubTerminalId: project.botTerminalId,
        sessions: [...active],
        now: deps.now(),
        lastAttemptAt: attempts.get(projectId) ?? null,
        // 결정 35: 봇은 기록된 세션 id 로만 판정한다. 프로젝트 폴더에서 사용자가 직접 띄운 세션을 봇으로 채택하지 않는다.
        adoptByCwd: false,
      });
      if (plan.action === 'adopt') return;
      if (plan.action !== 'launch') return;
      if (project.botTerminalId !== null) await deps.closeTerminal(project.botTerminalId).catch(() => undefined);
      // restartBot 과 같다: 세션 파일이 있으면 같은 세션을 이어 시작한다. 새 시작이면 첫 프롬프트가 같은 세션에 다시 들어간다(검토 04e R-02).
      await startBot(project, project.botSessionId !== null && deps.sessionFileExists(project.botSessionId));
    },
  };
}

/** 실제 UUID 로 세션 id 를 정한다(`pi --session-id` 가 받는 형식, 설계 실측 7.C 2번). */
export const newBotSessionId = (): string => randomUUID();
