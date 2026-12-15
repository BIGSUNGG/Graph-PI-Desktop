import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  appendEvent,
  foldGroups,
  foldRequests,
  isGroupReflected,
  nextRequestId,
  pageHistory,
  pendingGroups,
  readEvents,
  type WikiEvent,
} from './events.ts';

const by = { sessionId: 'sess-1', role: '작업자' };

function write(page: string, revision: number, at = '2026-12-10T00:00:00.000Z'): WikiEvent {
  return {
    type: 'write',
    at,
    page,
    revision,
    prevRevision: revision - 1 || null,
    by,
    reason: '테스트',
    kr: null,
    anchors: [],
  };
}

test('appendEvent 와 readEvents: 왕복하고 없거나 깨진 줄은 건너뛴다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-events-'));
  try {
    assert.deepEqual(await readEvents(dir), []);
    await appendEvent(dir, write('a', 1));
    await appendEvent(dir, write('a', 2));
    assert.equal((await readEvents(dir)).length, 2);
    await writeFile(join(dir, '.wiki', 'events.jsonl'), 'not json\n{"type":"write"}\n', 'utf8');
    const events = await readEvents(dir);
    assert.equal(events.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('appendEvent 는 .wiki 폴더가 없어도 만들고 개행으로 구분된 한 줄을 덧붙인다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-events-'));
  try {
    await appendEvent(dir, write('a', 1));
    const text = await readFile(join(dir, '.wiki', 'events.jsonl'), 'utf8');
    assert.equal(text.endsWith('\n'), true);
    assert.equal(text.trim().split('\n').length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('foldRequests: 해결 요청은 상태와 답변 페이지로 바뀐다', () => {
  const events: WikiEvent[] = [
    {
      type: 'request',
      at: '2026-12-10T00:00:00.000Z',
      id: 'KR-001',
      question: '인증은 어떻게 하나요?',
      reason: '결정 필요',
      scope: ['auth'],
      page: null,
      by,
    },
    {
      type: 'request',
      at: '2026-12-11T00:00:00.000Z',
      id: 'KR-002',
      question: '배포는 어떻게 하나요?',
      reason: '결정 필요',
      scope: [],
      page: null,
      by,
    },
    {
      type: 'resolve',
      at: '2026-12-12T00:00:00.000Z',
      id: 'KR-001',
      page: 'auth',
      unknown: [],
      by,
    },
  ];
  const records = foldRequests(events);
  assert.equal(records.length, 2);
  assert.equal(records[0]?.status, 'resolved');
  assert.equal(records[0]?.resolvedPage, 'auth');
  assert.equal(records[1]?.status, 'open');
  assert.equal(records[0]?.question, '인증은 어떻게 하나요?');
  assert.equal(records[0]?.requestedBy, 'sess-1');
});

test('nextRequestId: 기존 최대 번호 + 1, 3자리 채움', () => {
  assert.equal(nextRequestId([]), 'KR-001');
  const events: WikiEvent[] = [
    {
      type: 'request',
      at: '2026-12-10T00:00:00.000Z',
      id: 'KR-009',
      question: 'q',
      reason: 'r',
      scope: [],
      page: null,
      by,
    },
    {
      type: 'request',
      at: '2026-12-10T00:00:00.000Z',
      id: 'KR-012',
      question: 'q',
      reason: 'r',
      scope: [],
      page: null,
      by,
    },
  ];
  assert.equal(nextRequestId(events), 'KR-013');
});

test('pageHistory: write 와 archive 만 시간 순으로 남는다', () => {
  const events: WikiEvent[] = [
    write('a', 1, '2026-12-10T00:00:00.000Z'),
    {
      type: 'archive',
      at: '2026-12-11T00:00:00.000Z',
      page: 'a',
      revision: 2,
      prevRevision: 1,
      by,
      reason: '삭제',
    },
    write('b', 1),
  ];
  const history = pageHistory(events, 'a');
  assert.deepEqual(
    history.map((entry) => [entry.rev, entry.type, entry.at, entry.by]),
    [
      [1, 'write', '2026-12-10T00:00:00.000Z', 'sess-1'],
      [2, 'archive', '2026-12-11T00:00:00.000Z', 'sess-1'],
    ],
  );
});

test('foldGroups·pendingGroups·isGroupReflected: 상태 기계', () => {
  const events: WikiEvent[] = [
    {
      type: 'group',
      at: '2026-12-01T00:00:00.000Z',
      groupId: 'G1',
      name: '결제',
      state: 'created',
      by: { actor: 'app' },
    },
    {
      type: 'group',
      at: '2026-12-02T00:00:00.000Z',
      groupId: 'G2',
      name: '인증',
      state: 'created',
      by: { actor: 'app' },
    },
    {
      type: 'group',
      at: '2026-12-03T00:00:00.000Z',
      groupId: 'G1',
      name: '결제',
      state: 'merged',
      by: { actor: 'app' },
      mergeGroupId: 'G3',
      mergeHubSessionId: 'hub-1',
    },
    {
      type: 'group',
      at: '2026-12-04T00:00:00.000Z',
      groupId: 'G2',
      name: '인증',
      state: 'merged',
      by: { actor: 'app' },
      mergeGroupId: 'G3',
      mergeHubSessionId: 'hub-2',
    },
  ];
  let groups = foldGroups(events);
  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.pending, true);
  assert.equal(groups[0]?.mergedAt, '2026-12-03T00:00:00.000Z');
  assert.equal(groups[0]?.mergeHubSessionId, 'hub-1');
  assert.deepEqual(
    pendingGroups(events).map((group) => group.groupId),
    ['G1', 'G2'],
  );
  assert.equal(isGroupReflected(events, 'G1'), false);

  events.push({
    type: 'group',
    at: '2026-12-05T00:00:00.000Z',
    groupId: 'G1',
    name: '결제',
    state: 'reflected',
    by: { actor: 'app' },
    pages: ['pay'],
  });
  events.push({
    type: 'group',
    at: '2026-12-06T00:00:00.000Z',
    groupId: 'G2',
    name: '인증',
    state: 'deleted',
    by: { actor: 'app' },
  });
  groups = foldGroups(events);
  assert.equal(isGroupReflected(events, 'G1'), true);
  assert.equal(isGroupReflected(events, 'G2'), false);
  assert.deepEqual(
    pendingGroups(events).map((group) => group.groupId),
    ['G2'],
  );
  const g1 = groups.find((group) => group.groupId === 'G1');
  assert.equal(g1?.last, 'reflected');
  assert.deepEqual(g1?.reflectedPages, ['pay']);
});

test('prepareDataDir 헬퍼: mkdir 가 불필요해도 appendEvent 가 만든다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-events-'));
  try {
    await mkdir(join(dir, 'sub'), { recursive: true });
    await appendEvent(join(dir, 'sub'), write('a', 1));
    const events = await readEvents(join(dir, 'sub'));
    assert.equal(events.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
