/**
 * 허브가 요청한 보드 조작 실행기(수용기준 18).
 *
 * 판정(planCommand)은 순수 함수로 두고 실행만 deps 로 주입한다. 그래야 Electron 없이
 * 규칙(무엇을 거부하는가)을 테스트할 수 있다. 확인 대화상자는 두지 않는다 — 요청 즉시 실행.
 */
import type { AgentCommandRecord } from '../../shared/contract/harness.ts';
import type { WorktreeChanges, WorktreeChangesResult } from '../../shared/contract/index.ts';
import type { RunResult } from '../run-result.ts';
import { runCreateCommand } from './create-commands.ts';
import type { CreateCommandDeps } from './create-commands.ts';

export type CommandContext = {
  /** 워크트리 id → 표시 이름. 없으면 null. */
  worktreeName: (worktreeId: string) => string | null;
  /** 세션 id → PTY 터미널 id. 없으면 null. */
  terminalForSession: (sessionId: string) => string | null;
};

/** 워크트리 목록 한 줄에서 소유 검사에 필요한 필드. */
export type BoardWorktreeRow = { id: string; displayName: string; isMainWorktree?: boolean };

/** 허브가 지우거나 이름을 바꿀 수 없는 워크트리를 걸러 낸 사유(검토 04d H-1). */
export const WORKTREE_NOT_OWNED = '이 그룹의 워크트리를 찾을 수 없습니다';

/** 워크트리 목록에 그 워크트리 행이 없어 본 체크아웃인지 알 수 없을 때 `worktree:remove` 가 거부하는 사유(결정 50). */
export const WORKTREE_UNKNOWN = '워크트리를 확인할 수 없어 삭제할 수 없습니다.';

/**
 * 허브의 `remove-worktree`·`rename-worktree` 가 다룰 수 있는 워크트리 = 그 그룹이 소유한(`worktreeIds`) 것이다.
 * 워크트리 전체 목록을 그대로 쓰면 다른 그룹·프로젝트나 사용자가 직접 만든 워크트리, 본 체크아웃까지 강제 삭제 대상이 된다.
 * 본 체크아웃(`isMainWorktree`)은 소유 목록에 있어도 거부한다.
 */
export function ownedWorktreeName(
  ownedIds: readonly string[],
  worktrees: readonly BoardWorktreeRow[],
): (worktreeId: string) => string | null {
  return (worktreeId) => {
    if (!ownedIds.includes(worktreeId)) return null;
    const row = worktrees.find((worktree) => worktree.id === worktreeId);
    if (row === undefined || row.isMainWorktree === true) return null;
    return row.displayName;
  };
}

/**
 * 사용자 UI 의 `worktree:remove`(결정 44·50) 가 이 그룹의 워크트리를 지울 수 있는가. 지울 수 없으면 사유, 지울 수 있으면 null.
 * 요청의 그룹이 없거나, 그 그룹의 워크트리가 아니거나, 본 체크아웃이면 거부한다. 워크트리 목록에 행이 없어 본 체크아웃인지
 * 알 수 없을 때도 거부한다(`WORKTREE_UNKNOWN`).
 * 그룹은 자기 `worktreeIds` 의 워크트리만 지울 수 있다.
 * 사용자가 대화상자에서 확인하는 경로라 이 규칙을 쓴다. 허브의 `remove-worktree` 명령(확인 없는 강제 삭제)은 `ownedWorktreeName` 으로 모든 그룹에서 더 엄격하다.
 */
export function worktreeRemoveRefusal(input: {
  groupId: string;
  worktreeId: string;
  groups: readonly { id: string; worktreeIds: readonly string[] }[];
  worktrees: readonly BoardWorktreeRow[];
}): string | null {
  const refuse = `${WORKTREE_NOT_OWNED}: ${input.worktreeId}`;
  const group = input.groups.find((candidate) => candidate.id === input.groupId);
  if (group === undefined) return refuse;
  if (!group.worktreeIds.includes(input.worktreeId)) return refuse;
  const row = input.worktrees.find((candidate) => candidate.id === input.worktreeId);
  if (row === undefined) return WORKTREE_UNKNOWN;
  return row.isMainWorktree === true ? refuse : null;
}

/**
 * `worktree:changes` 핸들러의 본문(UX-12). 삭제와 같은 소속 규칙(`worktreeRemoveRefusal`)을 먼저 거치고, 거부되면 `read` 를 부르지 않는다.
 * 조회할 경로는 요청이 아니라 워크트리 목록의 그 워크트리 행(`path`)에서 읽는다 — 렌더러가 넘긴 임의 경로로 git 을 부르지 않는 신뢰 경계다.
 */
export async function worktreeChangesFor(input: {
  groupId: string;
  worktreeId: string;
  groups: readonly { id: string; projectId: string | null; worktreeIds: readonly string[] }[];
  worktrees: readonly (BoardWorktreeRow & { path: string })[];
  read: (path: string) => Promise<WorktreeChanges>;
}): Promise<WorktreeChangesResult> {
  const refusal = worktreeRemoveRefusal(input);
  if (refusal !== null) return { ok: false, error: refusal };
  const row = input.worktrees.find((candidate) => candidate.id === input.worktreeId);
  // 소속 검사가 행의 존재를 이미 보장한다. 이 분기는 `row` 의 타입을 좁혀 경로 없이 git 을 부르지 않게 하려는 것이다.
  if (row === undefined) return { ok: false, error: WORKTREE_UNKNOWN };
  return { ok: true, changes: await input.read(row.path) };
}

export type CommandPlan =
  | { action: 'remove-worktree'; worktreeId: string }
  | { action: 'rename-worktree'; worktreeId: string; name: string }
  | { action: 'remove-session'; sessionId: string; terminalId: string | null }
  | { action: 'rename-session'; sessionId: string; name: string }
  | { action: 'refuse'; reason: string };

/**
 * 요청을 실행 계획으로 바꾼다.
 *
 * - 이미 처리된 요청(status !== 'pending')은 다시 실행하지 않는다(재생 멱등성).
 * - 이름 변경은 빈 이름을 거부한다. 빈 이름을 저장하면 보드에서 카드가 사라진 것처럼 보인다.
 * - 워크트리 삭제·이름 변경은 그 그룹이 소유한 워크트리만 허용한다(`ownedWorktreeName`; 오타 id·남의 워크트리·본 체크아웃 거부).
 * - 세션 삭제는 PTY 를 닫을 수 있으면 닫고, 못 찾으면 실패로 남긴다(조용히 성공 처리하지 않는다).
 */
export function planCommand(record: AgentCommandRecord, context: CommandContext): CommandPlan {
  const name = record.value === null ? '' : record.value.trim();
  switch (record.action) {
    case 'remove-worktree':
      return context.worktreeName(record.target) === null
        ? { action: 'refuse', reason: `${WORKTREE_NOT_OWNED}: ${record.target}` }
        : { action: 'remove-worktree', worktreeId: record.target };
    case 'rename-worktree':
      if (context.worktreeName(record.target) === null) {
        return { action: 'refuse', reason: `${WORKTREE_NOT_OWNED}: ${record.target}` };
      }
      return name === ''
        ? { action: 'refuse', reason: '새 이름이 비어 있습니다' }
        : { action: 'rename-worktree', worktreeId: record.target, name };
    case 'remove-session':
      return { action: 'remove-session', sessionId: record.target, terminalId: context.terminalForSession(record.target) };
    case 'rename-session':
      if (record.target.trim() === '') return { action: 'refuse', reason: '세션 id 가 비어 있습니다' };
      return name === ''
        ? { action: 'refuse', reason: '새 이름이 비어 있습니다' }
        : { action: 'rename-session', sessionId: record.target, name };
    // 새 그룹·새 세션·질의자 요청은 `deps.create`(create-commands)가 실행한다. 그 연결이 없는 호출(그룹 범위 단순 실행기)에서는 조용히 성공시키지 않고 거부로 남긴다.
    case 'create-group':
    case 'create-session':
    case 'create-query':
    case 'remove-query':
    case 'reflect':
    case 'remove-group':
      return { action: 'refuse', reason: `${record.action} 요청을 실행하는 기능이 연결되지 않았습니다` };
  }
}

export const PROJECT_DELETING_FAILURE = '프로젝트를 삭제하는 중입니다.'

/**
 * 프로젝트 삭제를 시작할 때 아직 처리되지 않은(pending) 명령을 모두 실패 처리한 레코드로 바꾼다(검토 H6).
 * 이미 처리된 명령은 건드리지 않는다. 같은 id 로 append 하면 마지막이 이긴다.
 */
export function failPendingCommands(
  records: readonly AgentCommandRecord[],
  reason: string,
  at: string,
): AgentCommandRecord[] {
  return records
    .filter((record) => record.status === 'pending')
    .map((record) => ({ ...record, status: 'failed' as const, result: reason, executedAt: at }))
}

/**
 * 허브의 `remove-worktree` 실행: 커밋하지 않은 변경이 있어도 강제로 지운다(결정 23·36 — 허브가 판단하고 사용자 확인을 따로 받지 않는다).
 * 강제 없이 호출하면 git 이 변경이 있는 워크트리를 거부해 허브 지시문과 어긋난다(검토 04c R-06).
 * 사용자가 화면에서 지우는 `worktree:remove` 는 이 함수를 쓰지 않는다(확인 대화상자가 따로 있다).
 */
export function hubWorktreeRemover(
  worktrees: {
    get(): { worktrees: readonly { id: string; path: string; repoId: string }[] };
    removeWorktree(row: { path: string; repoId: string }, options?: { force?: boolean }): Promise<RunResult<void>>;
  },
  groups: { unlinkWorktree(worktreeId: string): Promise<unknown> },
): (worktreeId: string) => Promise<RunResult<void>> {
  return async (worktreeId) => {
    const row = worktrees.get().worktrees.find((worktree) => worktree.id === worktreeId);
    if (row === undefined) return { ok: false, error: WORKTREE_UNKNOWN };
    const removed = await worktrees.removeWorktree(row, { force: true });
    if (removed.ok) await groups.unlinkWorktree(worktreeId);
    return removed;
  };
}

export type CommandDeps = {
  removeWorktree: (worktreeId: string) => Promise<RunResult<void>>;
  closeTerminal: (terminalId: string) => Promise<RunResult<void>>;
  renameWorktree: (worktreeId: string, name: string) => Promise<void>;
  renameSession: (sessionId: string, name: string) => Promise<void>;
  /** 처리 결과를 같은 id 로 append 한다(상태 전이). */
  append: (record: AgentCommandRecord) => Promise<void>;
  /** 있으면 프로젝트 범위 검사와 create-group·create-session 을 실행한다. 없으면 두 명령은 거부한다. */
  create?: CreateCommandDeps;
};

/** 대기 중인 요청을 순서대로 실행하고 상태를 append 한다. 실패한 요청도 기록해 보드에 남긴다. */
export async function runCommands(
  records: readonly AgentCommandRecord[],
  context: CommandContext,
  deps: CommandDeps,
): Promise<number> {
  let executed = 0;
  for (const record of records) {
    if (record.status !== 'pending') continue;
    const plan = planCommand(record, context);
    const done = async (result: string): Promise<void> => {
      executed += 1;
      await deps.append({ ...record, status: 'done', result, executedAt: new Date().toISOString() });
    };
    const fail = async (reason: string): Promise<void> => {
      executed += 1;
      await deps.append({ ...record, status: 'failed', result: reason, executedAt: new Date().toISOString() });
    };
    if (deps.create !== undefined) {
      const outcome = await runCreateCommand(record, deps.create);
      if (outcome !== null) {
        if (outcome.ok) await done(outcome.result);
        else await fail(outcome.error);
        continue;
      }
    }
    if (plan.action === 'refuse') {
      await fail(plan.reason);
      continue;
    }
    if (plan.action === 'remove-worktree') {
      const removed = await deps.removeWorktree(plan.worktreeId);
      if (removed.ok) await done('워크트리를 삭제했습니다');
      else await fail(removed.error);
      continue;
    }
    if (plan.action === 'rename-worktree') {
      await deps.renameWorktree(plan.worktreeId, plan.name);
      await done(`이름을 ${plan.name} 로 바꿨습니다`);
      continue;
    }
    if (plan.action === 'rename-session') {
      await deps.renameSession(plan.sessionId, plan.name);
      await done(`이름을 ${plan.name} 로 바꿨습니다`);
      continue;
    }
    if (plan.terminalId === null) {
      await fail('종료할 터미널을 찾을 수 없습니다');
      continue;
    }
    const closed = await deps.closeTerminal(plan.terminalId);
    if (closed.ok) await done('세션을 닫았습니다');
    else await fail(closed.error);
  }
  return executed;
}
