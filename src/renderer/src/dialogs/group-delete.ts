/**
 * 그룹 삭제 확인 대화상자의 규칙(UX-10). 화면(`GroupDeleteDialog.tsx`)은 이 모듈의 결과를 그리기만 한다.
 * - 행 목록: 열릴 때 한 번 정한다(워크트리를 하나 지우면 main 이 그룹에서 연결을 끊어 다시 계산하면 지운 행이 사라진다).
 * - 확인 요약: 행마다 미커밋 변경(`worktree:changes`)과 그룹의 실행 중 세션(렌더러가 받아 둔 세션 목록)을 경고 문구로 바꾼다.
 * - 삭제 순서: Orca 에 있는 행을 차례로 지우고 첫 실패에서 멈춘다. 다 지우면 그룹을 지운다. 다시 누르면 이미 지운 행은 건너뛴다.
 */
import type { GroupDeletePreviewResult, MutationResult } from '../../../shared/contract/index.ts';
import { REQUEST_FAILED_MESSAGE } from './invoke.ts';
import type { ChangesState } from './worktree-changes.ts';

export type DeleteRow = { id: string; name: string; branch: string; missing: boolean };

/** `삭제` 를 누른 뒤 행에 남는 표시. 없으면 아직 남은 행이다. */
export type RowOutcome = 'removed' | 'failed';
export type RowOutcomes = Readonly<Record<string, RowOutcome>>;

/**
 * 그룹이 기록한 워크트리 id 마다 Orca 행을 찾아 목록을 만든다(선택된 그룹이 아니어도 지울 수 있어야 하므로 보이는 목록을 쓰지 않는다).
 * 이름은 그룹이 기록한 이름 → Orca 표시 이름 → id 순이고, Orca 에 없으면 `missing` 이다.
 */
export function deleteRowsOf(
  group: { worktreeIds: readonly string[]; worktreeNames: Readonly<Record<string, string>> },
  worktrees: readonly { id: string; displayName: string; branch: string }[],
): DeleteRow[] {
  return group.worktreeIds.map((id) => {
    const found = worktrees.find((worktree) => worktree.id === id);
    return { id, name: group.worktreeNames[id] ?? found?.displayName ?? id, branch: found?.branch ?? '', missing: found === undefined };
  });
}

/* ── 확인 요약 ─────────────────────────────────────────────────── */

export type ChangesSummary = {
  /** 하나라도 확인 중이면 true. 이 동안 `삭제` 를 막는다. */
  checking: boolean;
  /** 아직 남은 행 가운데 미커밋 변경이 있는 것의 이름(목록 순서). */
  dirty: string[];
  /** 아직 남은 행 가운데 변경 여부를 읽지 못한 것. */
  unchecked: { name: string; reason: string }[];
};

/** Orca 에 있는 행만 센다. 이미 지운 행은 경고에서 뺀다. 답이 아직 없는 행은 확인 중이다. */
export function summarizeChanges(
  rows: readonly DeleteRow[],
  changes: Readonly<Record<string, ChangesState | undefined>>,
  outcomes: RowOutcomes,
): ChangesSummary {
  const summary: ChangesSummary = { checking: false, dirty: [], unchecked: [] };
  for (const row of rows) {
    if (row.missing) continue;
    const state = changes[row.id] ?? 'checking';
    if (state === 'checking') summary.checking = true;
    if (outcomes[row.id] === 'removed') continue;
    if (state !== 'checking' && state.kind === 'dirty') summary.dirty.push(row.name);
    if (state !== 'checking' && state.kind === 'unchecked') summary.unchecked.push({ name: row.name, reason: state.reason });
  }
  return summary;
}

export function dirtyWarning(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  return `미커밋 변경이 있는 워크트리 ${names.length}개(${names.join(', ')}). 이 상태에서는 삭제가 거부될 수 있으니 먼저 커밋하거나 정리하세요.`;
}

export function uncheckedWarning(items: readonly { name: string; reason: string }[]): string | null {
  if (items.length === 0) return null;
  const list = items.map((item) => `${item.name}: ${item.reason}`).join(', ');
  return `미커밋 변경을 확인하지 못한 워크트리 ${items.length}개(${list}). 변경이 있으면 삭제가 거부될 수 있습니다.`;
}

/** 행 하나의 표시. `checking` 은 글자만, 나머지는 알약이다. */
export type RowMark = { kind: 'checking' | 'missing' | 'removed' | 'failed' | 'dirty' | 'unchecked'; label: string; title?: string };

export function rowMarks(row: DeleteRow, change: ChangesState | undefined, outcome: RowOutcome | undefined): RowMark[] {
  if (row.missing) return [{ kind: 'missing', label: '없음' }];
  if (outcome === 'removed') return [{ kind: 'removed', label: '지움' }];
  const marks: RowMark[] = [];
  const state = change ?? 'checking';
  if (state === 'checking') marks.push({ kind: 'checking', label: '확인 중' });
  else if (state.kind === 'dirty') marks.push({ kind: 'dirty', label: '미커밋' });
  else if (state.kind === 'unchecked') marks.push({ kind: 'unchecked', label: '확인 못 함', title: state.reason });
  if (outcome === 'failed') marks.push({ kind: 'failed', label: '실패' });
  return marks;
}

/* ── 실행 중 세션 ──────────────────────────────────────────────── */

export type SessionsState = 'checking' | { kind: 'ok'; total: number; running: number; unreflectedWiki: boolean } | { kind: 'unchecked'; reason: string };

export const SESSIONS_UNCHECKED_FALLBACK = '세션을 읽지 못했습니다';

/**
 * 열 때 한 번 부른 `group:delete-preview` 의 답(null = IPC 실패)을 세션 상태로 바꾼다. 실행 중 = `state === 'running'`(허브 세션 포함, 보드·사이드바와 같은 판정)은 main 이 센다.
 * 읽지 못하면 0 으로 읽지 않고 확인 못 함(`unchecked`)이다. 답이 오기 전의 `checking` 은 대화상자가 들고 있다.
 * 이 조회는 사용자 상태를 바꾸지 않는다: `pi:sessions` 는 허브를 되살리는(`ensureHub`) 부수효과가 있고 그룹의 세션을 렌더러에 밀어 지운 뒤에도 사이드바에 남게 한다.
 */
export function sessionsStateOf(result: GroupDeletePreviewResult | null): SessionsState {
  if (result === null) return { kind: 'unchecked', reason: REQUEST_FAILED_MESSAGE };
  if (!result.ok) return { kind: 'unchecked', reason: result.error || SESSIONS_UNCHECKED_FALLBACK };
  return { kind: 'ok', total: result.totalSessions, running: result.runningSessions, unreflectedWiki: result.unreflectedWiki };
}

export const UNREFLECTED_WIKI_WARNING = '이 그룹의 위키는 아직 Root 위키에 반영되지 않았습니다. 삭제하면 그룹 위키도 함께 지워집니다.';

export function unreflectedWikiWarning(sessions: SessionsState): string | null {
  return sessions !== 'checking' && sessions.kind === 'ok' && sessions.unreflectedWiki ? UNREFLECTED_WIKI_WARNING : null;
}

export function runningSessionsWarning(sessions: SessionsState): string | null {
  if (sessions === 'checking') return null;
  if (sessions.kind === 'unchecked') return `실행 중 세션을 확인하지 못했습니다(${sessions.reason})`;
  if (sessions.running === 0) return null;
  return `실행 중인 세션이 ${sessions.running}개 있습니다. 그룹을 지우면 이 그룹의 터미널이 닫혀 응답이 끊깁니다.`;
}

/* ── 삭제 실행·부분 실패 ───────────────────────────────────────── */

/** 마침표로 끝나는 사유 뒤에 마침표를 또 붙이지 않는다. */
function sentence(reason: string): string {
  return reason.trim().replace(/[.。]+$/u, '');
}

/** 첫 실패에서 멈춘 문구: 실패한 것·사유, 지운 것, 남은 것(실패한 것과 아직 시도하지 않은 것), 그룹이 남았다는 것, 이어 지운다는 것. */
export function groupDeleteStopMessage(input: {
  failedName: string;
  reason: string;
  removed: readonly string[];
  remaining: readonly string[];
}): string {
  const removed = input.removed.length === 0 ? '없음' : input.removed.join(', ');
  return (
    `워크트리 ${input.failedName} 삭제에 실패해 멈췄습니다: ${sentence(input.reason)}. ` +
    `지운 워크트리: ${removed}. 남은 워크트리: ${input.remaining.join(', ')}. ` +
    '그룹은 남아 있습니다. 다시 삭제를 누르면 남은 워크트리부터 이어서 지웁니다.'
  );
}

/** 워크트리는 모두 지웠는데 그룹을 지우지 못한 문구. 지운 워크트리가 없으면(워크트리 없는 그룹) 그룹 실패만 알린다. */
export function groupOnlyStopMessage(removedCount: number, reason: string): string {
  if (removedCount === 0) return `그룹을 지우지 못했습니다: ${sentence(reason)}.`;
  return `워크트리 ${removedCount}개는 모두 지웠지만 그룹을 지우지 못했습니다: ${sentence(reason)}. 다시 삭제를 누르면 그룹만 지웁니다.`;
}

export type Mutation = { ok: true } | { ok: false; reason: string };

/** `MutationResult`(null = IPC 실패)를 사유가 있는 결과로 바꾼다. */
export function mutationOf(result: MutationResult | null, fallback: string): Mutation {
  if (result === null) return { ok: false, reason: REQUEST_FAILED_MESSAGE };
  if (!result.ok) return { ok: false, reason: result.error || fallback };
  return { ok: true };
}

export type GroupDeleteDeps = {
  removeWorktree: (worktreeId: string) => Promise<Mutation>;
  deleteGroup: () => Promise<Mutation>;
  onRemoved: (worktreeId: string) => void;
  onFailed: (worktreeId: string) => void;
};

export type GroupDeleteResult = { kind: 'deleted' } | { kind: 'stopped'; message: string };

/**
 * Orca 에 있는 행을 목록 순서로 하나씩 지우고, 다 지우면 그룹을 지운다. 첫 실패에서 멈추고 다른 행을 계속 지우지 않는다.
 * `alreadyRemoved` 의 행은 건너뛴다(이어서 삭제). 그 행을 빼고 다 지웠다면 그룹만 지운다.
 */
export async function runGroupDelete(
  rows: readonly DeleteRow[],
  alreadyRemoved: ReadonlySet<string>,
  deps: GroupDeleteDeps,
): Promise<GroupDeleteResult> {
  const gone = new Set(alreadyRemoved);
  const deletable = rows.filter((row) => !row.missing);
  for (const row of deletable) {
    if (gone.has(row.id)) continue;
    const removed = await deps.removeWorktree(row.id);
    if (!removed.ok) {
      deps.onFailed(row.id);
      return {
        kind: 'stopped',
        message: groupDeleteStopMessage({
          failedName: row.name,
          reason: removed.reason,
          removed: deletable.filter((item) => gone.has(item.id)).map((item) => item.name),
          remaining: deletable.filter((item) => !gone.has(item.id)).map((item) => item.name),
        }),
      };
    }
    gone.add(row.id);
    deps.onRemoved(row.id);
  }
  const deleted = await deps.deleteGroup();
  if (!deleted.ok) return { kind: 'stopped', message: groupOnlyStopMessage(deletable.filter((row) => gone.has(row.id)).length, deleted.reason) };
  return { kind: 'deleted' };
}
