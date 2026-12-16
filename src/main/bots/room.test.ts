import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentCommandRecord, AgentMessageRecord, QuestionRecord } from '../../shared/contract/harness.ts';
import { buildRoom, recordedSessionId, type RoomGroup, type RoomInput, type RoomSnapshot } from './room.ts';

const EMPTY: RoomSnapshot = { availability: 'ok', messages: [], questions: [], commands: [] };

function message(over: Partial<AgentMessageRecord> & Pick<AgentMessageRecord, 'id' | 'fromSessionId' | 'toSessionId'>): AgentMessageRecord {
  return {
    type: 'message',
    groupId: 'g1',
    seq: 1,
    at: '2026-12-06T10:00:00.000Z',
    schemaVersion: 1,
    writer: over.fromSessionId,
    body: '본문',
    status: 'delivered',
    createdAt: '2026-12-06T10:00:00.000Z',
    deliveredAt: null,
    failureReason: null,
    resumeAttempted: false,
    ...over,
  };
}

function projectMessage(over: Partial<AgentMessageRecord> & Pick<AgentMessageRecord, 'id' | 'fromSessionId' | 'toSessionId'>): AgentMessageRecord {
  const { groupId: _groupId, ...rest } = message(over);
  return { ...rest, projectId: 'p1' };
}

function command(over: Partial<AgentCommandRecord> & Pick<AgentCommandRecord, 'id' | 'action'>): AgentCommandRecord {
  return {
    type: 'command',
    seq: 1,
    at: '2026-12-06T10:00:00.000Z',
    schemaVersion: 1,
    writer: 'bot-1',
    fromSessionId: 'bot-1',
    target: '',
    value: null,
    status: 'done',
    result: null,
    createdAt: '2026-12-06T10:00:00.000Z',
    executedAt: '2026-12-06T10:00:01.000Z',
    ...over,
  };
}

function question(over: Partial<QuestionRecord> & Pick<QuestionRecord, 'id' | 'sessionId'>): QuestionRecord {
  return {
    type: 'question',
    groupId: 'g1',
    seq: 1,
    at: '2026-12-06T10:00:00.000Z',
    schemaVersion: 1,
    writer: over.sessionId,
    sequence: 1,
    questions: [],
    status: 'pending',
    answer: null,
    createdAt: '2026-12-06T10:00:00.000Z',
    deliveredAt: null,
    answeredAt: null,
    answerAppliedAt: null,
    ...over,
  };
}

const LOGIN: RoomGroup = {
  id: 'g1',
  name: '로그인 화면',
  hubSessionId: 'hub-1',
  sessionNames: { 'impl-1': '구현자', 'impl-2': '구현자2', 'gone-1': '리뷰어' },
  sessionRoles: { 'impl-1': 'implementer', 'impl-2': 'implementer', 'gone-1': 'reviewer' },
};
const PAY: RoomGroup = { id: 'g2', name: '결제', hubSessionId: null, sessionNames: {}, sessionRoles: {} };

function input(over: Partial<RoomInput> = {}): RoomInput {
  return {
    project: { id: 'p1', botSessionId: 'bot-1', knowledgeSessionId: null, querySessions: {} },
    groups: [LOGIN, PAY],
    projectSnapshot: EMPTY,
    groupSnapshots: {},
    sessions: [
      { id: 'bot-1', title: 'Nimbus · Bot' },
      { id: 'hub-1', title: '허브' },
      { id: 'impl-1', title: '아무 제목' },
      { id: 'impl-2', title: '다른 제목' },
      // 사용자가 직접 띄운 세션: 기록 집합에 없다.
      { id: 'user-made', title: '내가 띄움' },
    ],
    ...over,
  };
}

test('참가자는 봇·허브·앱이 기록한 살아 있는 세션·사용자뿐이다(결정 22)', () => {
  const room = buildRoom(input());
  assert.deepEqual(
    room.participants.map((p) => [p.kind, p.name]),
    [
      ['bot', 'Bot'],
      ['hub', '로그인-화면/허브'],
      ['session', '로그인-화면/구현자'],
      ['session', '로그인-화면/구현자2'],
      ['hub', '결제/허브'],
      ['user', '사용자'],
    ],
  );
  // 파일이 없어진 세션(gone-1)과 사용자가 직접 띄운 세션은 후보가 아니다.
  assert.ok(!room.participants.some((p) => p.id === 'gone-1' || p.id === 'user-made'));
});

test('프로젝트 봇 질의자는 Bot/<이름> 참가자다 — 세션 파일이 없어진 기록은 빠진다(질의자세션 2단계)', () => {
  const project = { id: 'p1', botSessionId: 'bot-1', knowledgeSessionId: null, querySessions: { 'q-1': { name: '의존성조사', terminalId: null }, 'q-gone': { name: '끝난조사', terminalId: null } } };
  const room = buildRoom(
    input({ project, sessions: [{ id: 'q-1', title: 'Bot/의존성조사' }] }),
  );
  assert.deepEqual(room.participants.find((p) => p.id === 'q-1'), { id: 'q-1', name: 'Bot/의존성조사', kind: 'querier', groupId: null });
  assert.ok(!room.participants.some((p) => p.id === 'q-gone'));
});

test('허브 세션이 아직 기록되지 않은 그룹도 허브 참가자가 있다', () => {
  const hub = buildRoom(input()).participants.find((p) => p.name === '결제/허브');
  assert.equal(hub?.id, 'hub:g2');
  assert.equal(hub?.groupId, 'g2');
});

test('표시 이름이 저장되어 있지 않으면 역할 라벨 → 세션 제목 순서로 쓴다', () => {
  const group: RoomGroup = { ...LOGIN, sessionNames: {}, sessionRoles: { a: 'planner' } };
  const room = buildRoom(input({ groups: [group], sessions: [{ id: 'a', title: '제목' }] }));
  assert.ok(room.participants.some((p) => p.name === '로그인-화면/기획자'));
  const noRole = buildRoom(input({ groups: [{ ...group, sessionRoles: {} }], sessions: [{ id: 'a', title: '제목' }] }));
  assert.ok(!noRole.participants.some((p) => p.id === 'a'), '기록되지 않은 세션은 제목이 있어도 후보가 아니다');
});

test('줄은 시각순으로 합치고 그룹 범위 id 와 프로젝트 범위 이름을 모두 이름으로 푼다', () => {
  const room = buildRoom(
    input({
      projectSnapshot: {
        ...EMPTY,
        messages: [
          projectMessage({ id: 'm1', fromSessionId: '사용자', toSessionId: 'Bot', body: '로그인 만들어줘', createdAt: '2026-12-06T10:00:01.000Z' }),
          projectMessage({ id: 'm4', fromSessionId: 'Bot', toSessionId: '사용자', body: '그룹을 만들었어요', createdAt: '2026-12-06T10:00:09.000Z' }),
        ],
      },
      groupSnapshots: {
        g1: {
          ...EMPTY,
          messages: [
            message({ id: 'm2', fromSessionId: 'hub-1', toSessionId: 'impl-1', body: '구현해', createdAt: '2026-12-06T10:00:05.000Z' }),
            message({ id: 'm3', fromSessionId: 'impl-1', toSessionId: 'hub-1', body: '끝', createdAt: '2026-12-06T10:00:07.000Z' }),
            message({ id: 'm5', fromSessionId: 'hub-1', toSessionId: '사용자', body: '확인 부탁', createdAt: '2026-12-06T10:00:08.000Z' }),
          ],
        },
      },
    }),
  );
  assert.deepEqual(
    room.entries.map((e) => (e.kind === 'message' ? `${e.from} -> ${e.to}: ${e.body}` : e.kind)),
    [
      '사용자 -> Bot: 로그인 만들어줘',
      '로그인-화면/허브 -> 로그인-화면/구현자: 구현해',
      '로그인-화면/구현자 -> 로그인-화면/허브: 끝',
      '로그인-화면/허브 -> 사용자: 확인 부탁',
      'Bot -> 사용자: 그룹을 만들었어요',
    ],
  );
});

test('프로젝트 범위 --to 는 예약어의 대소문자를 구분하지 않고 이름으로 푼다(결정 27)', () => {
  const room = buildRoom(
    input({ projectSnapshot: { ...EMPTY, messages: [projectMessage({ id: 'm1', fromSessionId: 'bot-1', toSessionId: 'bot' })] } }),
  );
  const entry = room.entries[0];
  assert.equal(entry?.kind === 'message' ? `${entry.from}>${entry.to}` : '', 'Bot>Bot');
});

test('프로젝트 범위 줄의 받는 쪽이 세션 id 면 현재 표시 이름으로 풀리고, 옛 기록의 이름도 그대로 읽힌다(결정 40)', () => {
  const room = buildRoom(
    input({
      projectSnapshot: {
        ...EMPTY,
        messages: [
          projectMessage({ id: 'm1', fromSessionId: '사용자', toSessionId: 'hub-1', createdAt: '2026-12-06T10:00:01.000Z' }),
          projectMessage({ id: 'm2', fromSessionId: '사용자', toSessionId: '로그인-화면/허브', createdAt: '2026-12-06T10:00:02.000Z' }),
        ],
      },
    }),
  );
  assert.deepEqual(
    room.entries.map((e) => (e.kind === 'message' ? e.to : '')),
    ['로그인-화면/허브', '로그인-화면/허브'],
  );
});

test('프로젝트 범위 줄의 받는 세션이 사라졌으면(그룹 삭제·이동) 보낼 때 저장한 이름을 보이고 id 를 드러내지 않는다(결정 48)', () => {
  const gone = projectMessage({ id: 'm1', fromSessionId: '사용자', toSessionId: 'gone-hub-uuid', toName: '로그인-화면/허브', createdAt: '2026-12-06T10:00:01.000Z' });
  const room = buildRoom(input({ groups: [PAY], projectSnapshot: { ...EMPTY, messages: [gone] } }));
  assert.equal(room.entries[0]?.kind === 'message' ? room.entries[0].to : '', '로그인-화면/허브');

  // 현재 이름을 풀 수 있으면 저장된 이름보다 현재 이름이 우선한다.
  const alive = projectMessage({ id: 'm2', fromSessionId: '사용자', toSessionId: 'hub-1', toName: '옛 이름/허브', createdAt: '2026-12-06T10:00:02.000Z' });
  const current = buildRoom(input({ projectSnapshot: { ...EMPTY, messages: [alive] } }));
  assert.equal(current.entries[0]?.kind === 'message' ? current.entries[0].to : '', '로그인-화면/허브');
});

test('recordedSessionId: 세션이 있는 참가자만 id, 사용자와 자리표시 참가자는 null(결정 40)', () => {
  assert.equal(recordedSessionId({ id: 'bot-1', kind: 'bot' }), 'bot-1');
  assert.equal(recordedSessionId({ id: 'bot', kind: 'bot' }), null);
  assert.equal(recordedSessionId({ id: 'hub-1', kind: 'hub' }), 'hub-1');
  assert.equal(recordedSessionId({ id: 'hub:g1', kind: 'hub' }), null);
  assert.equal(recordedSessionId({ id: 'impl-1', kind: 'session' }), 'impl-1');
  assert.equal(recordedSessionId({ id: 'user', kind: 'user' }), null);
});

test('삭제된 세션이 남긴 줄은 저장된 표시 이름으로 계속 보인다', () => {
  const room = buildRoom(
    input({ groupSnapshots: { g1: { ...EMPTY, messages: [message({ id: 'm1', fromSessionId: 'gone-1', toSessionId: 'hub-1' })] } } }),
  );
  const entry = room.entries[0];
  assert.equal(entry?.kind === 'message' ? entry.from : '', '로그인-화면/리뷰어');
});

test('다른 프로젝트·없는 그룹의 상태는 줄이 되지 않는다', () => {
  const room = buildRoom(
    input({
      groups: [LOGIN],
      groupSnapshots: { other: { ...EMPTY, messages: [message({ id: 'x', groupId: 'other', fromSessionId: 'a', toSessionId: 'b' })] } },
    }),
  );
  assert.equal(room.entries.length, 0);
});

test('본문이 문자열이 아닌 손상 레코드는 건너뛰고 나머지를 보인다', () => {
  const bad = { ...message({ id: 'bad', fromSessionId: 'hub-1', toSessionId: 'impl-1' }), body: 42 as unknown as string };
  const room = buildRoom(
    input({ groupSnapshots: { g1: { ...EMPTY, messages: [bad, message({ id: 'ok', fromSessionId: 'hub-1', toSessionId: 'impl-1' })] } } }),
  );
  assert.deepEqual(room.entries.map((e) => e.id), ['g1/ok']);
});

test('전달 상태와 실패 사유가 줄에 실린다', () => {
  const room = buildRoom(
    input({
      groupSnapshots: {
        g1: { ...EMPTY, messages: [message({ id: 'm1', fromSessionId: 'hub-1', toSessionId: 'impl-1', status: 'failed', failureReason: '받는 세션이 없습니다' })] },
      },
    }),
  );
  const entry = room.entries[0];
  assert.equal(entry?.kind === 'message' ? `${entry.status}:${entry.failureReason}` : '', 'failed:받는 세션이 없습니다');
});

test('끝난 create-group 의 --prompt 는 `Bot : @<그룹>/허브 …` 줄이 된다(검토 H1)', () => {
  const room = buildRoom(
    input({
      projectSnapshot: {
        ...EMPTY,
        commands: [
          command({
            id: 'c1',
            action: 'create-group',
            args: { prompt: '로그인 화면을 만들어라' },
            result: 'group=g1 hub=hub-1 name=로그인 화면',
            createdAt: '2026-12-06T10:00:02.000Z',
          }),
        ],
      },
    }),
  );
  assert.deepEqual(room.entries, [
    {
      kind: 'message',
      id: 'cmd:project/c1',
      at: '2026-12-06T10:00:02.000Z',
      from: 'Bot',
      to: '로그인-화면/허브',
      body: '로그인 화면을 만들어라',
      status: 'delivered',
      failureReason: null,
      via: 'create-group',
    },
  ]);
});

test('그룹 이름을 바꿨으면 create-group 줄은 현재 이름을 쓴다', () => {
  const renamed: RoomGroup = { ...LOGIN, name: '로그인 개편' };
  const room = buildRoom(
    input({
      groups: [renamed],
      projectSnapshot: {
        ...EMPTY,
        commands: [command({ id: 'c1', action: 'create-group', args: { prompt: '시작' }, result: 'group=g1 hub=hub-1 name=로그인 화면' })],
      },
    }),
  );
  const entry = room.entries[0];
  assert.equal(entry?.kind === 'message' ? entry.to : '', '로그인-개편/허브');
});

test('끝난 create-session 의 --prompt 는 `<그룹>/허브 : @<그룹>/<표시 이름> …` 줄이 된다', () => {
  const room = buildRoom(
    input({
      groupSnapshots: {
        g1: {
          ...EMPTY,
          commands: [
            command({
              id: 'c2',
              groupId: 'g1',
              action: 'create-session',
              fromSessionId: 'hub-1',
              args: { role: 'implementer', prompt: '폼을 만들어라' },
              result: 'session=impl-2 name=구현자2 worktree=wt-9',
            }),
          ],
        },
      },
    }),
  );
  const entry = room.entries[0];
  assert.equal(
    entry?.kind === 'message' ? `${entry.from}>${entry.to}:${entry.body}:${entry.via}` : '',
    '로그인-화면/허브>로그인-화면/구현자2:폼을 만들어라:create-session',
  );
});

test('끝나지 않았거나 실패했거나 지시가 비었거나 다른 액션인 명령은 줄이 없다', () => {
  const base = { args: { prompt: '지시' }, result: 'group=g1 hub=hub-1 name=로그인 화면' } as const;
  const room = buildRoom(
    input({
      projectSnapshot: {
        ...EMPTY,
        commands: [
          command({ id: 'a', action: 'create-group', ...base, status: 'pending', result: null }),
          command({ id: 'b', action: 'create-group', ...base, status: 'failed' , result: '이미 있는 그룹 이름입니다.' }),
          command({ id: 'c', action: 'create-group', ...base, args: { prompt: '   ' } }),
          command({ id: 'd', action: 'create-group', ...base, args: {} }),
          command({ id: 'e', action: 'remove-worktree', target: 'wt', args: { prompt: '지시' } }),
        ],
      },
    }),
  );
  assert.deepEqual(room.entries, []);
});

test('질문은 보낸 이름과 함께 줄이 되고 답을 기다리는 수를 센다', () => {
  const room = buildRoom(
    input({
      projectSnapshot: {
        ...EMPTY,
        questions: [
          { ...question({ id: 'q1', sessionId: 'bot-1', createdAt: '2026-12-06T10:00:03.000Z' }), groupId: undefined, projectId: 'p1' },
        ],
      },
      groupSnapshots: {
        g1: {
          ...EMPTY,
          questions: [
            question({ id: 'q2', sessionId: 'hub-1', createdAt: '2026-12-06T10:00:04.000Z' }),
            question({ id: 'q3', sessionId: 'hub-1', status: 'answered', createdAt: '2026-12-06T10:00:05.000Z' }),
          ],
        },
      },
    }),
  );
  const cards = room.entries.flatMap((e) => (e.kind === 'question' ? [[e.from, e.groupId, e.question.id]] : []));
  assert.deepEqual(cards, [
    ['Bot', null, 'q1'],
    ['로그인-화면/허브', 'g1', 'q2'],
    ['로그인-화면/허브', 'g1', 'q3'],
  ]);
  assert.equal(room.pendingQuestions, 2);
});

test('버전이 다른 그룹 스냅샷의 질문은 줄과 수에서 빠지고, 같은 그룹의 메시지는 남는다(AI-04 후속)', () => {
  const room = buildRoom(
    input({
      projectSnapshot: {
        ...EMPTY,
        questions: [{ ...question({ id: 'q-bot', sessionId: 'bot-1' }), groupId: undefined, projectId: 'p1' }],
      },
      groupSnapshots: {
        g1: {
          ...EMPTY,
          availability: 'version-mismatch',
          messages: [message({ id: 'm1', fromSessionId: 'hub-1', toSessionId: 'impl-1' })],
          questions: [question({ id: 'q-g1', sessionId: 'hub-1' })],
        },
      },
    }),
  );
  // 프로젝트 범위 질문은 그대로 보이고 센다(D2). 버전이 다른 그룹의 질문은 카드가 없으므로 줄에도 수에도 없다(D1·D3).
  assert.deepEqual(
    room.entries.map((entry) => `${entry.kind}:${entry.id}`),
    ['message:g1/m1', 'question:project/q-bot'],
  );
  assert.equal(room.pendingQuestions, 1);
});

test('같은 시각의 줄은 합친 순서를 지키고 같은 id 가 범위마다 있어도 줄 id 가 겹치지 않는다', () => {
  const at = '2026-12-06T10:00:00.000Z';
  const room = buildRoom(
    input({
      projectSnapshot: { ...EMPTY, messages: [projectMessage({ id: 'same', fromSessionId: '사용자', toSessionId: 'Bot', createdAt: at })] },
      groupSnapshots: { g1: { ...EMPTY, messages: [message({ id: 'same', fromSessionId: 'hub-1', toSessionId: 'impl-1', createdAt: at })] } },
    }),
  );
  assert.deepEqual(room.entries.map((e) => e.id), ['project/same', 'g1/same']);
});

test('보낸 쪽 이름(결정 51): 옮겨진 그룹은 다른 그룹의 세션 이름으로, 그래도 없으면 삭제된 참가자로 보이고 id 는 드러나지 않는다', () => {
  const moved: RoomGroup = {
    id: 'g9',
    name: '옮겨진',
    hubSessionId: 'moved-hub',
    sessionNames: { 'moved-impl': '구현자' },
    sessionRoles: { 'moved-impl': 'implementer' },
  };
  const messages = [
    projectMessage({ id: 'm1', fromSessionId: 'moved-impl', toSessionId: 'Bot', createdAt: '2026-12-06T10:00:01.000Z' }),
    projectMessage({ id: 'm2', fromSessionId: 'moved-hub', toSessionId: 'Bot', createdAt: '2026-12-06T10:00:02.000Z' }),
    projectMessage({ id: 'm3', fromSessionId: '3f0c2d7e-0000-4000-8000-000000000001', toSessionId: 'Bot', createdAt: '2026-12-06T10:00:03.000Z' }),
    projectMessage({ id: 'm4', fromSessionId: 'impl-1', toSessionId: 'Bot', createdAt: '2026-12-06T10:00:04.000Z' }),
  ];
  const froms = (room: ReturnType<typeof buildRoom>): string[] =>
    room.entries.map((entry) => (entry.kind === 'message' ? entry.from : ''));
  const withOthers = buildRoom(input({ otherGroups: [moved], projectSnapshot: { ...EMPTY, messages } }));
  assert.deepEqual(froms(withOthers), ['옮겨진/구현자', '옮겨진/허브', '삭제된 참가자', '로그인-화면/구현자']);
  // 다른 그룹을 모르면(삭제된 그룹) 앞의 둘도 삭제된 참가자다. 이 프로젝트의 참가자는 그대로 현재 이름이다.
  const without = buildRoom(input({ projectSnapshot: { ...EMPTY, messages } }));
  assert.deepEqual(froms(without), ['삭제된 참가자', '삭제된 참가자', '삭제된 참가자', '로그인-화면/구현자']);
  // 다른 그룹의 세션은 참가자가 아니다(방은 이 프로젝트의 것이다).
  assert.equal(withOthers.participants.some((p) => p.name.startsWith('옮겨진')), false);
});

test('보낸 쪽 이름: 이 프로젝트 참가자가 같은 id 를 가지면 그쪽이 먼저다', () => {
  const clash: RoomGroup = { id: 'gx', name: '다른', hubSessionId: null, sessionNames: { 'impl-1': '엉뚱' }, sessionRoles: { 'impl-1': 'planner' } };
  const messages = [projectMessage({ id: 'm1', fromSessionId: 'impl-1', toSessionId: 'Bot' })];
  const room = buildRoom(input({ otherGroups: [clash], projectSnapshot: { ...EMPTY, messages } }));
  assert.equal(room.entries[0]?.kind === 'message' ? room.entries[0].from : '', '로그인-화면/구현자');
});

test('질의자 역할 세션은 kind querier 로 방에 남고 이름은 <그룹>/<이름> 이다', () => {
  const group: RoomGroup = {
    ...LOGIN,
    sessionNames: { 'q-1': '로그인 조사' },
    sessionRoles: { 'q-1': 'querier' },
  };
  const room = buildRoom(input({ groups: [group], sessions: [{ id: 'q-1', title: '로그인 조사' }] }));
  const participant = room.participants.find((p) => p.id === 'q-1');
  assert.equal(participant?.kind, 'querier');
  assert.equal(participant?.name, '로그인-화면/로그인-조사');
  assert.equal(participant?.groupId, group.id);
});
