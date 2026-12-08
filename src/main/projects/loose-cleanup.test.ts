import assert from 'node:assert/strict';
import test from 'node:test';
import type { GroupRecord } from '../state/groups.ts';
import { createLooseGroupCleanup, type WorktreeOutcome } from './loose-cleanup.ts';

type Seed = Partial<GroupRecord> & { id: string };

const group = (seed: Seed): GroupRecord =>
  ({
    name: seed.id,
    note: '',
    hubSessionId: null,
    createdAt: '2026-12-08T00:00:00.000Z',
    worktreeIds: [],
    worktreePaths: {},
    hubTerminalId: null,
    worktreeTerminals: {},
    hubCwd: '',
    worktreeNames: {},
    sessionNames: {},
    projectId: null,
    sessionRoles: {},
    sessionTerminals: {},
    hubRepoId: null,
    ...seed,
  }) as GroupRecord;

/** 가짜 저장소·Orca. 지운 그룹은 목록에서 빠지므로 두 번째 run 이 그것을 다시 만지지 않음을 볼 수 있다. */
function setup(
  seeds: Seed[],
  options: {
    groupError?: string | null;
    projectError?: string | null;
    projectMissing?: boolean;
    outcome?: (worktreeId: string) => WorktreeOutcome | Error;
    removeGroupFails?: string[];
    /** 처음부터 저장돼 있는 지킬 프로젝트 id. */
    kept?: string[];
    /** 지킬 id 저장이 던지게 한다(쓰기 실패). */
    keptWriteFails?: boolean;
    /** 지킬 id 삭제가 던지게 한다(쓰기 실패). */
    keptRemoveFails?: boolean;
  } = {},
) {
  let records = seeds.map(group);
  let kept = options.kept?.slice() ?? [];
  let projectMissing = options.projectMissing ?? false;
  const calls: string[] = [];
  const logs: string[] = [];
  const cleanup = createLooseGroupCleanup({
    groups: { list: () => records.slice(), loadError: () => options.groupError ?? null },
    projects: {
      list: () => (projectMissing ? [] : ([{ id: 'p1' }] as never)),
      loadError: () => options.projectError ?? null,
      missing: () => projectMissing,
    },
    keptProjectIds: {
      list: () => kept.slice(),
      add: (ids) => {
        if (options.keptWriteFails === true) throw new Error('쓸 수 없음');
        kept = [...new Set([...kept, ...ids])];
      },
      remove: (ids) => {
        if (options.keptRemoveFails === true) throw new Error('쓸 수 없음');
        kept = kept.filter((id) => !ids.includes(id));
      },
    },
    removeWorktree: async (groupId, worktreeId) => {
      calls.push(`wt:${groupId}:${worktreeId}`);
      const outcome = options.outcome?.(worktreeId) ?? { status: 'removed' as const };
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
    removeGroup: async (groupId) => {
      calls.push(`group:${groupId}`);
      if (options.removeGroupFails?.includes(groupId) === true) return { ok: false, error: '쓸 수 없음' };
      records = records.filter((record) => record.id !== groupId);
      return { ok: true, error: null };
    },
    log: (message) => logs.push(message),
  });
  return {
    cleanup,
    calls,
    logs,
    ids: () => records.map((record) => record.id),
    savedKept: () => kept.slice(),
    /** projects.json 이 생긴 것처럼 바꾼다(프로젝트 `p1` 이 목록에 나온다). */
    fileAppears: () => {
      projectMissing = false;
    },
  };
}

test('프로젝트가 없는 그룹과 고아 projectId 그룹만 지우고 프로젝트 그룹은 건드리지 않는다', async () => {
  const { cleanup, calls, ids } = setup([
    { id: 'g-null', projectId: null },
    { id: 'g-orphan', projectId: 'p9' },
    { id: 'g-ok', projectId: 'p1' },
  ]);
  const result = await cleanup.run({ orcaReady: false });
  assert.deepEqual(result.removed, ['g-null', 'g-orphan']);
  assert.deepEqual(result.deferred, []);
  assert.deepEqual(calls, ['group:g-null', 'group:g-orphan']);
  assert.deepEqual(ids(), ['g-ok']);
  assert.deepEqual(cleanup.summary(), { groups: 2, kept: 0 });
});

test('기록이 없는 파생 그룹은 목록에 없으므로 아무것도 하지 않는다', async () => {
  const { cleanup, calls } = setup([{ id: 'g-ok', projectId: 'p1' }]);
  assert.deepEqual(await cleanup.run({ orcaReady: true }), { removed: [], kept: [], deferred: [] });
  assert.deepEqual(calls, []);
});

test('Orca 가 없으면 Orca 가 필요한 그룹은 미루고 필요 없는 그룹은 바로 지운다. 연결된 뒤에 미룬 그룹을 지운다', async () => {
  const { cleanup, calls, ids } = setup([
    { id: 'g-plain', projectId: null },
    { id: 'g-wt', projectId: null, worktreeIds: ['wt1'], worktreePaths: { wt1: 'C:/wt/wt1' } },
    { id: 'g-term', projectId: null, hubTerminalId: 't1' },
    { id: 'g-repo', projectId: 'p9', hubRepoId: 'repo-1' },
  ]);
  const first = await cleanup.run({ orcaReady: false });
  assert.deepEqual(first.removed, ['g-plain']);
  assert.deepEqual(first.deferred, ['g-wt', 'g-term', 'g-repo']);
  assert.equal(cleanup.hasDeferred(), true);
  assert.deepEqual(calls, ['group:g-plain']);

  const second = await cleanup.run({ orcaReady: true });
  assert.deepEqual(second.removed, ['g-wt', 'g-term', 'g-repo']);
  assert.deepEqual(second.deferred, []);
  assert.equal(cleanup.hasDeferred(), false);
  assert.deepEqual(ids(), []);
  // 즉시 삭제와 미룬 삭제의 개수는 합쳐서 센다.
  assert.deepEqual(cleanup.summary(), { groups: 4, kept: 0 });
  assert.ok(calls.indexOf('wt:g-wt:wt1') < calls.indexOf('group:g-wt'), '워크트리를 먼저 지우고 그룹을 지운다');
});

test('Orca 가 워크트리 삭제를 거부하면 kept 에 적고 다음 워크트리로 계속하며 그룹은 지운다', async () => {
  const { cleanup, calls, logs, ids } = setup(
    [{ id: 'g1', projectId: null, worktreeIds: ['wt1', 'wt2'], worktreePaths: { wt1: 'C:/wt/wt1', wt2: 'C:/wt/wt2' } }],
    { outcome: (id) => (id === 'wt1' ? { status: 'kept', reason: '미커밋 변경' } : { status: 'removed' }) },
  );
  const result = await cleanup.run({ orcaReady: true });
  assert.deepEqual(result.kept, [{ groupId: 'g1', worktreeId: 'wt1', path: 'C:/wt/wt1', reason: '미커밋 변경' }]);
  assert.deepEqual(result.removed, ['g1']);
  assert.deepEqual(calls, ['wt:g1:wt1', 'wt:g1:wt2', 'group:g1']);
  assert.deepEqual(ids(), []);
  assert.deepEqual(cleanup.summary(), { groups: 1, kept: 1 });
  assert.ok(logs.some((line) => line.includes('C:/wt/wt1') && line.includes('미커밋 변경')), '남긴 워크트리의 경로와 사유를 로그에 남긴다');
});

test('이미 없는 워크트리는 건너뛰고 지운 것으로 세되, 그룹과 워크트리 id 를 로그에 남긴다', async () => {
  const { cleanup, logs } = setup([{ id: 'g1', projectId: null, worktreeIds: ['wt1'] }], { outcome: () => ({ status: 'gone' }) });
  const result = await cleanup.run({ orcaReady: true });
  assert.deepEqual(result.removed, ['g1']);
  assert.deepEqual(result.kept, []);
  assert.equal(logs.length, 1);
  assert.ok((logs[0] ?? '').includes('g1') && (logs[0] ?? '').includes('wt1'), '그룹 id 와 워크트리 id 를 남긴다');
});

test('워크트리 삭제가 던지거나 그룹 삭제가 실패하면 그 그룹은 남기고(다음 시작에 다시) 다른 그룹은 계속 지운다', async () => {
  const { cleanup, logs, ids } = setup(
    [
      { id: 'g-throw', projectId: null, worktreeIds: ['wt-boom'] },
      { id: 'g-fail', projectId: null },
      { id: 'g-ok', projectId: null },
    ],
    { outcome: (id) => (id === 'wt-boom' ? new Error('boom') : { status: 'removed' }), removeGroupFails: ['g-fail'] },
  );
  const result = await cleanup.run({ orcaReady: true });
  assert.deepEqual(result.removed, ['g-ok']);
  assert.deepEqual(ids(), ['g-throw', 'g-fail']);
  assert.equal(logs.length, 2);
  assert.deepEqual(cleanup.summary(), { groups: 1, kept: 0 });
});

test('두 번째 run 은 아무것도 하지 않는다(반복 실행 안전)', async () => {
  const { cleanup, calls } = setup([{ id: 'g1', projectId: null, worktreeIds: ['wt1'] }]);
  await cleanup.run({ orcaReady: true });
  const before = calls.length;
  const again = await cleanup.run({ orcaReady: true });
  assert.deepEqual(again, { removed: [], kept: [], deferred: [] });
  assert.equal(calls.length, before);
  assert.deepEqual(cleanup.summary(), { groups: 1, kept: 0 });
});

test('그룹 저장소나 프로젝트 저장소를 읽지 못했으면 각각 아무것도 지우지 않고 로그만 남긴다', async () => {
  for (const options of [{ groupError: 'groups.json 손상' }, { projectError: 'projects.json 손상' }]) {
    const { cleanup, calls, logs, ids } = setup([{ id: 'g1', projectId: null }, { id: 'g2', projectId: 'p1' }], options);
    const result = await cleanup.run({ orcaReady: true });
    assert.deepEqual(result, { removed: [], kept: [], deferred: [] });
    assert.deepEqual(calls, []);
    assert.deepEqual(ids(), ['g1', 'g2']);
    assert.equal(logs.length, 1);
    assert.match(logs[0] ?? '', /손상/);
    assert.equal(cleanup.hasDeferred(), false);
  }
});

test('projects.json 이 없는데 프로젝트에 속한 그룹이 있으면 아무것도 지우지 않고 로그 한 줄만 남긴다(옛 그룹 포함)', async () => {
  const { cleanup, calls, logs, ids } = setup(
    [{ id: 'g-null', projectId: null }, { id: 'g-wt', projectId: null, worktreeIds: ['wt1'] }, { id: 'g1', projectId: 'p1' }],
    { projectMissing: true },
  );
  for (const orcaReady of [false, true]) {
    const result = await cleanup.run({ orcaReady });
    assert.deepEqual(result, { removed: [], kept: [], deferred: [] });
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(ids(), ['g-null', 'g-wt', 'g1']);
  assert.equal(logs.length, 2, '실행마다 한 줄');
  assert.match(logs[0] ?? '', /projects\.json/);
  assert.equal(cleanup.hasDeferred(), false);
  assert.deepEqual(cleanup.pendingIds(), []);
  assert.deepEqual(cleanup.summary(), { groups: 0, kept: 0 });
});

test('projects.json 이 없어도 projectId 없는 옛 그룹만 있으면 지운다', async () => {
  const { cleanup, calls, logs, ids } = setup([{ id: 'g-a', projectId: null }, { id: 'g-b', projectId: null }], { projectMissing: true });
  assert.deepEqual(cleanup.pendingIds(), ['g-a', 'g-b']);
  const result = await cleanup.run({ orcaReady: true });
  assert.deepEqual(result.removed, ['g-a', 'g-b']);
  assert.deepEqual(calls, ['group:g-a', 'group:g-b']);
  assert.deepEqual(ids(), []);
  assert.deepEqual(logs, []);
  assert.deepEqual(cleanup.summary(), { groups: 2, kept: 0 });
});

test('pendingIds: 지우지 못한 대상 그룹만 돌려주고, 저장 파일을 읽지 못하는 동안은 비운다', async () => {
  const { cleanup } = setup([
    { id: 'g-wt', projectId: null, worktreeIds: ['wt1'] },
    { id: 'g-ok', projectId: 'p1' },
  ]);
  assert.deepEqual(cleanup.pendingIds(), ['g-wt']);
  await cleanup.run({ orcaReady: false });
  assert.deepEqual(cleanup.pendingIds(), ['g-wt']);
  await cleanup.run({ orcaReady: true });
  assert.deepEqual(cleanup.pendingIds(), []);
  for (const options of [{ groupError: 'x' }, { projectError: 'x' }]) {
    assert.deepEqual(setup([{ id: 'g1', projectId: null }], options).cleanup.pendingIds(), []);
  }
});

test('projects.json 이 없어 건너뛸 때 그 그룹들이 가리키던 프로젝트 id 를 저장한다(projectId 없는 그룹은 저장하지 않는다)', async () => {
  const { cleanup, calls, logs, savedKept } = setup(
    [{ id: 'g-null', projectId: null }, { id: 'g1', projectId: 'p-old-1' }, { id: 'g2', projectId: 'p-old-2' }, { id: 'g3', projectId: 'p-old-1' }],
    { projectMissing: true },
  );
  await cleanup.run({ orcaReady: true });
  assert.deepEqual(savedKept(), ['p-old-1', 'p-old-2']);
  assert.deepEqual(calls, []);
  assert.equal(logs.length, 1, '건너뜀 로그 한 줄에 저장 문구가 붙는다');
  assert.match(logs[0] ?? '', /projects\.json.*2개/);
  // 같은 시작을 다시 해도 같은 id 가 한 번만 있다.
  await cleanup.run({ orcaReady: true });
  assert.deepEqual(savedKept(), ['p-old-1', 'p-old-2']);
});

test('저장 파일을 읽지 못했거나 건너뛰지 않는 시작에서는 id 를 저장하지 않는다', async () => {
  for (const options of [{ groupError: '손상' }, { projectError: '손상' }, { projectMissing: true }]) {
    const seeds = options.projectMissing === true ? [{ id: 'g1', projectId: null }] : [{ id: 'g1', projectId: 'p-old' }];
    const { cleanup, savedKept } = setup(seeds, options);
    await cleanup.run({ orcaReady: true });
    assert.deepEqual(savedKept(), []);
  }
  const normal = setup([{ id: 'g-orphan', projectId: 'p9' }]);
  await normal.cleanup.run({ orcaReady: true });
  assert.deepEqual(normal.savedKept(), []);
});

test('id 저장이 실패해도 건너뛰기는 그대로고 로그만 남긴다', async () => {
  const { cleanup, calls, logs, ids } = setup([{ id: 'g1', projectId: 'p-old' }], { projectMissing: true, keptWriteFails: true });
  assert.deepEqual(await cleanup.run({ orcaReady: true }), { removed: [], kept: [], deferred: [] });
  assert.deepEqual(calls, []);
  assert.deepEqual(ids(), ['g1']);
  assert.equal(logs.length, 1);
  assert.match(logs[0] ?? '', /projects\.json.*저장하지 못했습니다/);
});

test('id 저장이 실패해도 같은 프로세스에서 projects.json 이 생긴 뒤 재실행하면 그 그룹을 지우지 않는다', async () => {
  const { cleanup, calls, logs, ids, fileAppears, savedKept } = setup(
    [{ id: 'g-kept', projectId: 'p-old' }, { id: 'g-ok', projectId: 'p1' }, { id: 'g-null', projectId: null }],
    { projectMissing: true, keptWriteFails: true },
  );
  await cleanup.run({ orcaReady: true });
  assert.deepEqual(savedKept(), [], '저장은 실패했다');
  assert.deepEqual(ids(), ['g-kept', 'g-ok', 'g-null']);
  // 같은 실행 중 사용자가 프로젝트를 만들어 projects.json 이 생기고, Orca 가 연결돼 다시 돈다.
  fileAppears();
  logs.length = 0;
  assert.deepEqual(cleanup.pendingIds(), ['g-null'], '저장 실패한 id 도 메모리로 지킨다');
  const second = await cleanup.run({ orcaReady: true });
  assert.deepEqual(second.removed, ['g-null']);
  assert.deepEqual(calls, ['group:g-null']);
  assert.deepEqual(ids(), ['g-kept', 'g-ok']);
  assert.equal(logs.filter((line) => line.includes('p-old')).length, 1);
});

test('어느 그룹도 가리키지 않는 보호 id 는 시작할 때 지운다. 쓰이는 id 는 남긴다', async () => {
  const { cleanup, savedKept, logs } = setup(
    [{ id: 'g-kept', projectId: 'p-old' }, { id: 'g-ok', projectId: 'p1' }],
    { kept: ['p-old', 'p-gone', 'p1'] },
  );
  await cleanup.run({ orcaReady: true });
  assert.deepEqual(savedKept(), ['p-old', 'p1'], 'p-gone 은 가리키는 그룹이 없어 지운다');
  assert.deepEqual(logs.filter((line) => line.includes('p-gone')), []);
  // 다시 불러도 같다.
  await cleanup.run({ orcaReady: true });
  assert.deepEqual(savedKept(), ['p-old', 'p1']);
});

test('보호 id 를 지우지 못해도 자동 삭제는 계속되고 로그만 남는다. 저장 파일을 읽지 못하면 지우지 않는다', async () => {
  const failing = setup([{ id: 'g-null', projectId: null }], { kept: ['p-gone'], keptRemoveFails: true });
  const result = await failing.cleanup.run({ orcaReady: true });
  assert.deepEqual(result.removed, ['g-null']);
  assert.deepEqual(failing.savedKept(), ['p-gone']);
  assert.equal(failing.logs.filter((line) => line.includes('보호 프로젝트 id')).length, 1);

  const broken = setup([{ id: 'g1', projectId: 'p-old' }], { kept: ['p-old', 'p-gone'], projectError: '손상' });
  await broken.cleanup.run({ orcaReady: true });
  assert.deepEqual(broken.savedKept(), ['p-old', 'p-gone'], '건너뛰는 시작에서는 보호 id 를 손대지 않는다');
});

test('보호 로그는 run 을 여러 번 불러도 그룹당 한 줄만 남긴다', async () => {
  const { cleanup, logs } = setup([{ id: 'g-kept', projectId: 'p-old' }, { id: 'g-ok', projectId: 'p1' }], { kept: ['p-old'] });
  await cleanup.run({ orcaReady: false });
  await cleanup.run({ orcaReady: true });
  assert.equal(logs.filter((line) => line.includes('g-kept')).length, 1);
});

test('파일이 생긴 뒤에도 저장된 id 를 가리키는 그룹은 지우지 않고 로그를 남긴다. 저장되지 않은 고아 id 와 projectId 없는 그룹은 지운다', async () => {
  const { cleanup, calls, logs, ids, fileAppears } = setup(
    [
      { id: 'g-kept', projectId: 'p-old' },
      { id: 'g-ok', projectId: 'p1' },
      { id: 'g-orphan', projectId: 'p-other' },
      { id: 'g-null', projectId: null },
    ],
    { projectMissing: true },
  );
  // 첫 시작: 파일이 없어 전부 건너뛰고, 건너뛸 때 그룹들이 가리키던 id 가 저장된다.
  await cleanup.run({ orcaReady: true });
  assert.deepEqual(ids(), ['g-kept', 'g-ok', 'g-orphan', 'g-null']);
  fileAppears();
  // 사용자가 다른 프로젝트를 만들어 파일이 생겼다. 저장된 id(p-old·p1·p-other) 는 모두 지킨다.
  logs.length = 0;
  const second = await cleanup.run({ orcaReady: true });
  assert.deepEqual(second.removed, ['g-null']);
  assert.deepEqual(calls, ['group:g-null']);
  assert.deepEqual(ids(), ['g-kept', 'g-ok', 'g-orphan']);
  assert.equal(logs.filter((line) => line.includes('저장된 프로젝트 id')).length, 2, 'p-old 와 p-other 그룹마다 한 줄(p1 은 실제 프로젝트)');
  assert.deepEqual(cleanup.pendingIds(), []);
});

test('저장된 id 에 없는 고아 id 그룹은 파일이 생긴 뒤 지운다', async () => {
  const { cleanup, ids } = setup(
    [{ id: 'g-kept', projectId: 'p-old' }, { id: 'g-orphan', projectId: 'p-never-saved' }, { id: 'g-ok', projectId: 'p1' }],
    { kept: ['p-old'] },
  );
  assert.deepEqual(cleanup.pendingIds(), ['g-orphan']);
  const result = await cleanup.run({ orcaReady: true });
  assert.deepEqual(result.removed, ['g-orphan']);
  assert.deepEqual(ids(), ['g-kept', 'g-ok']);
});
