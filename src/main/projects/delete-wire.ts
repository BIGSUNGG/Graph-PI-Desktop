/**
 * `DeleteProjectDeps` 의 실제 구현: git·파일·상태 저장소에 연결한다.
 * 무엇을 지울지의 판단은 `delete.ts` 에 있고 여기에는 조회와 호출만 있다(단위 테스트는 delete.test.ts 가 가짜로 한다).
 */
import { readdir, rm } from 'node:fs/promises';
import type { HarnessRecord } from '../../shared/contract/harness.ts';
import type { HarnessSnapshot } from '../../shared/contract/harness.ts';
import type { WorktreeRow } from '../../shared/contract/worktrees.ts';
import type { SessionFileInfo } from '../../shared/contract/pi.ts';
import { failPendingCommands, PROJECT_DELETING_FAILURE } from '../harness/commands.ts';
import type { RunResult } from '../run-result.ts';
import type { TerminalManager } from '../terminal/manager.ts';
import type { WorktreeService } from '../worktree-service.ts';
import { git, gitFailure, worktreeChanges } from '../git/worktree-changes.ts';
import { dataDir } from '../paths.ts';
import { sessionsRoot } from '../pi/session-file.ts';
import type { GroupStore } from '../state/groups.ts';
import type { ProjectStore } from '../state/projects.ts';
import { repoPathKey } from '../state/projects.ts';
import { planProjectDelete } from './delete.ts';
import type { DeleteFacts, DeleteGroup, DeleteProjectDeps } from './delete.ts';

export type DeleteWireInput = {
  projects: ProjectStore;
  groups: GroupStore;
  worktrees: Pick<WorktreeService, 'get' | 'refresh' | 'removeWorktree'>;
  terminals: Pick<TerminalManager, 'close'>;
  files(): SessionFileInfo[];
  harness: {
    readSnapshot(groupId: string): Promise<HarnessSnapshot>;
    append(groupId: string, record: HarnessRecord): Promise<void>;
  };
};

function deleteGroupOf(group: ReturnType<GroupStore['list']>[number]): DeleteGroup {
  return {
    id: group.id,
    name: group.name,
    worktreeIds: group.worktreeIds,
    worktreeNames: group.worktreeNames,
    hubSessionId: group.hubSessionId,
    hubTerminalId: group.hubTerminalId,
    hubCwd: group.hubCwd,
    sessionRoles: group.sessionRoles,
    sessionTerminals: group.sessionTerminals,
  };
}

/** 폴더 안 항목 이름. 폴더가 없을 때(ENOENT·ENOTDIR)만 null 이고 권한·잠금 같은 오류는 던진다(검토 04c R-09). */
async function listDirOrNull(path: string): Promise<string[] | null> {
  try {
    return await readdir(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
}

const ok = (): RunResult<void> => ({ ok: true, result: undefined });
const failed = (error: string): RunResult<void> => ({ ok: false, error });

export function projectDeleteDeps(input: DeleteWireInput): DeleteProjectDeps {
  const { projects, groups, worktrees, terminals } = input;

  /** 지금 상태의 조회 결과. 워크트리 목록은 매번 새로 읽는다(미리보기와 집행 사이에 바뀔 수 있다, 결정 21). */
  async function gather(projectId: string): Promise<DeleteFacts | null> {
    const project = projects.get(projectId);
    if (project === null) return null;
    const snapshot = await worktrees.refresh();
    const mine = groups.list().filter((group) => group.projectId === project.id);
    const byId = new Map(snapshot.worktrees.map((worktree) => [worktree.id, worktree] as const));
    const linked: WorktreeRow[] = [];
    for (const group of mine) {
      for (const id of group.worktreeIds) {
        const row = byId.get(id);
        if (row !== undefined && row.isMainWorktree !== true && !linked.includes(row)) linked.push(row);
      }
    }
    const mainByRepo = new Map(snapshot.worktrees.filter((row) => row.isMainWorktree).map((row) => [row.repoId, row.path] as const));
    const repoPathOf = (repoId: string): string | null => mainByRepo.get(repoId) ?? repoId;

    const dirtyPaths = new Set<string>();
    // git 이 실패하면 "깨끗하다"로 읽지 않고 확인 불가로 남긴다(검토 04c R-01). 확인 불가는 강제로 지우지 않는다.
    const uncheckedPaths = new Map<string, string>();
    for (const row of linked) {
      // 폴더가 이미 없으면 미커밋 변경도 없다. 읽지 못한 경우는 없는 것으로 보지 않고 확인 불가로 남긴다(검토 04d M-4).
      const changes = await worktreeChanges(row.path);
      if (changes.kind === 'unchecked') uncheckedPaths.set(row.path, changes.reason);
      else if (changes.kind === 'dirty') dirtyPaths.add(row.path);
    }

    const unmerged: { repoPath: string; branch: string }[] = [];
    const repoPaths = new Map<string, string>();
    for (const row of linked) {
      const repoPath = repoPathOf(row.repoId);
      if (repoPath !== null) repoPaths.set(repoPathKey(repoPath), repoPath);
    }
    // 앞선 시도가 남긴 브랜치의 저장소도 병합 여부를 읽는다(검토 04d M-1).
    for (const carried of project.deleting?.branches ?? []) repoPaths.set(repoPathKey(carried.repoPath), carried.repoPath);
    const uncheckedRepos = new Map<string, string>();
    for (const repoPath of repoPaths.values()) {
      const listed = await git(['-C', repoPath, 'branch', '--no-merged', 'HEAD', '--format=%(refname:short)']);
      if (listed.code !== 0) {
        uncheckedRepos.set(repoPathKey(repoPath), gitFailure(listed));
        continue;
      }
      for (const line of listed.stdout.split(/\r?\n/)) {
        const branch = line.trim();
        if (branch !== '') unmerged.push({ repoPath, branch });
      }
    }

    return {
      project,
      groups: mine.map(deleteGroupOf),
      otherGroups: groups
        .list()
        .filter((group) => group.projectId !== project.id)
        .map((group) => ({ name: group.name, hubCwd: group.hubCwd })),
      worktrees: snapshot.worktrees,
      repoPathOf,
      sessionFiles: input.files().map((file) => ({ id: file.sessionId, filePath: file.filePath })),
      dirtyPaths,
      unmerged,
      uncheckedPaths,
      uncheckedRepos,
      sessionsRoot: sessionsRoot(),
      dataDir: dataDir(),
    };
  }

  return {
    getProject: (projectId) => projects.get(projectId),
    setDeleting: (projectId, deleting) => projects.setDeleting(projectId, deleting),
    async failPendingCommands(groupIds) {
      const at = new Date().toISOString();
      for (const groupId of groupIds) {
        const snapshot = await input.harness.readSnapshot(groupId);
        for (const record of failPendingCommands(snapshot.commands, PROJECT_DELETING_FAILURE, at)) await input.harness.append(groupId, record);
      }
    },
    async plan(project) {
      const facts = await gather(project.id);
      if (facts === null) throw new Error('프로젝트를 찾을 수 없습니다.');
      return planProjectDelete(facts);
    },
    now: () => new Date().toISOString(),

    closeTerminal: (terminalId) => {
      const closed = terminals.close(terminalId);
      return Promise.resolve(closed.ok ? closed : { ok: true, result: undefined });
    },
    removeWorktree: async (worktreeId, force) => {
      const row = worktrees.get().worktrees.find((worktree) => worktree.id === worktreeId);
      if (row === undefined) return ok();
      return worktrees.removeWorktree(row, { force });
    },
    async listWorktreeIds() {
      return { ok: true, result: worktrees.get().worktrees.map((worktree) => worktree.id) };
    },
    async deleteBranch(repoPath, branch, force) {
      // `-` 로 시작하는 이름은 git 옵션으로 읽힐 수 있다(검토 04c R-10). 브랜치 이름은 git 이 알려 준 값이지만 한 번 더 막는다.
      if (branch.startsWith('-')) return failed(`브랜치 이름이 올바르지 않습니다: ${branch}`);
      const ref = `refs/heads/${branch}`;
      const exists = await git(['-C', repoPath, 'rev-parse', '--verify', '--quiet', ref]);
      if (exists.code === 1) return ok();
      if (exists.code !== 0) return failed(gitFailure(exists));
      const removed = await git(['-C', repoPath, 'branch', force ? '-D' : '-d', '--', branch]);
      return removed.code === 0 ? ok() : failed(`git: ${removed.stderr.trim() || '브랜치를 지우지 못했습니다'}`);
    },
    async removePath(path) {
      try {
        await rm(path, { recursive: true, force: true });
        return ok();
      } catch (error) {
        return failed(error instanceof Error ? error.message : String(error));
      }
    },
    listDir: listDirOrNull,
    removeGroup: (groupId) => groups.remove(groupId),
    removeProject: (projectId) => projects.remove(projectId),
  };
}
