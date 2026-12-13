/**
 * 프로젝트 삭제(결정 16·21·22, 설계 `삭제·이동`). 되돌릴 수 없는 작업이라 세 겹으로 나눈다.
 * - `planProjectDelete`: 입력(프로젝트·그룹·Orca 워크트리·세션·git 조회 결과)만으로 지울 목록을 계산하는 순수 함수.
 * - `executeProjectDelete`: 계획을 순서대로 집행한다. Orca·파일·git 은 `DeleteExecDeps` 로 받는다.
 * - `deleteProject`: 삭제 중 표시 → 터미널 정지 → 목록 다시 계산·비교(결정 21) → 집행 → 기록 제거.
 * 지우는 대상은 앱이 만들거나 기록한 것뿐이다. 모든 경로는 고정된 루트 안인지 확인한 뒤에만 지운다.
 */
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { OrcaWorktree } from '../../shared/contract/orca.ts';
import type { PiSession } from '../../shared/contract/pi.ts';
import type { Project, ProjectDeletePreview, ProjectDeleteRequest, ProjectDeleteResult } from '../../shared/contract/bots.ts';
import type { OrcaRunResult } from '../orca/cli.ts';
import type { GroupRecord } from '../state/groups.ts';
import { repoPathKey } from '../state/projects.ts';
import { recordedSessionIds, recordedSessions } from './recorded.ts';

export const ORCA_REQUIRED_DELETE_MESSAGE = 'Orca 연결이 없어 삭제할 수 없습니다';
export const DELETE_NAME_MISMATCH_MESSAGE = '프로젝트 이름이 일치하지 않습니다.';
export const DELETE_CHANGED_MESSAGE = '삭제 대상이 바뀌었습니다. 새 목록을 확인하고 이름을 다시 입력하세요.';
export const DELETE_MISSING_MESSAGE = '프로젝트를 찾을 수 없습니다.';
export const DELETE_FAILED_PREFIX = '삭제하지 못했습니다: ';

/** 계획에 필요한 그룹 필드만. */
export type DeleteGroup = Pick<
  GroupRecord,
  'id' | 'name' | 'worktreeIds' | 'worktreeNames' | 'hubSessionId' | 'hubTerminalId' | 'hubCwd' | 'hubRepoId' | 'sessionRoles' | 'sessionTerminals'
>;

/** 계획을 세우는 데 필요한 조회 결과(이미 읽어 둔 값). */
export type DeleteFacts = {
  project: Project;
  /** 이 프로젝트에 속한 그룹. */
  groups: readonly DeleteGroup[];
  /** 이 프로젝트에 속하지 않은 그룹(다른 프로젝트). 그 그룹의 폴더가 이 프로젝트 폴더 안에 있으면(옛 그룹 이동이 남긴 기록) 지우지 않는다(결정 41). */
  otherGroups: readonly { name: string; hubCwd: string }[];
  /** `orca worktree list` 전체. */
  worktrees: readonly OrcaWorktree[];
  /** Orca repo id → 저장소 경로. 모르면 null. */
  repoPathOf: (repoId: string) => string | null;
  /** 세션 파일 목록(`SessionFileInfo` 를 `{ id, filePath }` 로 옮긴 것). */
  sessionFiles: readonly { id: string; filePath: string | null }[];
  /** `git status --porcelain` 이 비어 있지 않은 워크트리 경로. */
  dirtyPaths: ReadonlySet<string>;
  /** 저장소별로 본 체크아웃 HEAD 에 병합되지 않은 브랜치(`git branch --no-merged HEAD`). */
  unmerged: readonly { repoPath: string; branch: string }[];
  /** `git status` 가 실패해 미커밋 여부를 알 수 없는 워크트리 경로 → 사유(검토 04c R-01). 강제로 지우지 않는다. */
  uncheckedPaths: ReadonlyMap<string, string>;
  /** `git branch --no-merged` 가 실패한 저장소(`repoPathKey`) → 사유. 그 저장소의 브랜치는 병합 여부를 몰라 강제로 지우지 않는다. */
  uncheckedRepos: ReadonlyMap<string, string>;
  sessionsRoot: string;
  workspacesRoot: string;
  dataDir: string;
  /** 프로젝트 작업 폴더 바로 아래 항목 이름. 폴더가 없으면 null. 앱이 만들지 않은 항목을 남겨 둘 목록으로 가려내는 데 쓴다(결정 33). */
  projectFolderEntries: readonly string[] | null;
  /** 그룹 폴더(`hubCwd`) 바로 아래 항목 이름. 그룹 id 로 찾는다. 폴더가 없으면 null. */
  groupFolderEntries: Readonly<Record<string, readonly string[] | null>>;
};

/** `force: false` 는 미커밋 여부를 확인하지 못한 워크트리라 `--force` 없이 지운다(Orca 가 변경이 있으면 거부한다). */
export type PlannedWorktree = { id: string; name: string; branch: string; path: string; repoPath: string | null; force: boolean };

export type ProjectDeletePlan = {
  projectId: string;
  groupIds: string[];
  /** 멈출 터미널 핸들(봇·허브·역할 세션). */
  terminals: string[];
  /** 지울 워크트리(메인 워크트리 제외). */
  worktrees: PlannedWorktree[];
  /** 지울 브랜치. 본 체크아웃의 현재 브랜치는 넣지 않는다. `force: false` 는 병합 여부를 모르는 저장소라 `git branch -d` 로 지운다. */
  branches: { repoPath: string; branch: string; force: boolean }[];
  /** 지울 세션 파일(pi 세션 폴더 안인 것만). */
  sessionFiles: string[];
  /** pi 세션 폴더 밖이라 지우지 않은 경로. */
  rejectedSessionFiles: string[];
  /** 지울 상태 폴더(하네스 상태·시작 파일). 데이터 폴더 안인 것만. */
  stateDirs: string[];
  /** 앱이 만든 그룹 폴더와 그 작업공간 id. */
  groupFolders: { groupId: string; folder: string; repoId: string | null }[];
  /** 그룹 폴더가 프로젝트 폴더 밖이라 지우지 않은 경로. */
  rejectedFolders: string[];
  folderRepoId: string | null;
  /** 프로젝트 작업 폴더. 부모가 작업 폴더 루트가 아니면 null(지우지 않는다). */
  projectFolder: string | null;
  preview: ProjectDeletePreview;
};

/** 경로 비교 키. Windows 는 대소문자를 구분하지 않는다. */
function pathKey(path: string): string {
  const resolved = resolve(path);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** `child` 가 `root` 의 **안쪽**(root 자신 제외)인지. 상대 경로로 판정해 `..` 탈출을 막는다. */
export function isStrictlyInside(root: string, child: string): boolean {
  const rel = relative(pathKey(root), pathKey(child));
  // 안쪽이 아닌 경우: 같은 경로(''), 첫 조각이 `..`(바깥, 구분자는 / 와 \ 둘 다), 다른 드라이브(relative 가 절대 경로를 돌려줌).
  return rel !== '' && rel.split(/[\\/]/)[0] !== '..' && !isAbsolute(rel);
}

/**
 * 다른 그룹이 쓰는 폴더(결정 41): 이동한 그룹의 폴더는 옮기지 않아 옛 프로젝트 폴더 안에 남는다. 그 폴더를 담은 프로젝트 작업 폴더 직속 항목을 그룹 이름과 함께 돌려준다.
 * 한 항목을 여러 그룹이 쓰면 이름을 `, ` 로 잇는다. 폴더에 실제로 있는 항목만 센다.
 */
function otherGroupOwners(facts: DeleteFacts, folderOk: boolean): { path: string; group: string }[] {
  if (!folderOk) return [];
  const root = facts.project.folder;
  const entryPaths = new Map((facts.projectFolderEntries ?? []).map((name) => [pathKey(join(root, name)), join(root, name)] as const));
  const names = new Map<string, string[]>();
  for (const other of facts.otherGroups) {
    if (other.hubCwd === '' || !isStrictlyInside(root, other.hubCwd)) continue;
    const first = relative(resolve(root), resolve(other.hubCwd)).split(/[\\/]/)[0] ?? '';
    const path = entryPaths.get(pathKey(join(root, first)));
    if (path !== undefined) names.set(path, [...(names.get(path) ?? []), other.name]);
  }
  return [...names].map(([path, group]) => ({ path, group: group.join(', ') })).sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * 남겨 둘 항목(결정 33): 앱이 만든 것은 그룹 폴더뿐이다. 프로젝트 폴더의 그 밖의 항목과 그룹 폴더 안의 항목은 지우지 않는다.
 * 프로젝트 폴더를 지우지 않는 경우(`folderOk` 가 false)에는 그 폴더의 항목을 알리지 않는다 — 건드리지 않기 때문이다.
 */
function plannedKept(facts: DeleteFacts, groupFolders: ProjectDeletePlan['groupFolders'], folderOk: boolean): string[] {
  const kept: string[] = [];
  const groupFolderKeys = new Set(groupFolders.map((entry) => pathKey(entry.folder)));
  for (const entry of groupFolders) {
    for (const name of facts.groupFolderEntries[entry.groupId] ?? []) kept.push(join(entry.folder, name));
  }
  if (!folderOk) return kept;
  for (const name of facts.projectFolderEntries ?? []) {
    const path = join(facts.project.folder, name);
    if (!groupFolderKeys.has(pathKey(path))) kept.push(path);
  }
  return kept;
}

export function planProjectDelete(facts: DeleteFacts): ProjectDeletePlan {
  const { project, groups } = facts;
  const worktreeById = new Map(facts.worktrees.map((worktree) => [worktree.id, worktree] as const));

  // 본 체크아웃(메인 워크트리) 정보: 제외 항목과 "현재 브랜치는 지우지 않는다" 판정에 쓴다.
  const mainBranchOfRepo = new Map<string, string>();
  for (const worktree of facts.worktrees) {
    if (worktree.isMainWorktree !== true) continue;
    const repoPath = facts.repoPathOf(worktree.repoId);
    if (repoPath !== null) mainBranchOfRepo.set(repoPathKey(repoPath), worktree.branch);
  }
  const excluded: ProjectDeletePreview['excluded'] = [];
  for (const repo of project.repos) {
    const name = basename(repo.path);
    excluded.push({ kind: 'main-worktree', name });
    const branch = mainBranchOfRepo.get(repoPathKey(repo.path));
    if (branch !== undefined && branch !== '') excluded.push({ kind: 'main-branch', name: `${name} · ${branch}` });
  }

  // 지울 워크트리: 그룹이 가리키는 것 중 Orca 에 아직 있고 메인 워크트리가 아닌 것(이미 없는 것은 성공으로 센다).
  const worktrees: PlannedWorktree[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    for (const id of group.worktreeIds) {
      const row = worktreeById.get(id);
      if (row === undefined || row.isMainWorktree === true || seen.has(id)) continue;
      seen.add(id);
      worktrees.push({
        id,
        name: group.worktreeNames[id] ?? row.displayName,
        branch: row.branch,
        path: row.path,
        repoPath: facts.repoPathOf(row.repoId),
        force: !facts.uncheckedPaths.has(row.path),
      });
    }
  }

  // 지울 브랜치: 워크트리 브랜치(결정 16). 본 체크아웃의 현재 브랜치와 같은 이름은 건드리지 않는다.
  const branches: ProjectDeletePlan['branches'] = [];
  for (const worktree of worktrees) {
    if (worktree.branch === '' || worktree.repoPath === null) continue;
    if (mainBranchOfRepo.get(repoPathKey(worktree.repoPath)) === worktree.branch) continue;
    if (branches.some((b) => repoPathKey(b.repoPath) === repoPathKey(worktree.repoPath ?? '') && b.branch === worktree.branch)) continue;
    branches.push({ repoPath: worktree.repoPath, branch: worktree.branch, force: !facts.uncheckedRepos.has(repoPathKey(worktree.repoPath)) });
  }

  // 앞선 시도가 워크트리를 지우고 브랜치에서 멈췄으면 그 워크트리 행은 Orca 에 이미 없다. 기록해 둔 브랜치를 다시 계획한다(검토 04d M-1).
  // 기록은 파일이라 손으로 고쳐졌을 수 있으니 이 프로젝트의 저장소에 속한 것만 쓴다.
  const projectRepoKeys = new Set(project.repos.map((repo) => repoPathKey(repo.path)));
  for (const carried of project.deleting?.branches ?? []) {
    const key = repoPathKey(carried.repoPath);
    if (!projectRepoKeys.has(key) || carried.branch === '' || mainBranchOfRepo.get(key) === carried.branch) continue;
    if (branches.some((b) => repoPathKey(b.repoPath) === key && b.branch === carried.branch)) continue;
    branches.push({ repoPath: carried.repoPath, branch: carried.branch, force: carried.force });
  }

  const dirty = worktrees
    .filter((worktree) => facts.dirtyPaths.has(worktree.path))
    .map((worktree) => ({ name: worktree.name, branch: worktree.branch, path: worktree.path }));
  // 병합되지 않은 브랜치: 지울 브랜치 중 본 체크아웃 HEAD 에 병합되지 않은 것.
  const unmerged = branches
    .filter((b) => facts.unmerged.some((u) => repoPathKey(u.repoPath) === repoPathKey(b.repoPath) && u.branch === b.branch))
    .map((b) => ({ repo: basename(b.repoPath), branch: b.branch }));

  const unchecked: ProjectDeletePreview['unchecked'] = [
    ...worktrees
      .filter((worktree) => facts.uncheckedPaths.has(worktree.path))
      .map((worktree) => ({ kind: 'worktree' as const, name: worktree.name, path: worktree.path, reason: facts.uncheckedPaths.get(worktree.path) ?? '' })),
  ];
  const uncheckedRepoSeen = new Set<string>();
  for (const item of branches) {
    const key = repoPathKey(item.repoPath);
    const reason = facts.uncheckedRepos.get(key);
    if (reason === undefined || uncheckedRepoSeen.has(key)) continue;
    uncheckedRepoSeen.add(key);
    unchecked.push({ kind: 'branches', name: basename(item.repoPath), path: item.repoPath, reason });
  }

  // 앱이 기록한 세션만(결정 22): cwd 를 보지 않는다.
  const recorded = recordedSessions(project, groups, facts.sessionFiles);
  const sessionFiles: string[] = [];
  const rejectedSessionFiles: string[] = [];
  for (const session of recorded) {
    if (session.filePath === null) continue;
    if (isStrictlyInside(facts.sessionsRoot, session.filePath)) sessionFiles.push(session.filePath);
    else rejectedSessionFiles.push(session.filePath);
  }

  // 상태 폴더는 폴더 종류마다 정해진 루트 안인 것만 지운다(검토 04c R-08): `..` 가 든 id 가 다른 루트의 폴더를 가리키지 못한다.
  const projectsRoot = resolve(facts.dataDir, 'projects');
  const groupsRoot = resolve(facts.dataDir, 'groups');
  const launchRoot = resolve(facts.dataDir, 'launch');
  const stateCandidates: { root: string; dir: string }[] = [
    { root: projectsRoot, dir: resolve(projectsRoot, project.id) },
    ...groups.map((group) => ({ root: groupsRoot, dir: resolve(groupsRoot, group.id) })),
    ...[...recordedSessionIds(project, groups)].map((id) => ({ root: launchRoot, dir: resolve(launchRoot, id) })),
  ];
  const stateDirs = stateCandidates.filter((item) => isStrictlyInside(item.root, item.dir)).map((item) => item.dir);

  const terminals = new Set<string>();
  if (project.botTerminalId !== null) terminals.add(project.botTerminalId);
  // 프로젝트 봇이 만든 질의자도 끝낸다(질의자세션 2단계). 그룹 밖이라 그룹 기록에는 없다.
  for (const entry of Object.values(project.querySessions)) {
    if (entry.terminalId !== null) terminals.add(entry.terminalId);
  }
  for (const group of groups) {
    if (group.hubTerminalId !== null) terminals.add(group.hubTerminalId);
    for (const handle of Object.values(group.sessionTerminals)) terminals.add(handle);
  }

  const groupFolders: ProjectDeletePlan['groupFolders'] = [];
  const rejectedFolders: string[] = [];
  for (const group of groups) {
    if (group.hubCwd === '') continue;
    // 이동한 그룹의 폴더는 옛 프로젝트 폴더 안에 있다: 소유는 그룹을 따라간다(결정 41). 작업공간 루트 아래인 것만 앱이 만든 폴더로 본다.
    if (isStrictlyInside(facts.workspacesRoot, group.hubCwd)) groupFolders.push({ groupId: group.id, folder: group.hubCwd, repoId: group.hubRepoId });
    else rejectedFolders.push(group.hubCwd);
  }

  const folderOk = pathKey(dirname(resolve(project.folder))) === pathKey(facts.workspacesRoot) && isStrictlyInside(facts.workspacesRoot, project.folder);

  const kept = plannedKept(facts, groupFolders, folderOk);
  const keptOwners = otherGroupOwners(facts, folderOk);

  return {
    projectId: project.id,
    groupIds: groups.map((group) => group.id),
    terminals: [...terminals],
    worktrees,
    branches,
    sessionFiles,
    rejectedSessionFiles,
    stateDirs,
    groupFolders,
    rejectedFolders,
    folderRepoId: project.folderRepoId,
    projectFolder: folderOk ? project.folder : null,
    preview: {
      groups: groups.length,
      worktrees: worktrees.length,
      groupIds: groups.map((group) => group.id),
      worktreeIds: worktrees.map((worktree) => worktree.id),
      dirty,
      unmerged,
      excluded,
      unchecked,
      kept: [...kept].sort(),
      ...(keptOwners.length === 0 ? {} : { keptOwners }),
      // 정지 전에 센 값. 비교에서는 뺀다(멈춘 뒤 줄어든다).
      runningSessions: terminals.size,
      queriers: Object.keys(project.querySessions).length + groups.reduce((sum, group) => sum + Object.values(group.sessionRoles).filter((role) => role === 'querier').length, 0),
    },
  };
}

/** 멈춘 뒤 다시 계산한 목록이 처음 보여 준 목록과 같은가(결정 21). `runningSessions` 는 비교하지 않는다. */
export function samePreview(a: ProjectDeletePreview, b: ProjectDeletePreview): boolean {
  const list = (items: readonly string[]): string => JSON.stringify([...items].sort());
  return (
    list(a.groupIds) === list(b.groupIds) &&
    list(a.worktreeIds) === list(b.worktreeIds) &&
    list(a.dirty.map((item) => item.path)) === list(b.dirty.map((item) => item.path)) &&
    list(a.unmerged.map((item) => `${item.repo}|${item.branch}`)) === list(b.unmerged.map((item) => `${item.repo}|${item.branch}`)) &&
    list(a.unchecked.map((item) => `${item.kind}|${item.path}`)) === list(b.unchecked.map((item) => `${item.kind}|${item.path}`)) &&
    list(a.kept) === list(b.kept)
  );
}

/** 집행에 쓰는 바깥 세계. 없는 것을 지우는 호출은 성공으로 돌려주도록 구현한다(멱등). */
export type DeleteExecDeps = {
  closeTerminal(terminalId: string): Promise<OrcaRunResult<void>>;
  /** `orca worktree rm`. `force` 가 true 면 `--force`(미리보기에서 사용자가 확인한 미커밋 변경 포함). */
  removeWorktree(worktreeId: string, force: boolean): Promise<OrcaRunResult<void>>;
  /** 지금 Orca 에 남은 워크트리 id. 지우기가 실패했을 때 이미 없는지 확인한다. */
  listWorktreeIds(): Promise<OrcaRunResult<string[]>>;
  /** 브랜치가 없으면 성공. `force` 가 false 면 `git branch -d`(병합되지 않은 브랜치는 거부). */
  deleteBranch(repoPath: string, branch: string, force: boolean): Promise<OrcaRunResult<void>>;
  /** 파일·폴더를 지운다. 없으면 성공. */
  removePath(path: string): Promise<OrcaRunResult<void>>;
  /** 폴더 안 항목 이름. 폴더가 없으면 null. */
  listDir(path: string): Promise<string[] | null>;
  hideRepo(repoId: string): Promise<OrcaRunResult<void>>;
  removeGroup(groupId: string): Promise<void>;
  removeProject(projectId: string): Promise<void>;
};

/** `kept`: 집행 때 폴더를 다시 읽어 확인한, 지우지 않고 남긴 경로(결정 33). 성공이어도 있을 수 있다. */
export type ExecuteResult = { ok: boolean; errors: string[]; kept: string[] };

/** 계획을 순서대로 집행한다(설계 5~9단계). 모든 항목을 시도하고, 한 단계라도 실패하면 그룹·프로젝트 기록은 남긴다. */
export async function executeProjectDelete(deps: DeleteExecDeps, plan: ProjectDeletePlan): Promise<ExecuteResult> {
  const errors: string[] = [];
  const kept: string[] = [];
  const note = (label: string, result: OrcaRunResult<void>): void => {
    if (!result.ok) errors.push(`${label}: ${result.error}`);
  };

  // 5. 워크트리와 브랜치. 지우기가 실패해도 이미 없으면 성공이다.
  for (const worktree of plan.worktrees) {
    const removed = await deps.removeWorktree(worktree.id, worktree.force);
    if (removed.ok) continue;
    const left = await deps.listWorktreeIds();
    if (left.ok && !left.result.includes(worktree.id)) continue;
    errors.push(`워크트리 ${worktree.name}: ${removed.error}`);
  }
  // 워크트리를 못 지웠으면 거기서 멈춘다(검토 04c R-02): 그 워크트리를 쓰는 세션 파일·상태를 지우면 다시 시도해도 되살릴 수 없다.
  if (errors.length > 0) return { ok: false, errors, kept };
  for (const item of plan.branches) note(`브랜치 ${item.branch}`, await deps.deleteBranch(item.repoPath, item.branch, item.force));
  // 브랜치도 워크트리처럼 멈춘다(검토 04d M-1): 여기서 세션 파일·상태를 지우면 다시 시도해도 되살릴 수 없다. 브랜치 목록은 `deleting.branches` 에 남아 있다.
  if (errors.length > 0) return { ok: false, errors, kept };
  // 6. 세션 파일
  for (const file of plan.sessionFiles) note(`세션 파일 ${basename(file)}`, await deps.removePath(file));
  // 7. 상태 폴더
  for (const dir of plan.stateDirs) note(`상태 폴더 ${basename(dir)}`, await deps.removePath(dir));
  if (errors.length > 0) return { ok: false, errors, kept };

  // 8. 그룹 폴더(작업공간 숨김 → 폴더 삭제) → 그룹 기록. 폴더를 먼저 지워야 실패했을 때 다시 시도할 정보(기록)가 남는다.
  // 폴더를 지우기 직전에 다시 읽는다(결정 33): 앱이 만들지 않은 항목이 들어 있으면 폴더째 남긴다. 사용자 파일을 재귀 삭제로 지우지 않는다.
  const keptGroupFolders = new Set<string>();
  for (const folder of plan.groupFolders) {
    if (folder.repoId !== null) note(`작업공간 ${basename(folder.folder)}`, await hideMissingOk(deps, folder.repoId));
    const inside = await deps.listDir(folder.folder);
    if (inside !== null && inside.length > 0) {
      keptGroupFolders.add(pathKey(folder.folder));
      kept.push(...inside.map((name) => join(folder.folder, name)));
      continue;
    }
    note(`폴더 ${basename(folder.folder)}`, await deps.removePath(folder.folder));
  }
  if (errors.length > 0) return { ok: false, errors, kept };
  for (const groupId of plan.groupIds) await deps.removeGroup(groupId);

  if (plan.folderRepoId !== null) note('프로젝트 작업공간', await hideMissingOk(deps, plan.folderRepoId));
  if (plan.projectFolder !== null) {
    // 남은 항목이 있으면 프로젝트 폴더도 그대로 둔다. 남긴 항목은 실패가 아니라 결과로 알린다(결정 33).
    const left = await deps.listDir(plan.projectFolder);
    if (left !== null && left.length > 0) {
      for (const name of left) {
        const path = join(plan.projectFolder, name);
        if (!keptGroupFolders.has(pathKey(path))) kept.push(path);
      }
    } else if (left !== null) {
      note('프로젝트 폴더', await deps.removePath(plan.projectFolder));
    }
  }
  if (errors.length > 0) return { ok: false, errors, kept };

  // 9. 프로젝트 기록(마지막).
  await deps.removeProject(plan.projectId);
  return { ok: true, errors: [], kept: [...new Set(kept)].sort() };
}

/** `orca repo hide` 는 이미 숨겼거나 없는 저장소에도 부를 수 있다. `repo_not_found` 는 성공으로 본다. */
async function hideMissingOk(deps: DeleteExecDeps, repoId: string): Promise<OrcaRunResult<void>> {
  const hidden = await deps.hideRepo(repoId);
  if (!hidden.ok && hidden.error.includes('repo_not_found')) return { ok: true, result: undefined };
  return hidden;
}

export type DeleteProjectDeps = DeleteExecDeps & {
  orcaReachable(): boolean;
  getProject(projectId: string): Project | null;
  setDeleting(projectId: string, deleting: Project['deleting']): Promise<void>;
  /** 이 그룹들의 대기 중인 명령을 `프로젝트를 삭제하는 중입니다.` 로 실패 처리한다(검토 H6). */
  failPendingCommands(groupIds: readonly string[]): Promise<void>;
  /** 지금 상태로 계획을 세운다(조회 + `planProjectDelete`). */
  plan(project: Project): Promise<ProjectDeletePlan>;
  now(): string;
};

/** 삭제 미리보기. 삭제 중인 프로젝트도 다시 시도하려면 볼 수 있어야 한다. */
export async function previewProjectDelete(
  deps: Pick<DeleteProjectDeps, 'getProject' | 'plan'>,
  projectId: string,
): Promise<{ ok: true; preview: ProjectDeletePreview } | { ok: false; error: string }> {
  const project = deps.getProject(projectId);
  if (project === null) return { ok: false, error: DELETE_MISSING_MESSAGE };
  try {
    return { ok: true, preview: (await deps.plan(project)).preview };
  } catch (error) {
    // 폴더를 읽지 못하는 등 목록을 만들 수 없으면 던지지 않고 이유를 돌려준다(검토 04c R-09).
    return { ok: false, error: `삭제 목록을 만들지 못했습니다: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** 결정 21 의 순서: 삭제 중 표시 → 터미널 정지 → 목록 다시 계산·비교 → 집행. */
export async function deleteProject(deps: DeleteProjectDeps, request: ProjectDeleteRequest): Promise<ProjectDeleteResult> {
  const project = deps.getProject(request.projectId);
  if (project === null) return { ok: false, error: DELETE_MISSING_MESSAGE };
  if (request.confirmName !== project.name) return { ok: false, error: DELETE_NAME_MISMATCH_MESSAGE };
  if (!deps.orcaReachable()) return { ok: false, error: ORCA_REQUIRED_DELETE_MESSAGE };

  const startedAt = deps.now();
  // 앞선 시도가 남긴 브랜치 목록은 이어 간다(검토 04d M-1). 새 목록을 확인한 뒤에는 그 목록으로 덮어 쓴다.
  let branches = project.deleting?.branches;
  const deletingState = (lastError: string | null): NonNullable<Project['deleting']> => ({
    startedAt,
    lastError,
    ...(branches === undefined ? {} : { branches }),
  });
  await deps.setDeleting(project.id, deletingState(null));
  try {
    const before = await deps.plan(project);
    await deps.failPendingCommands(before.groupIds);
    // 터미널은 이미 닫혔을 수 있다. 닫기 실패는 삭제를 막지 않는다(없는 터미널을 닫는 호출이 오류일 수 있다).
    for (const terminalId of before.terminals) await deps.closeTerminal(terminalId);

    const after = await deps.plan(project);
    if (!samePreview(after.preview, request.confirmedPreview)) {
      // 아무것도 지우지 않았으니 이 시도 전의 상태로 되돌린다. 앞선 시도가 기록한 브랜치(`deleting.branches`)를 잃으면 그 브랜치가 조용히 남는다(검토 04e R-01).
      await deps.setDeleting(project.id, project.deleting);
      return { ok: false, changed: true, preview: after.preview, error: DELETE_CHANGED_MESSAGE };
    }

    branches = after.branches;
    await deps.setDeleting(project.id, deletingState(null));
    const result = await executeProjectDelete(deps, after);
    if (result.ok) {
      const keptKeys = new Set(result.kept.map(pathKey));
      const keptOwners = (after.preview.keptOwners ?? []).filter((owner) => keptKeys.has(pathKey(owner.path)));
      return { ok: true, error: null, kept: result.kept, ...(keptOwners.length === 0 ? {} : { keptOwners }) };
    }
    const error = `${DELETE_FAILED_PREFIX}${result.errors.join(' / ')}`;
    await deps.setDeleting(project.id, deletingState(error));
    return { ok: false, error };
  } catch (error) {
    const message = `${DELETE_FAILED_PREFIX}${error instanceof Error ? error.message : String(error)}`;
    await deps.setDeleting(project.id, deletingState(message));
    return { ok: false, error: message };
  }
}

/** `PiSession` 대신 필요한 필드만 쓰는 어댑터. */
export function sessionFilesOf(sessions: readonly Pick<PiSession, 'id' | 'filePath'>[]): { id: string; filePath: string | null }[] {
  return sessions.map((session) => ({ id: session.id, filePath: session.filePath }));
}
