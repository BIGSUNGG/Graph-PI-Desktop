/**
 * 프로젝트 하네스 명령 `create-group`(봇)·`create-session`(허브)의 판정과 실행(설계 `projects-and-bots.md` 모듈 `harness/commands.ts`).
 *
 * 판정 `planCreateGroup`·`planCreateSession` 은 순수 함수다. 실행 `executeCreateGroup`·`executeCreateSession` 은 Orca·파일·pi 를
 * 주입받아 순서와 실패 처리만 가진다(실제 연결은 `create-wire.ts`). 모든 실패는 throw 가 아니라 결과 객체다.
 */
import { join } from 'node:path';
import { botSessionName, hubName, nextDisplayName, sessionName, toNameForm, validateDisplayName, validateGroupName } from '../../shared/bots/names.ts';
import { SESSION_ROLE_LABELS, type Project, type ProjectRepo, type SessionRole } from '../../shared/contract/bots.ts';
import { PRESET_KINDS } from '../../shared/contract/app.ts';
import type { PresetKind } from '../../shared/contract/app.ts';
import type { AgentCommandRecord, RouteRecord } from '../../shared/contract/harness.ts';
import type { OrcaWorktree } from '../../shared/contract/orca.ts';
import { slugify } from '../../shared/slug.ts';
import type { OrcaRunResult } from '../orca/cli.ts';
import { groupScope, projectScope, type LaunchRequest } from '../pi/launch.ts';
import { rootDir } from '../paths.ts';
import { groupWikiDir } from '../../../packages/harness/src/paths.ts';
import type { GroupEventInput } from '../../../packages/harness/src/wiki/store.ts';
import { hubFirstPrompt, hubSystemPrompt, querierSystemPrompt, roleFirstPrompt, roleSystemPrompt } from '../preset.ts';
import type { GroupRecord, GroupStore } from '../state/groups.ts';
import type { ProjectStore } from '../state/projects.ts';
import { normalizeRepoPath, repoPathKey } from '../state/projects.ts';

export const FIRST_PROMPT_REQUIRED_MESSAGE = '이 프리셋은 첫 프롬프트가 필요합니다.';
export const PROJECT_DELETING_REASON = '프로젝트를 삭제하는 중입니다.';
export const PROJECT_NOT_FOUND_REASON = '프로젝트를 찾을 수 없습니다.';

export const presetInvalidMessage = (value: string): string => `프리셋이 올바르지 않습니다: ${value}`;
export const roleInvalidMessage = (value: string): string => `역할이 올바르지 않습니다: ${value}`;
export const repoNotInProjectMessage = (repo: string): string => `프로젝트에 없는 저장소입니다: ${repo}`;
export const worktreeNotAllowedMessage = (worktreeId: string): string => `쓸 수 없는 워크트리입니다: ${worktreeId}`;
export const notOwnGroupMessage = (groupName: string): string => `자기 프로젝트의 그룹이 아닙니다: ${groupName}`;
export const notOwnProjectMessage = (projectName: string): string => `자기 프로젝트가 아닙니다: ${projectName}`;
export const PROMPT_REQUIRED_MESSAGE = '지시가 비어 있습니다.';
export const NO_HUB_MESSAGE = '이 그룹에는 허브 세션이 없습니다.';
export const NOT_PROJECT_GROUP_MESSAGE = '프로젝트에 속한 그룹이 아닙니다.';
export const notProjectQuerierMessage = (target: string): string => `이 프로젝트의 질의자가 아닙니다: ${target}`;
export const NO_BOT_SESSION_MESSAGE = '이 프로젝트에는 봇 세션이 없습니다.';
export const GROUP_FOLDER_INVALID_MESSAGE = '--folder 는 영문, 숫자, -, _ 만 쓸 수 있습니다.';
const GROUP_FOLDER_PATTERN = /^[A-Za-z0-9_-]+$/;

const SESSION_ROLE_LIST: readonly Exclude<SessionRole, 'querier'>[] = ['planner', 'architect', 'implementer', 'senior', 'reviewer', 'knowledge', 'merger'];

export type ProjectView = Pick<Project, 'id' | 'name' | 'folder' | 'repos' | 'deleting' | 'botSessionId' | 'querySessions'>;
export type GroupView = Pick<GroupRecord, 'id' | 'name' | 'projectId' | 'worktreeIds' | 'sessionNames' | 'hubSessionId' | 'hubCwd' | 'hubRepoId' | 'sessionRoles' | 'sessionTerminals' | 'preset' | 'mergeTarget'>;

// ── create-group ────────────────────────────────────────────────

export type CreateGroupInput = { value: string | null; folder: string | undefined; preset: string | undefined; prompt: string | undefined; target?: string | undefined };

export type CreateGroupOk = {
  ok: true;
  name: string;
  /** 그룹 폴더 `<프로젝트 폴더>/group_<폴더 이름>`. */
  folder: string;
  preset: PresetKind;
  firstPrompt: string;
  /** Merge 프리셋이 병합할 대상 그룹. 다른 프리셋은 null. */
  mergeTarget: { groupId: string; name: string; worktreeIds: string[] } | null;
};
export type CreateGroupPlan = CreateGroupOk | { ok: false; error: string };

export type GroupPlanView = Pick<GroupRecord, 'id' | 'name' | 'projectId' | 'preset' | 'mergeTarget' | 'worktreeIds'>;

/**
 * 새 그룹 판정. 이름은 같은 프로젝트 안에서 `validateGroupName`(결정 24), 프리셋은 feature·loop·manual,
 * Feature·Loop 는 첫 프롬프트가 필요하고 Manual 은 비어 있어도 된다(기존 그룹 만들기 규칙).
 */
export function planCreateGroup(
  input: CreateGroupInput,
  project: ProjectView,
  groups: readonly GroupPlanView[],
): CreateGroupPlan {
  if (project.deleting !== null) return { ok: false, error: PROJECT_DELETING_REASON };
  const name = (input.value ?? '').trim();
  const others = groups.filter((group) => group.projectId === project.id).map((group) => group.name);
  const nameError = validateGroupName(name, others);
  if (nameError !== null) return { ok: false, error: nameError };
  const folderName = (input.folder ?? '').trim();
  if (!GROUP_FOLDER_PATTERN.test(folderName)) return { ok: false, error: GROUP_FOLDER_INVALID_MESSAGE };
  const presetText = input.preset ?? '';
  const preset = PRESET_KINDS.find((kind) => kind === presetText);
  if (preset === undefined) return { ok: false, error: presetInvalidMessage(presetText) };
  const firstPrompt = (input.prompt ?? '').trim();
  if (preset !== 'manual' && preset !== 'merge' && firstPrompt === '') return { ok: false, error: FIRST_PROMPT_REQUIRED_MESSAGE };
  if (preset === 'merge') {
    const targetName = (input.target ?? '').trim();
    if (targetName === '') return { ok: false, error: 'Merge 프리셋은 --target 으로 대상 그룹을 정해야 합니다.' };
    const target = groups.find((group) => group.projectId === project.id && group.name === targetName);
    if (target === undefined) return { ok: false, error: `대상 그룹이 없습니다: ${targetName}` };
    if (target.preset === 'merge') return { ok: false, error: 'Merge 그룹은 병합 대상이 될 수 없습니다.' };
    const existing = groups.find(
      (group) =>
        group.projectId === project.id &&
        group.preset === 'merge' &&
        group.mergeTarget != null &&
        group.mergeTarget.groupId === target.id,
    );
    if (existing !== undefined) return { ok: false, error: `이미 병합 중입니다: ${existing.name}` };
    if (target.worktreeIds.length === 0) return { ok: false, error: '대상 그룹에 병합할 워크트리가 없습니다.' };
    return {
      ok: true,
      name,
      folder: join(project.folder, `group_${folderName}`),
      preset,
      firstPrompt,
      mergeTarget: { groupId: target.id, name: target.name, worktreeIds: target.worktreeIds },
    };
  }
  return { ok: true, name, folder: join(project.folder, `group_${folderName}`), preset, firstPrompt, mergeTarget: null };
}

// ── create-session ──────────────────────────────────────────────

export type CreateSessionInput = {
  role: string | undefined;
  value: string | null;
  repo: string | undefined;
  target: string;
  prompt: string | undefined;
  /** 어느 List 항목의 과업인가(`--item`). 있으면 그 항목의 최신 경로 역할만 허용한다. */
  item?: string;
};

export type CreateSessionOk = {
  ok: true;
  role: SessionRole;
  /** 번호까지 정해진 표시 이름(예: `구현자2`, 결정 18). */
  displayName: string;
  /** 방·탭에 보이는 이름 `<그룹>/<표시 이름>`. */
  sessionName: string;
  repo: ProjectRepo;
  prompt: string;
  /** 있으면 새 워크트리를 만들지 않고 이 워크트리에서 시작한다. */
  target: { id: string; path: string } | null;
  /** 새 워크트리 이름(`<그룹 슬러그>-<이름 슬러그>`). 브랜치는 Orca 기본 접두 브랜치를 쓴다. */
  worktreeName: string;
  /** 어느 List 항목의 과업인가(`--item`). 없으면 그룹 공통 작업이다. */
  item?: string;
};
export type CreateSessionPlan = CreateSessionOk | { ok: false; error: string };

export type SessionPlanContext = {
  /** Orca 워크트리 목록(`--target` 확인용). */
  worktrees: readonly OrcaWorktree[];
  /** Orca repo id → 저장소 경로. 모르면 null. */
  repoPathOf: (repoId: string) => string | null;
  /** 이 그룹의 경로 기록. `--item` 역할 검사에 쓴다. */
  routes: readonly RouteRecord[];
};

/** 최신 경로만 필요하므로 읽기 전용 배열을 스냅샷 모양으로 감싼다. */
function latestRouteOf(routes: readonly RouteRecord[], itemId: string): RouteRecord | null {
  let latest: RouteRecord | null = null;
  for (const route of routes) {
    if (route.listItemId !== itemId) continue;
    if (latest === null || route.seq >= latest.seq) latest = route;
  }
  return latest;
}

/**
 * 새 세션 판정. 저장소는 프로젝트 저장소 중 하나(경로 비교), `--target` 은 같은 그룹의 워크트리이거나
 * 프로젝트 저장소의 메인이 아닌 워크트리만(H7), 표시 이름은 `validateDisplayName` 뒤 `nextDisplayName` 으로 번호를 붙인다.
 * `existingNames` 는 그 그룹에 저장된 모든 표시 이름(지워진 세션 것 포함)이다.
 */
export function planCreateSession(
  input: CreateSessionInput,
  group: GroupView,
  project: ProjectView,
  existingNames: readonly string[],
  context: SessionPlanContext,
): CreateSessionPlan {
  if (project.deleting !== null) return { ok: false, error: PROJECT_DELETING_REASON };
  if (group.hubSessionId === null) return { ok: false, error: NO_HUB_MESSAGE };
  const roleText = input.role ?? '';
  // 질의자는 워크트리가 없어 create-session 대상이 아니다(허브 질의자는 create-query).
  if (roleText === 'querier') {
    return { ok: false, error: 'create-session 으로 질의자를 만들 수 없습니다. create-query 를 쓰세요' };
  }
  const role = SESSION_ROLE_LIST.find((item) => item === roleText);
  if (role === undefined) return { ok: false, error: roleInvalidMessage(roleText) };
  if (group.preset === 'merge' && role !== 'merger') {
    return { ok: false, error: 'Merge 그룹에서는 병합자와 질의자만 만들 수 있습니다.' };
  }
  if (role === 'merger' && group.preset !== 'merge') {
    return { ok: false, error: '병합자는 Merge 그룹에서만 만들 수 있습니다.' };
  }
  const base = (input.value ?? '').trim();
  const nameError = validateDisplayName(base);
  if (nameError !== null) return { ok: false, error: nameError };
  const prompt = (input.prompt ?? '').trim();
  if (prompt === '') return { ok: false, error: PROMPT_REQUIRED_MESSAGE };
  const repoText = input.repo ?? '';
  const repoKey = repoPathKey(normalizeRepoPath(repoText));
  const repo = repoText.trim() === '' ? undefined : project.repos.find((item) => repoPathKey(item.path) === repoKey);
  if (repo === undefined) return { ok: false, error: repoNotInProjectMessage(repoText) };

  let target: CreateSessionOk['target'] = null;
  const targetId = input.target.trim();
  if (targetId !== '') {
    const row = context.worktrees.find((worktree) => worktree.id === targetId);
    const ownGroup = group.worktreeIds.includes(targetId);
    const repoPath = row === undefined ? null : context.repoPathOf(row.repoId);
    const inProject = repoPath !== null && project.repos.some((item) => repoPathKey(item.path) === repoPathKey(repoPath));
    const allowed = row !== undefined && (ownGroup || (row.isMainWorktree !== true && inProject));
    if (!allowed) return { ok: false, error: worktreeNotAllowedMessage(targetId) };
    target = { id: row.id, path: row.path };
  }

  const displayName = nextDisplayName(base, existingNames);
  const nameSlug = slugify(displayName) || role;
  const worktreeName = uniqueWorktreeName(`${slugify(group.name)}-${nameSlug}`, repo, context);
  const itemId = (input.item ?? '').trim();
  if (itemId !== '') {
    const route = latestRouteOf(context.routes, itemId);
    if (route === null) {
      return { ok: false, error: `경로가 기록되지 않은 항목입니다: ${itemId}. 먼저 route 를 기록하세요` };
    }
    const allowed: SessionRole[] = [...route.roles, 'knowledge', 'merger'];
    if (!allowed.includes(role)) {
      return { ok: false, error: `경로(${route.path})에 없는 역할입니다: ${role}. 쓸 수 있는 역할: ${allowed.join(', ')}` };
    }
  }
  return {
    ok: true,
    role,
    displayName,
    sessionName: sessionName(group.name, displayName),
    repo,
    prompt,
    target,
    worktreeName,
    ...(itemId === '' ? {} : { item: itemId }),
  };
}

/** 이름에서 비교용 마지막 조각: 경로는 마지막 폴더, 브랜치는 마지막 `/` 뒤. 대소문자는 무시한다. */
function lastSegment(value: string): string {
  return (value.split(/[\\/]/).pop() ?? '').toLowerCase();
}

/**
 * 결정 31: 같은 이름이 같은 저장소에 이미 있으면 `-2`, `-3`… 을 붙인다.
 * 비교 대상은 워크트리의 표시 이름·브랜치 마지막 조각·폴더 이름이다. 저장소를 알 수 없는 행은 같은 저장소로 본다(겹침을 피하는 쪽).
 */
export function uniqueWorktreeName(base: string, repo: ProjectRepo, context: SessionPlanContext): string {
  const repoKey = repoPathKey(repo.path);
  const taken = new Set<string>();
  for (const row of context.worktrees) {
    const rowRepo = context.repoPathOf(row.repoId);
    if (rowRepo !== null && repoPathKey(rowRepo) !== repoKey) continue;
    taken.add(row.displayName.toLowerCase());
    taken.add(lastSegment(row.branch));
    taken.add(lastSegment(row.path));
  }
  if (!taken.has(base.toLowerCase())) return base;
  for (let number = 2; ; number += 1) {
    const candidate = `${base}-${number}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/** 플랜이 쓰는 입력을 명령 레코드에서 꺼낸다(`--value`·`--target` 은 기존 필드, 나머지는 `args`). */
export function createGroupInputOf(record: AgentCommandRecord): CreateGroupInput {
  return { value: record.value, folder: record.args?.folder, preset: record.args?.preset, prompt: record.args?.prompt, target: record.target };
}

export function createSessionInputOf(record: AgentCommandRecord): CreateSessionInput {
  return { role: record.args?.role, value: record.value, repo: record.args?.repo, target: record.target, prompt: record.args?.prompt, item: record.args?.item };
}

// ── create-query ────────────────────────────────────────────────

/** `create-query` 는 이름(`--value`)과 질문(`--prompt`)만 받는다. 역할·저장소·워크트리·항목은 없다. */
export type CreateQueryInput = { value: string | null; prompt: string | undefined };

export type CreateQueryOk = {
  ok: true;
  /** 번호까지 정해진 표시 이름. */
  displayName: string;
  /** 방·탭에 보이는 이름 `<그룹>/<표시 이름>`. */
  sessionName: string;
  prompt: string;
};
export type CreateQueryPlan = CreateQueryOk | { ok: false; error: string };

/** 같은 그룹에 기록된 세션 하나. 이름 충돌 판정에만 쓴다. */
export type RecordedSession = { name: string; role: SessionRole };

export const queryExistsMessage = (name: string): string =>
  `이미 있는 질의자입니다: ${name}. say --to 로 이어서 물으세요`;
export const queryNameTakenMessage = (name: string): string => `이미 있는 세션 이름입니다: ${name}. 다른 이름을 쓰세요`;
export const notQuerierMessage = (target: string): string => `이 그룹의 질의자가 아닙니다: ${target}`;

/**
 * 질의자 만들기 판정. 허브가 있는 그룹에서만 만들고(1단계는 허브 질의자만), 이름은 같은 그룹의 기록된 세션과
 * 겹칠 수 없다. 지워진 질의자의 이름은 다시 쓸 수 있다(기록에서 빠지므로).
 */
export function planCreateQuery(
  input: CreateQueryInput,
  group: Pick<GroupView, 'name' | 'hubSessionId'>,
  project: Pick<ProjectView, 'deleting'>,
  recorded: readonly RecordedSession[],
): CreateQueryPlan {
  if (project.deleting !== null) return { ok: false, error: PROJECT_DELETING_REASON };
  if (group.hubSessionId === null) return { ok: false, error: NO_HUB_MESSAGE };
  const base = (input.value ?? '').trim();
  const nameError = validateDisplayName(base);
  if (nameError !== null) return { ok: false, error: nameError };
  const prompt = (input.prompt ?? '').trim();
  if (prompt === '') return { ok: false, error: PROMPT_REQUIRED_MESSAGE };
  const wanted = toNameForm(base).toLowerCase();
  const clash = recorded.find((session) => toNameForm(session.name).toLowerCase() === wanted);
  if (clash !== undefined) {
    const full = sessionName(group.name, clash.name);
    return { ok: false, error: clash.role === 'querier' ? queryExistsMessage(full) : queryNameTakenMessage(full) };
  }
  return { ok: true, displayName: base, sessionName: sessionName(group.name, base), prompt };
}

export function createQueryInputOf(record: AgentCommandRecord): CreateQueryInput {
  return { value: record.value, prompt: record.args?.prompt };
}

/** 그룹에 기록된 세션 이름·역할. `sessionNames` 가 비었으면 역할 라벨로 이름을 대신한다(방 표시와 같은 규칙). */
export function recordedSessionsOf(group: Pick<GroupView, 'sessionNames' | 'sessionRoles'>): RecordedSession[] {
  return Object.entries(group.sessionRoles).map(([id, role]) => {
    const saved = group.sessionNames[id];
    return { name: saved !== undefined && saved.trim() !== '' ? saved : SESSION_ROLE_LABELS[role], role };
  });
}

/**
 * 질의자 터미널을 닫고 기록을 지운다. 대상은 이 그룹의 질의자 세션 id 이거나 방 이름 `<그룹>/<이름>` 이다.
 * 터미널 닫기는 부수 작업이다(그룹 삭제와 같은 규칙): 터미널이 없거나(이미 끝남·Orca 재시작) 닫기에 실패해도
 * 기록은 지운다. 그러지 않으면 정리할 수 없는 질의자가 사이드바·참가자에 영영 남는다.
 */
export async function executeRemoveQuery(deps: CreateExecDeps, group: GroupView, target: string): Promise<CreateOutcome> {
  const sessionId = querierIdOf(group, target);
  if (sessionId === null) return { ok: false, error: notQuerierMessage(target) };
  const terminalId = group.sessionTerminals[sessionId];
  const closed = terminalId === undefined ? null : await deps.closeTerminal(terminalId).catch((error: unknown) => ({ ok: false as const, error: messageOf(error) }));
  await deps.groups.forgetSession(group.id, sessionId);
  if (closed === null) return { ok: true, result: '기록을 지웠습니다(기록된 터미널 없음)' };
  return closed.ok ? { ok: true, result: '세션을 닫았습니다' } : { ok: true, result: `기록을 지웠습니다(터미널 닫기 실패: ${closed.error})` };
}

function querierIdOf(group: Pick<GroupView, 'name' | 'sessionNames' | 'sessionRoles'>, target: string): string | null {
  const wanted = target.trim();
  if (wanted === '') return null;
  if (group.sessionRoles[wanted] === 'querier') return wanted;
  const lower = wanted.toLowerCase();
  for (const [id, role] of Object.entries(group.sessionRoles)) {
    if (role !== 'querier') continue;
    const saved = group.sessionNames[id];
    if (saved !== undefined && sessionName(group.name, saved).toLowerCase() === lower) return id;
  }
  return null;
}

// ── 프로젝트 질의자 ─────────────────────────────────────────────

/**
 * 프로젝트 봇이 만드는 질의자의 이름 판정(질의자세션 2단계). 그룹이 없으므로 이름은 프로젝트 `querySessions` 값과만 겹치면 된다.
 * 이름 전체는 `Bot/<이름>` 이다(방·사이드바·인스펙터 공통).
 */
export function planCreateProjectQuery(
  input: CreateQueryInput,
  project: Pick<ProjectView, 'deleting' | 'botSessionId' | 'querySessions'>,
): CreateQueryPlan {
  if (project.deleting !== null) return { ok: false, error: PROJECT_DELETING_REASON };
  if (project.botSessionId === null) return { ok: false, error: NO_BOT_SESSION_MESSAGE };
  const base = (input.value ?? '').trim();
  const nameError = validateDisplayName(base);
  if (nameError !== null) return { ok: false, error: nameError };
  const prompt = (input.prompt ?? '').trim();
  if (prompt === '') return { ok: false, error: PROMPT_REQUIRED_MESSAGE };
  const wanted = toNameForm(base).toLowerCase();
  const clash = Object.values(project.querySessions).find((entry) => toNameForm(entry.name).toLowerCase() === wanted);
  if (clash !== undefined) return { ok: false, error: queryExistsMessage(botSessionName(clash.name)) };
  return { ok: true, displayName: base, sessionName: botSessionName(base), prompt };
}

/**
 * 프로젝트 질의자 만들기 실행: 프로젝트 폴더에서 읽기 전용 세션을 띄우고 `querySessions` 에만 남긴다.
 * 그룹·워크트리 기록을 쓰지 않으므로 워크트리 행·보드에 나타나지 않는다.
 */
export async function executeCreateProjectQuery(
  deps: CreateExecDeps,
  project: ProjectView,
  plan: CreateQueryOk,
): Promise<CreateOutcome> {
  try {
    if (!deps.isOpen(project.id, null)) return { ok: false, error: DELETING_RACE_MESSAGE };
    const sessionId = deps.newSessionId();
    const launched = await deps.launch({
      role: 'querier',
      cwd: rootDir(project.folder),
      scope: projectScope(project.folder),
      title: plan.sessionName,
      sessionId,
      systemPrompt: (id) =>
        querierSystemPrompt({
          projectId: project.id,
          displayName: plan.displayName,
          sessionId: id,
          cliPath: deps.cliPath(),
          repos: project.repos.map((repo) => repo.path),
        }),
      firstPrompt: roleFirstPrompt(plan.prompt),
    });
    if (!launched.ok) return { ok: false, error: `질의자를 시작하지 못했습니다: ${launched.error}` };
    if (!deps.isOpen(project.id, null)) {
      await deps.closeTerminal(launched.result.terminalId).catch(() => undefined);
      return { ok: false, error: DELETING_RACE_MESSAGE };
    }
    await deps.projects.setQuerySession(project.id, launched.result.sessionId, { name: plan.displayName, terminalId: launched.result.terminalId });
    return { ok: true, result: `session=${launched.result.sessionId} name=${plan.sessionName}` };
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
}

/**
 * 프로젝트 범위 `remove-query`: 프로젝트 봇의 질의자(이름 `Bot/<이름>`) 또는 이 프로젝트 아무 그룹의 질의자를 지운다.
 * 그룹 질의자는 그룹 기록과 터미널을 함께 정리한다(기존 규칙).
 */
export async function executeRemoveProjectQuery(
  deps: CreateExecDeps,
  project: Pick<ProjectView, 'id' | 'querySessions'>,
  groups: readonly GroupView[],
  target: string,
): Promise<CreateOutcome> {
  const match = projectQuerierOf(project, target);
  if (match !== null) {
    const closed = match.terminalId === null ? null : await deps.closeTerminal(match.terminalId).catch((error: unknown) => ({ ok: false as const, error: messageOf(error) }));
    // 기록은 터미널을 닫지 못해도 지운다(질의자세션 2단계, 그룹 질의자와 같은 규칙).
    await deps.projects.forgetQuerySession(project.id, match.sessionId);
    if (closed === null) return { ok: true, result: '기록을 지웠습니다(기록된 터미널 없음)' };
    return closed.ok ? { ok: true, result: '세션을 닫았습니다' } : { ok: true, result: `기록을 지웠습니다(터미널 닫기 실패: ${closed.error})` };
  }
  for (const group of groups) {
    if (group.projectId !== project.id) continue;
    if (querierIdOf(group, target) === null) continue;
    return executeRemoveQuery(deps, group, target);
  }
  return { ok: false, error: notProjectQuerierMessage(target) };
}

function projectQuerierOf(
  project: Pick<ProjectView, 'querySessions'>,
  target: string,
): { sessionId: string; terminalId: string | null } | null {
  const wanted = target.trim();
  if (wanted === '') return null;
  const entry = project.querySessions[wanted];
  if (entry !== undefined) return { sessionId: wanted, terminalId: entry.terminalId };
  const lower = wanted.toLowerCase();
  for (const [id, saved] of Object.entries(project.querySessions)) {
    if (botSessionName(saved.name).toLowerCase() === lower) return { sessionId: id, terminalId: saved.terminalId };
  }
  return null;
}

// ── 실행 ────────────────────────────────────────────────────────

export type CreateOutcome = { ok: true; result: string } | { ok: false; error: string };

export type CreateExecDeps = {
  projects: Pick<ProjectStore, 'setQuerySession' | 'forgetQuerySession'>;
  groups: Pick<
    GroupStore,
    | 'create'
    | 'remove'
    | 'setHubSession'
    | 'setHubTerminal'
    | 'setHubRepo'
    | 'linkWorktree'
    | 'setSessionRole'
    | 'setSessionName'
    | 'setSessionTerminal'
    | 'setSessionWorktree'
    | 'forgetSession'
  >;
  /** 폴더를 만든다(이미 있으면 `existed`). */
  ensureFolder(path: string): Promise<{ existed: boolean }>;
  /** 우리가 방금 만든 빈 폴더를 되돌린다. 비어 있지 않으면 건드리지 않는다. */
  removeFolderIfEmpty(path: string): Promise<void>;
  registerFolder(path: string): Promise<OrcaRunResult<{ repoId: string }>>;
  hideRepo(repoId: string): Promise<OrcaRunResult<void>>;
  /** 프로젝트 저장소의 Orca repo id. Orca 에 아직 없으면 등록한다. */
  resolveRepoId(repo: ProjectRepo): Promise<OrcaRunResult<string>>;
  /** 저장소 본 체크아웃의 현재 브랜치. 모르면 null. */
  baseBranchOf(repoId: string): string | null;
  /** 현재 Orca 워크트리 목록(Merge 첫 컨텍스트의 대상 브랜치를 읽는다). */
  worktrees(): readonly OrcaWorktree[];
  /** Orca repo id → 저장소 경로. 모르면 null. */
  repoPathOf(repoId: string): string | null;
  createWorktree(req: { repo: string; repoFolderName: string; groupFolder: string; name: string; branch: string; base: string; groupRepoId: string }): Promise<OrcaRunResult<OrcaWorktree | null>>;
  launch(req: LaunchRequest): Promise<OrcaRunResult<{ sessionId: string; terminalId: string }>>;
  /** 시작한 터미널을 닫는다. 롤백·삭제와의 경합 정리에 쓴다. */
  closeTerminal(terminalId: string): Promise<OrcaRunResult<void>>;
  /** 프로젝트·그룹이 아직 있고 삭제 중이 아니면 true. 삭제와 겹친 실행을 걸러 낸다(검토 04c R-03). */
  isOpen(projectId: string, groupId: string | null): boolean;
  cliPath(): string;
  newSessionId(): string;
  /** 지식 관리자 세션을 처음 띄울 때 임베딩 모델 다운로드를 시작한다(준비돼 있으면 아무 일도 하지 않는다). */
  ensureModel?(): void;
  /** 지식 관리자 세션을 띄우기 전에 그 세션 id 를 대상 위키 작성자 목록에 넣는다(영구 결제: 위키는 작성자만 쓴다). */
  addWikiWriter(wikiDirPath: string, sessionId: string): Promise<void>;
  /** Root 위키에 그룹 사건(created·deleted)을 남긴다. 실패는 실행을 막지 않는다. */
  appendGroupEvent(projectId: string, input: GroupEventInput): Promise<void>;
  /** 역할 세션이 산출물을 쓰는 폴더. `--item` 이 없으면 그룹 산출물 루트. */
  artifactDir(groupFolder: string, listItemId: string | null): string;
  /** 지식 관리자가 위키 본문 임시 파일을 쓰는 scratch 폴더. 없으면 지시에 넣지 않는다. */
  scratchDir?(sessionId: string): string;
  /** Merge 허브의 reflect 요청: Root merged 사건·지식 관리자 보장·알림. */
  knowledge?: { reflect(projectId: string, mergeGroupId: string, hubSessionId: string): Promise<OrcaRunResult<void>> };
  /** Root 위키의 그룹 반영 상태. remove-group 대상 검사에 쓴다. */
  reflectionOf?(projectId: string, groupId: string): Promise<{ state: 'none' | 'pending' | 'reflected'; mergeGroupId: string | null }>;
  /** 그룹 워크트리 하나를 지운다(force 없음). 실패하면 기록을 건드리지 않는다. */
  removeWorktree?(groupId: string, worktreeId: string): Promise<{ ok: boolean; error: string | null }>;
  /** 그룹 기록·터미널·폴더 정리(groupEditor.remove). */
  removeGroupRecord?(groupId: string): Promise<{ ok: boolean; error: string | null }>;
};

/** 새 워크트리가 기준으로 삼는 브랜치를 모를 때의 값. 기존 워크트리 만들기 대화상자의 기본값과 같다. */
export const DEFAULT_BASE_BRANCH = 'main';

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** 삭제와 겹쳐 실행을 멈출 때의 사유. */
export const DELETING_RACE_MESSAGE = '프로젝트를 삭제하는 중이라 중단했습니다.';

/** 같은 이름의 폴더가 이미 있을 때(결정 37). 우리가 만든 폴더만 지우므로 있던 폴더를 쓰지 않는다. */
export const groupFolderExistsMessage = (folder: string): string => `같은 이름의 폴더가 이미 있습니다: ${folder}. 다른 이름을 쓰세요.`;

/**
 * 그룹 만들기 실행: 폴더 → Orca 폴더 작업공간 등록 → 그룹 기록 → 허브 시작.
 * 허브를 못 띄우면 그룹 기록·등록·(우리가 만든) 폴더를 되돌린다. 다시 시도할 때 "이미 있는 그룹 이름" 이 되지 않게 하기 위해서다.
 */
export async function executeCreateGroup(deps: CreateExecDeps, project: ProjectView, plan: CreateGroupOk): Promise<CreateOutcome> {
  let created = false;
  let groupId: string | null = null;
  let repoId: string | null = null;
  let terminalId: string | null = null;
  const rollback = async (): Promise<void> => {
    if (terminalId !== null) await deps.closeTerminal(terminalId).catch(() => undefined);
    if (groupId !== null) await deps.groups.remove(groupId).catch(() => undefined);
    if (repoId !== null) await deps.hideRepo(repoId).catch(() => undefined);
    if (created) await deps.removeFolderIfEmpty(plan.folder).catch(() => undefined);
  };
  try {
    if (!deps.isOpen(project.id, null)) return { ok: false, error: DELETING_RACE_MESSAGE };
    const folder = await deps.ensureFolder(plan.folder);
    // 결정 37: 이미 있는 폴더는 쓰지 않는다. 그래야 그룹 기록의 폴더는 늘 앱이 만든 것이고 삭제가 통째로 지울 수 있다.
    if (folder.existed) return { ok: false, error: groupFolderExistsMessage(plan.folder) };
    created = true;
    const registered = await deps.registerFolder(plan.folder);
    if (!registered.ok) {
      await rollback();
      return { ok: false, error: `그룹 폴더를 Orca에 등록하지 못했습니다: ${registered.error}` };
    }
    repoId = registered.result.repoId;
    const group = await deps.groups.create({
      name: plan.name,
      note: '',
      hubCwd: plan.folder,
      preset: plan.preset,
      firstPrompt: plan.firstPrompt,
      projectId: project.id,
      mergeTarget: plan.mergeTarget === null ? null : { groupId: plan.mergeTarget.groupId },
    });
    groupId = group.id;
    await deps.groups.setHubRepo(group.id, repoId);
    // 시작 전에 허브 세션 id 를 저장한다. 시작이 실패해도 계보·재시도가 같은 id 를 본다.
    const hubSessionId = deps.newSessionId();
    await deps.groups.setHubSession(group.id, hubSessionId);
    const launched = await deps.launch({
      role: 'hub',
      cwd: plan.folder,
      scope: groupScope(project.folder, plan.folder),
      title: hubName(plan.name),
      sessionId: hubSessionId,
      systemPrompt: (id) => hubSystemPrompt(hubContext(deps, project, group.id, plan, id)),
      firstPrompt: (id) => hubFirstPrompt(hubContext(deps, project, group.id, plan, id)),
    });
    if (!launched.ok) {
      await rollback();
      return { ok: false, error: `허브를 시작하지 못했습니다: ${launched.error}` };
    }
    terminalId = launched.result.terminalId;
    // 시작하는 동안 삭제가 시작됐으면 방금 띄운 허브를 거두고 그룹을 남기지 않는다.
    if (!deps.isOpen(project.id, group.id)) {
      await rollback();
      return { ok: false, error: DELETING_RACE_MESSAGE };
    }
    await deps.groups.setHubTerminal(group.id, launched.result.terminalId);
    if (plan.preset !== 'merge') {
      await deps.appendGroupEvent(project.id, { groupId: group.id, name: plan.name, state: 'created' }).catch((error: unknown) => {
        console.error(`위키 그룹 사건 기록 실패: ${messageOf(error)}`);
      });
    }
    return { ok: true, result: `group=${group.id} hub=${launched.result.sessionId} name=${plan.name}` };
  } catch (error) {
    await rollback();
    return { ok: false, error: messageOf(error) };
  }
}

function hubContext(deps: CreateExecDeps, project: ProjectView, groupId: string, plan: CreateGroupOk, hubSessionId: string) {
  let mergeTarget: { groupId: string; name: string; worktrees: { repo: string; branch: string }[] } | null = null;
  if (plan.mergeTarget !== null) {
    const rows = deps.worktrees();
    const worktrees = plan.mergeTarget.worktreeIds.flatMap((id) => {
      const row = rows.find((worktree) => worktree.id === id);
      if (row === undefined) return [];
      const repo = deps.repoPathOf(row.repoId) ?? row.repoId;
      return [{ repo, branch: row.branch.replace(/^refs\/heads\//, '') }];
    });
    mergeTarget = { groupId: plan.mergeTarget.groupId, name: plan.mergeTarget.name, worktrees };
  }
  return {
    groupId,
    groupName: plan.name,
    groupCwd: plan.folder,
    cliPath: deps.cliPath(),
    preset: plan.preset,
    firstPrompt: plan.firstPrompt,
    mergeTarget,
    project: {
      projectId: project.id,
      projectName: project.name,
      hubSessionId,
      repos: project.repos.map((repo) => repo.path),
    },
  };
}

/**
 * 세션 만들기 실행: (새 워크트리 → 그룹에 연결) → 역할 세션 시작 → 역할·이름·터미널 기록.
 * 워크트리를 만든 뒤 세션 시작이 실패하면 워크트리는 지우지 않고 id 를 알려 `--target` 으로 다시 시도하게 한다(데이터 보호).
 */
export async function executeCreateSession(
  deps: CreateExecDeps,
  group: GroupView,
  project: ProjectView,
  plan: CreateSessionOk,
): Promise<CreateOutcome> {
  const hubSessionId = group.hubSessionId;
  if (hubSessionId === null) return { ok: false, error: NO_HUB_MESSAGE };
  let worktreeId: string | null = null;
  let terminalId: string | null = null;
  let sessionId: string | null = null;
  // 워크트리·세션을 만든 뒤의 실패는 만들어진 것을 알려야 사용자가 이어서 처리할 수 있다(검토 04c R-11).
  const createdNote = (): string => {
    const parts: string[] = [];
    if (plan.target === null && worktreeId !== null) parts.push(`워크트리 ${worktreeId}`);
    if (sessionId !== null) parts.push(`세션 ${sessionId}`);
    return parts.length === 0 ? '' : ` 만들어진 것: ${parts.join(', ')}.`;
  };
  try {
    if (!deps.isOpen(project.id, group.id)) return { ok: false, error: DELETING_RACE_MESSAGE };
    let cwd: string;
    if (plan.target !== null) {
      worktreeId = plan.target.id;
      cwd = plan.target.path;
    } else {
      const repo = await deps.resolveRepoId(plan.repo);
      if (!repo.ok) return { ok: false, error: `저장소를 Orca에 등록하지 못했습니다: ${repo.error}` };
      const made = await deps.createWorktree({
        repo: repo.result,
        repoFolderName: lastSegment(plan.repo.path),
        groupFolder: group.hubCwd,
        name: plan.worktreeName,
        branch: plan.worktreeName,
        base: deps.baseBranchOf(repo.result) ?? DEFAULT_BASE_BRANCH,
        groupRepoId: group.hubRepoId ?? '',
      });
      if (!made.ok) return { ok: false, error: `워크트리를 만들지 못했습니다: ${made.error}` };
      if (made.result === null) return { ok: false, error: '워크트리 생성 결과를 해석하지 못했습니다' };
      worktreeId = made.result.id;
      cwd = made.result.path;
      if (!deps.isOpen(project.id, group.id)) return { ok: false, error: `${DELETING_RACE_MESSAGE}${createdNote()}` };
      await deps.groups.linkWorktree(group.id, worktreeId, cwd);
    }
    sessionId = deps.newSessionId();
    // 띄운 뒤가 아니라 띄우기 전에 등록한다 — 첫 쓰기가 등록과 경합하지 않는다.
    if (plan.role === 'knowledge') {
      deps.ensureModel?.();
      await deps.addWikiWriter(groupWikiDir(group.hubCwd), sessionId);
    }
    const launched = await deps.launch({
      role: plan.role,
      cwd,
      scope: groupScope(project.folder, group.hubCwd),
      title: plan.sessionName,
      sessionId,
      systemPrompt: (id) =>
        roleSystemPrompt({
          role: plan.role,
          projectId: project.id,
          groupId: group.id,
          groupName: group.name,
          displayName: plan.displayName,
          hubSessionId,
          sessionId: id,
          cliPath: deps.cliPath(),
          artifactDir: deps.artifactDir(group.hubCwd, plan.item ?? null),
          ...(deps.scratchDir === undefined ? {} : { scratchDir: deps.scratchDir(id) }),
          ...(plan.role === 'merger' && group.mergeTarget !== null ? { mergeTargetGroupId: group.mergeTarget.groupId } : {}),
        }),
      firstPrompt: roleFirstPrompt(plan.prompt),
    });
    if (!launched.ok) {
      const kept = plan.target === null && worktreeId !== null ? ` 워크트리 ${worktreeId} 는 만들어져 있습니다. --target 으로 다시 시도하세요.` : '';
      return { ok: false, error: `세션을 시작하지 못했습니다: ${launched.error}${kept}` };
    }
    terminalId = launched.result.terminalId;
    if (!deps.isOpen(project.id, group.id)) {
      await deps.closeTerminal(terminalId).catch(() => undefined);
      return { ok: false, error: `${DELETING_RACE_MESSAGE}${createdNote()}` };
    }
    await deps.groups.setSessionRole(group.id, launched.result.sessionId, plan.role);
    await deps.groups.setSessionName(group.id, launched.result.sessionId, plan.displayName);
    await deps.groups.setSessionTerminal(group.id, launched.result.sessionId, launched.result.terminalId);
    await deps.groups.setSessionWorktree(group.id, launched.result.sessionId, worktreeId);
    return { ok: true, result: `session=${launched.result.sessionId} name=${plan.displayName} worktree=${worktreeId}` };
  } catch (error) {
    return { ok: false, error: `${messageOf(error)}${createdNote()}` };
  }
}

/**
 * 질의자 만들기 실행: 그룹 폴더에서 역할 세션을 띄우고 역할·이름·터미널만 기록한다.
 * 워크트리를 만들지 않고 `setSessionWorktree` 도 쓰지 않는다. 실행이 실패하면 아무것도 기록하지 않는다.
 */
export async function executeCreateQuery(
  deps: CreateExecDeps,
  group: GroupView,
  project: ProjectView,
  plan: CreateQueryOk,
): Promise<CreateOutcome> {
  const hubSessionId = group.hubSessionId;
  if (hubSessionId === null) return { ok: false, error: NO_HUB_MESSAGE };
  try {
    if (!deps.isOpen(project.id, group.id)) return { ok: false, error: DELETING_RACE_MESSAGE };
    const sessionId = deps.newSessionId();
    const launched = await deps.launch({
      role: 'querier',
      cwd: group.hubCwd,
      scope: groupScope(project.folder, group.hubCwd),
      title: plan.sessionName,
      sessionId,
      systemPrompt: (id) =>
        querierSystemPrompt({
          projectId: project.id,
          groupId: group.id,
          groupName: group.name,
          displayName: plan.displayName,
          hubSessionId,
          sessionId: id,
          cliPath: deps.cliPath(),
          repos: project.repos.map((repo) => repo.path),
        }),
      firstPrompt: roleFirstPrompt(plan.prompt),
    });
    if (!launched.ok) return { ok: false, error: `질의자를 시작하지 못했습니다: ${launched.error}` };
    if (!deps.isOpen(project.id, group.id)) {
      await deps.closeTerminal(launched.result.terminalId).catch(() => undefined);
      return { ok: false, error: DELETING_RACE_MESSAGE };
    }
    await deps.groups.setSessionRole(group.id, launched.result.sessionId, 'querier');
    await deps.groups.setSessionName(group.id, launched.result.sessionId, plan.displayName);
    await deps.groups.setSessionTerminal(group.id, launched.result.sessionId, launched.result.terminalId);
    return { ok: true, result: `session=${launched.result.sessionId} name=${plan.sessionName}` };
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
}

// ── 명령 실행기와의 연결 ────────────────────────────────────────

/** `runCommands` 가 프로젝트 범위 규칙과 새 그룹·새 세션을 처리하려고 쓰는 읽기·실행 창구. */
export type CreateCommandDeps = Pick<CreateExecDeps, 'knowledge' | 'reflectionOf' | 'removeWorktree' | 'removeGroupRecord'> & {
  project(projectId: string): ProjectView | null;
  group(groupId: string): GroupView | null;
  groupsOf(projectId: string): readonly GroupPlanView[];
  /** 이 세션이 어느 프로젝트의 봇이면 그 프로젝트 id, 아니면 null. */
  botProjectOf(sessionId: string): string | null;
  worktrees(): readonly OrcaWorktree[];
  repoPathOf(repoId: string): string | null;
  /** 그룹의 경로 기록. `--item` 역할 검사에 쓴다. */
  routesOf(groupId: string): Promise<readonly RouteRecord[]>;
  createGroup(project: ProjectView, plan: CreateGroupOk): Promise<CreateOutcome>;
  createSession(group: GroupView, project: ProjectView, plan: CreateSessionOk): Promise<CreateOutcome>;
  createQuery(group: GroupView, project: ProjectView, plan: CreateQueryOk): Promise<CreateOutcome>;
  removeQuery(group: GroupView, target: string): Promise<CreateOutcome>;
  createProjectQuery(project: ProjectView, plan: CreateQueryOk): Promise<CreateOutcome>;
  removeProjectQuery(project: ProjectView, target: string): Promise<CreateOutcome>;
};

type CommandScope = { group: GroupView | null; project: ProjectView | null };

/**
 * 명령이 속한 그룹·프로젝트를 찾고 공통 검사를 한다. 프로젝트에 속하지 않은 명령은 project 가 null 이다.
 * 검사: 프로젝트가 삭제 중이면 거부(H6), 다른 프로젝트의 봇이 보낸 명령 거부(M4). 발신자는 하네스 기록의 `fromSessionId` 다.
 */
function scopeOf(record: AgentCommandRecord, deps: CreateCommandDeps): CommandScope | { error: string } {
  const group = record.groupId === undefined ? null : deps.group(record.groupId);
  const projectId = group !== null ? group.projectId : (record.projectId ?? null);
  if (projectId === null) return { group, project: null };
  const project = deps.project(projectId);
  if (project === null) return { error: PROJECT_NOT_FOUND_REASON };
  if (project.deleting !== null) return { error: PROJECT_DELETING_REASON };
  const botProject = deps.botProjectOf(record.fromSessionId);
  if (botProject !== null && botProject !== project.id) {
    return { error: group !== null ? notOwnGroupMessage(group.name) : notOwnProjectMessage(project.name) };
  }
  return { group, project };
}

/** 프로젝트에 속한 명령의 공통 검사와 `create-group`·`create-session` 실행. 처리할 것이 없으면 null(기존 명령은 그대로 흐른다). */
export async function runCreateCommand(record: AgentCommandRecord, deps: CreateCommandDeps): Promise<CreateOutcome | null> {
  const scope = scopeOf(record, deps);
  if ('error' in scope) return { ok: false, error: scope.error };
  const { group, project } = scope;
  if (record.action === 'create-group') {
    if (project === null || record.projectId === undefined) return { ok: false, error: 'create-group 는 프로젝트 범위 명령입니다.' };
    const plan = planCreateGroup(createGroupInputOf(record), project, deps.groupsOf(project.id));
    return plan.ok ? deps.createGroup(project, plan) : { ok: false, error: plan.error };
  }
  if (record.action === 'create-session') {
    if (project === null || group === null) return { ok: false, error: NOT_PROJECT_GROUP_MESSAGE };
    const plan = planCreateSession(createSessionInputOf(record), group, project, Object.values(group.sessionNames), {
      worktrees: deps.worktrees(),
      repoPathOf: deps.repoPathOf,
      routes: await deps.routesOf(group.id),
    });
    return plan.ok ? deps.createSession(group, project, plan) : { ok: false, error: plan.error };
  }
  if (record.action === 'create-query') {
    if (project === null) return { ok: false, error: NOT_PROJECT_GROUP_MESSAGE };
    if (group === null) {
      const plan = planCreateProjectQuery(createQueryInputOf(record), project);
      return plan.ok ? deps.createProjectQuery(project, plan) : { ok: false, error: plan.error };
    }
    const plan = planCreateQuery(createQueryInputOf(record), group, project, recordedSessionsOf(group));
    return plan.ok ? deps.createQuery(group, project, plan) : { ok: false, error: plan.error };
  }
  if (record.action === 'remove-query') {
    if (project === null) return { ok: false, error: NOT_PROJECT_GROUP_MESSAGE };
    return group === null ? deps.removeProjectQuery(project, record.target) : deps.removeQuery(group, record.target);
  }
  if (record.action === 'reflect') {
    if (project === null || group === null) return { ok: false, error: NOT_PROJECT_GROUP_MESSAGE };
    if (group.preset !== 'merge' || group.mergeTarget === null) return { ok: false, error: 'Merge 그룹이 아닙니다.' };
    if (deps.knowledge === undefined) return { ok: false, error: '지식 관리자 연결이 없습니다' };
    const reflected = await deps.knowledge.reflect(project.id, group.id, record.fromSessionId);
    return reflected.ok ? { ok: true, result: '반영 대기 있음으로 알렸습니다' } : { ok: false, error: reflected.error };
  }
  if (record.action === 'remove-group') {
    if (project === null) return { ok: false, error: NOT_PROJECT_GROUP_MESSAGE };
    return removeGroupByBot(project, record, deps);
  }
  return null;
}

async function removeGroupByBot(project: ProjectView, record: AgentCommandRecord, deps: CreateCommandDeps): Promise<CreateOutcome> {
  if (deps.botProjectOf(record.fromSessionId) !== project.id) return { ok: false, error: 'remove-group 은 봇만 쓸 수 있습니다.' };
  const targetName = record.target.trim();
  if (targetName === '') return { ok: false, error: '--target 으로 지울 그룹을 정해야 합니다.' };
  const target = deps.groupsOf(project.id).find((group) => group.projectId === project.id && group.name === targetName);
  if (target === undefined) return { ok: false, error: '그룹을 찾을 수 없습니다.' };
  const reflection = deps.reflectionOf === undefined ? { state: 'none' as const, mergeGroupId: null } : await deps.reflectionOf(project.id, target.id);
  if (target.preset === 'merge') {
    if (target.mergeTarget === null) return { ok: false, error: 'Merge 그룹이 아닙니다.' };
    const targetReflection = deps.reflectionOf === undefined ? { state: 'none' as const, mergeGroupId: null } : await deps.reflectionOf(project.id, target.mergeTarget.groupId);
    if (targetReflection.state !== 'reflected') {
      const mergeTargetGroup = deps.groupsOf(project.id).find((group) => group.id === target.mergeTarget?.groupId);
      return { ok: false, error: `아직 Root 위키에 반영되지 않았습니다: ${mergeTargetGroup?.name ?? target.mergeTarget.groupId}` };
    }
  } else {
    if (reflection.state === 'none') return { ok: false, error: '병합이 끝난 그룹과 Merge 그룹만 지울 수 있습니다.' };
    if (reflection.state !== 'reflected') return { ok: false, error: `아직 Root 위키에 반영되지 않았습니다: ${target.name}` };
  }
  if (deps.removeWorktree === undefined || deps.removeGroupRecord === undefined) return { ok: false, error: '그룹 삭제 연결이 없습니다' };
  for (const worktreeId of target.worktreeIds) {
    const removed = await deps.removeWorktree(target.id, worktreeId);
    if (!removed.ok) {
      const worktree = deps.worktrees().find((entry) => entry.id === worktreeId);
      return { ok: false, error: `워크트리를 지우지 못했습니다: ${worktree?.path ?? worktreeId} — ${removed.error ?? '알 수 없는 오류'}` };
    }
  }
  const cleared = await deps.removeGroupRecord(target.id);
  if (!cleared.ok) return { ok: false, error: cleared.error ?? '그룹을 삭제하지 못했습니다.' };
  return { ok: true, result: `그룹을 지웠습니다: ${target.name}` };
}
