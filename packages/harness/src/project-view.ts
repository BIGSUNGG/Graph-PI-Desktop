/**
 * `show --project <id>` 출력(ADR-0013, 검토 M13). 봇이 새 그룹 이름을 정하고 허브에 일을 시키려면
 * 프로젝트 저장소 경로·그룹·워크트리·명령 결과를 볼 수 있어야 한다.
 *
 * 프로젝트·그룹 정의는 앱이 쓰는 `projects.json`·`groups.json` 이다. 하네스는 이 파일을 읽기만 한다(앱이 유일한 작성자).
 * 두 파일이 없거나 형식이 다르면 상태 오류로 알린다 — 빈 결과로 보이면 봇이 그룹이 없다고 오해해 같은 그룹을 다시 만든다.
 */
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hubName } from '../../../src/shared/bots/names.ts';
import type { AgentCommandRecord, HarnessSnapshot } from '../../../src/shared/contract/harness.ts';
import { EMPTY_HARNESS_SNAPSHOT } from '../../../src/shared/contract/harness.ts';
import { stateFile } from './paths.ts';
import { createHarnessStore } from './store.ts';
import type { HarnessStore } from './store.ts';

export type ProjectViewCommand = {
  id: string;
  action: string;
  target: string;
  value: string | null;
  status: string;
  result: string | null;
};

export type ProjectViewGroup = {
  id: string;
  name: string;
  /** 방 이름 `<그룹>/허브`. */
  hubName: string;
  preset: string;
  hubCwd: string;
  worktrees: { id: string; path: string; branch: string | null }[];
  commands: ProjectViewCommand[];
};

export type ProjectView = {
  project: { id: string; name: string; folder: string; repos: string[]; botSessionId: string | null };
  groups: ProjectViewGroup[];
  /** 프로젝트 범위 기록(봇의 `create-group` 결과·메시지·질문). */
  snapshot: Awaited<ReturnType<HarnessStore['snapshot']>>;
};

export type ProjectViewResult = { ok: true; view: ProjectView } | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

async function readJson(
  file: string,
  label: string,
): Promise<{ ok: true; value: unknown } | { ok: false; error: string; missing: boolean }> {
  try {
    return { ok: true, value: JSON.parse(await readFile(file, 'utf8')) as unknown };
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    return { ok: false, missing, error: `${label}를 읽을 수 없습니다: ${file} (${error instanceof Error ? error.message : String(error)})` };
  }
}

/** 워크트리의 현재 브랜치. 폴더가 없거나 git 이 아니면 null(보고만 하고 실패시키지 않는다). */
function branchOf(path: string): string | null {
  try {
    const out = execFileSync('git', ['-C', path, 'branch', '--show-current'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out === '' ? null : out;
  } catch {
    return null;
  }
}

function commandView(record: AgentCommandRecord): ProjectViewCommand {
  return {
    id: record.id,
    action: record.action,
    target: record.target,
    value: record.value,
    status: record.status,
    result: record.result,
  };
}

export type FolderLookup = { ok: true; folder: string } | { ok: false; error: string };

/** `projects.json` 에서 `--project` id 의 프로젝트 폴더를 찾는다. 파일 오류와 없는 id 를 구분해 알린다. */
export async function projectFolderOf(dataDir: string, projectId: string): Promise<FolderLookup> {
  const projectsFile = join(dataDir, 'projects.json');
  const projectsRaw = await readJson(projectsFile, '프로젝트 정의');
  if (!projectsRaw.ok) return { ok: false, error: projectsRaw.error };
  const projectList = isRecord(projectsRaw.value) ? projectsRaw.value['projects'] : undefined;
  if (!Array.isArray(projectList)) return { ok: false, error: `프로젝트 정의 형식이 맞지 않습니다: ${projectsFile}` };
  const project = projectList.find((item): item is Record<string, unknown> => isRecord(item) && item['id'] === projectId);
  if (project === undefined) return { ok: false, error: `프로젝트를 찾을 수 없습니다: ${projectId}` };
  const folder = text(project['folder']);
  if (folder === null || folder === '') return { ok: false, error: `프로젝트 폴더가 없습니다: ${projectId}` };
  return { ok: true, folder };
}

/** `projects.json` 에서 `--project` id 의 git 저장소 경로 목록. 위키 앵커의 repoKey 계산에 쓴다. */
export async function projectReposOf(
  dataDir: string,
  projectId: string,
): Promise<{ ok: true; repos: string[] } | { ok: false; error: string }> {
  const projectsFile = join(dataDir, 'projects.json');
  const projectsRaw = await readJson(projectsFile, '프로젝트 정의');
  if (!projectsRaw.ok) return { ok: false, error: projectsRaw.error };
  const projectList = isRecord(projectsRaw.value) ? projectsRaw.value['projects'] : undefined;
  if (!Array.isArray(projectList)) return { ok: false, error: `프로젝트 정의 형식이 맞지 않습니다: ${projectsFile}` };
  const project = projectList.find((item): item is Record<string, unknown> => isRecord(item) && item['id'] === projectId);
  if (project === undefined) return { ok: false, error: `프로젝트를 찾을 수 없습니다: ${projectId}` };
  const repos = (Array.isArray(project['repos']) ? project['repos'] : [])
    .map((repo) => (isRecord(repo) ? text(repo['path']) : null))
    .filter((path): path is string => path !== null);
  return { ok: true, repos };
}

/** `groups.json` 에서 `--group` id 의 그룹 폴더(`hubCwd`)를 찾는다. */
export async function groupFolderOf(dataDir: string, groupId: string): Promise<FolderLookup> {
  const groupsFile = join(dataDir, 'groups.json');
  const groupsRaw = await readJson(groupsFile, '그룹 정의');
  if (!groupsRaw.ok) {
    if (groupsRaw.missing) return { ok: false, error: `그룹을 찾을 수 없습니다: ${groupId}` };
    return { ok: false, error: groupsRaw.error };
  }
  const groupList = isRecord(groupsRaw.value) ? groupsRaw.value['groups'] : undefined;
  if (!Array.isArray(groupList)) return { ok: false, error: `그룹 정의 형식이 맞지 않습니다: ${groupsFile}` };
  const group = groupList.find((item): item is Record<string, unknown> => isRecord(item) && item['id'] === groupId);
  if (group === undefined) return { ok: false, error: `그룹을 찾을 수 없습니다: ${groupId}` };
  const folder = text(group['hubCwd']);
  if (folder === null || folder === '') return { ok: false, error: `그룹을 찾을 수 없습니다: ${groupId}` };
  return { ok: true, folder };
}

/** 그룹이 속한 프로젝트의 폴더. 그룹·프로젝트를 찾지 못하면 null. */
export async function projectFolderOfGroup(dataDir: string, groupId: string): Promise<string | null> {
  const projectId = await projectIdOfGroup(dataDir, groupId);
  if (projectId === null) return null;
  const resolved = await projectFolderOf(dataDir, projectId);
  return resolved.ok ? resolved.folder : null;
}

export async function projectView(input: {
  dataDir: string;
  projectId: string;
  projectStore: HarnessStore;
}): Promise<ProjectViewResult> {
  const projectsFile = join(input.dataDir, 'projects.json');
  const projectsRaw = await readJson(projectsFile, '프로젝트 정의');
  if (!projectsRaw.ok) return { ok: false, error: projectsRaw.error };
  const projectList = isRecord(projectsRaw.value) ? projectsRaw.value['projects'] : undefined;
  if (!Array.isArray(projectList)) return { ok: false, error: `프로젝트 정의 형식이 맞지 않습니다: ${projectsFile}` };
  const project = projectList.find((item): item is Record<string, unknown> => isRecord(item) && item['id'] === input.projectId);
  if (project === undefined) return { ok: false, error: `프로젝트를 찾을 수 없습니다: ${input.projectId}` };

  const repos = (Array.isArray(project['repos']) ? project['repos'] : [])
    .map((repo) => (isRecord(repo) ? text(repo['path']) : null))
    .filter((path): path is string => path !== null);

  // 그룹 정의 파일은 첫 그룹을 만들기 전에는 없을 수 있다 — 그때는 그룹이 없는 프로젝트다.
  const groupsFile = join(input.dataDir, 'groups.json');
  // 파일이 없을 때만 빈 목록이다. 깨졌거나 읽을 수 없으면 그룹이 없는 프로젝트로 오인하지 않고 오류로 돌려준다(검토 04b H2).
  const groupsRaw = await readJson(groupsFile, '그룹 정의');
  if (!groupsRaw.ok && !groupsRaw.missing) return { ok: false, error: groupsRaw.error };
  const groupList = groupsRaw.ok ? (isRecord(groupsRaw.value) ? groupsRaw.value['groups'] : undefined) : [];
  if (!Array.isArray(groupList)) return { ok: false, error: `그룹 정의 형식이 맞지 않습니다: ${groupsFile}` };

  const groups: ProjectViewGroup[] = [];
  for (const group of groupList) {
    if (!isRecord(group) || group['projectId'] !== input.projectId) continue;
    const id = text(group['id']);
    const name = text(group['name']);
    if (id === null || name === null) continue;
    const paths = isRecord(group['worktreePaths']) ? group['worktreePaths'] : {};
    const worktrees = Object.entries(paths)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([worktreeId, path]) => ({ id: worktreeId, path, branch: branchOf(path) }));
    const hubCwd = text(group['hubCwd']) ?? '';
    const snapshot: HarnessSnapshot =
      hubCwd === ''
        ? { ...EMPTY_HARNESS_SNAPSHOT, groupId: id, availability: 'missing' }
        : await createHarnessStore({ stateFile: stateFile(hubCwd) }).snapshot(id);
    groups.push({
      id,
      name,
      hubName: hubName(name),
      preset: text(group['preset']) ?? 'manual',
      hubCwd,
      worktrees,
      commands: snapshot.commands.map(commandView),
    });
  }

  return {
    ok: true,
    view: {
      project: {
        id: input.projectId,
        name: text(project['name']) ?? '',
        folder: text(project['folder']) ?? '',
        repos,
        botSessionId: text(project['botSessionId']),
      },
      groups,
      snapshot: await input.projectStore.snapshot(input.projectId),
    },
  };
}

/**
 * 그룹이 속한 프로젝트 id — 위키 요청(KR)을 만들 때 감사 정산이 쓴다(D10).
 * groups.json 이 없거나 형식이 다르면 null. 호출부는 경고만 남기고 감사 기록을 계속한다.
 */
export async function projectIdOfGroup(dataDir: string, groupId: string): Promise<string | null> {
  const loaded = await readJson(join(dataDir, 'groups.json'), '그룹 정의');
  if (!loaded.ok) return null;
  const groups = isRecord(loaded.value) && Array.isArray(loaded.value['groups']) ? loaded.value['groups'] : [];
  for (const entry of groups) {
    if (!isRecord(entry) || entry['id'] !== groupId) continue;
    return text(entry['projectId']);
  }
  return null;
}
