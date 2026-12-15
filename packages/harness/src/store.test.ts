/**
 * 저장소 재생 규칙 회귀 테스트. 실행: `node --test packages/harness/src/store.test.ts`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { GoalRecord } from '../../../src/shared/contract/harness.ts';
import { HARNESS_SCHEMA_VERSION } from '../../../src/shared/contract/harness.ts';
import { makeEnvelope, nextSeq } from './envelope.ts';
import type { RecordPayload } from './records.ts';
import { goalRecord, questionRecord } from './records.ts';
import { createHarnessStore } from './store.ts';
import { stateFile as stateFilePath } from './paths.ts';
import * as barrel from './index.ts';

function goalPayload(objective: string): RecordPayload<GoalRecord> {
  return {
    sessionId: 's1',
    parentListItemId: null,
    parentGoalId: null,
    supersededByGoalId: null,
    objective,
    acceptanceCriteria: [{ id: 'c1', desc: '빌드 통과', passed: false, evidence: null }],
    status: 'active',
    pauseReason: null,
    auditAttemptCount: 0,
    revision: 1,
    loopId: null,
    verifyCmd: null,
    latestAuditId: null,
    createdAt: '2026-11-24T00:00:00.000Z',
    updatedAt: '2026-11-24T00:00:00.000Z',
    completedAt: null,
    completedRevision: null,
    archivedAt: null,
  };
}

function goal(id: string, seq: number, objective: string, revision = 1): GoalRecord {
  return goalRecord({ ...goalPayload(objective), revision }, { id, groupId: 'g1', seq, writer: 's1' });
}

test('append 한 레코드를 read 가 append 순서대로 돌려준다', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'harness-store-'));
  try {
    const store = createHarnessStore({ stateFile: stateFilePath(join(dataDir, 'group-a')) });
    await store.append('g1', goal('goal_1', 1, '첫 목표'));
    await store.append('g1', goal('goal_2', 2, '둘째 목표'));

    const records = await store.read('g1');
    assert.equal(records.length, 2);
    assert.equal(records[0]?.id, 'goal_1');
    assert.equal(records[1]?.id, 'goal_2');
    assert.deepEqual(
      records.map((record) => record.seq),
      [1, 2],
    );
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('같은 id 를 두 번 append 하면 snapshot 은 마지막 레코드를 쓴다', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'harness-store-'));
  try {
    const store = createHarnessStore({ stateFile: stateFilePath(join(dataDir, 'group-a')) });
    await store.append('g1', goal('goal_1', 1, '첫 목표'));
    await store.append('g1', goal('goal_1', 2, '갱신된 목표', 2));

    const snapshot = await store.snapshot('g1');
    assert.equal(snapshot.goals.length, 1);
    assert.equal(snapshot.goals[0]?.objective, '갱신된 목표');
    assert.equal(snapshot.goals[0]?.revision, 2);
    assert.equal(snapshot.groupId, 'g1');
    assert.equal(snapshot.schemaVersion, HARNESS_SCHEMA_VERSION);
    assert.equal(snapshot.availability, 'ok');
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('nextSeqFor 는 파일 안 최대 seq + 1 을 준다', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'harness-store-'));
  try {
    const store = createHarnessStore({ stateFile: stateFilePath(join(dataDir, 'group-a')) });
    assert.equal(await store.nextSeqFor('g1'), 1);
    assert.equal(nextSeq([]), 1);

    await store.append('g1', goal('goal_1', 1, '첫 목표'));
    await store.append('g1', goal('goal_2', 5, '둘째 목표'));

    assert.equal(await store.nextSeqFor('g1'), 6);
    assert.equal(nextSeq(await store.read('g1')), 6);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('questionRecord 가 계약 필수 필드를 채운다', () => {
  const record = questionRecord(
    {
      sessionId: 's1',
      sequence: 1,
      questions: [
        {
          header: 'API',
          question: '어느 API 로 구현할까요?',
          multiSelect: false,
          options: [
            { label: 'REST', description: '단순한 요청·응답' },
            { label: 'GraphQL', description: '단일 엔드포인트' },
          ],
        },
      ],
      status: 'pending',
      answer: null,
      createdAt: '2026-11-24T00:00:00.000Z',
      deliveredAt: null,
      answeredAt: null,
      answerAppliedAt: null,
    },
    { id: 'q1', groupId: 'g1', seq: 1, writer: 's1' },
  );

  assert.equal(record.type, 'question');
  assert.equal(record.schemaVersion, HARNESS_SCHEMA_VERSION);
  assert.equal(record.groupId, 'g1');
  assert.equal(record.writer, 's1');
  assert.equal(record.questions.length, 1);
  assert.equal(record.questions[0]?.header, 'API');
  assert.equal(record.questions[0]?.options.length, 2);
  assert.equal(record.status, 'pending');
  assert.equal(record.answer, null);
});

test('상태 파일은 폴더의 .graph-pi/state.jsonl 이다', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'harness-store-'));
  try {
    const dir = join(dataDir, 'group-a');
    const store = createHarnessStore({ stateFile: stateFilePath(dir) });
    await store.append('g1', goal('goal_1', 1, '첫 목표'));
    await access(join(dir, '.graph-pi', 'state.jsonl'));
    assert.equal(stateFilePath(dir), join(dir, '.graph-pi', 'state.jsonl'));
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('깨진 줄은 건너뛰고 경고 개수만 snapshot 에 남긴다', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'harness-store-'));
  try {
    const file = stateFilePath(join(dataDir, 'group-a'));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `{깨진 줄\n${JSON.stringify(goal('goal_1', 1, '첫 목표'))}\n`, 'utf8');

    const store = createHarnessStore({ stateFile: file });
    const snapshot = await store.snapshot('g1');
    assert.equal(snapshot.goals.length, 1);
    assert.equal(snapshot.warnings.length, 1);
    assert.match(snapshot.warnings[0] ?? '', /1개 레코드를 읽지 못했습니다/u);
    assert.equal((await store.read('g1')).length, 1);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('프로젝트 범위 저장소는 받은 stateFile 경로에 쓰고 snapshot 에 projectId 를 싣는다', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'harness-store-project-'));
  try {
    const file = stateFilePath(join(dataDir, 'root'));
    const store = createHarnessStore({ stateFile: file, scope: 'project' });
    assert.equal(file, join(dataDir, 'root', '.graph-pi', 'state.jsonl'));
    // 파일이 없으면 그룹 범위와 같이 missing — projectId 만 채운다.
    const empty = await store.snapshot('p1');
    assert.equal(empty.availability, 'missing');
    assert.equal(empty.projectId, 'p1');
    assert.equal(empty.groupId, '');

    const record = questionRecord(
      {
        sessionId: 'bot1',
        sequence: 1,
        questions: [{ header: '질문', question: '이름은?', multiSelect: false, options: [] }],
        status: 'pending',
        answer: null,
        createdAt: '2026-12-06T00:00:00.000Z',
        deliveredAt: null,
        answeredAt: null,
        answerAppliedAt: null,
      },
      { id: 'q1', projectId: 'p1', seq: 1, writer: 'bot1' },
    );
    await store.append('p1', record);
    assert.equal(await store.nextSeqFor('p1'), 2);
    const snapshot = await store.snapshot('p1');
    assert.equal(snapshot.availability, 'ok');
    assert.equal(snapshot.projectId, 'p1');
    assert.equal(snapshot.questions.length, 1);
    assert.equal('groupId' in (snapshot.questions[0] ?? {}), false);
    // 그룹 범위 저장소는 같은 id 의 프로젝트 파일을 읽지 않는다(범위가 섞이지 않는다).
    assert.equal((await createHarnessStore({ stateFile: stateFilePath(join(dataDir, 'group-a')) }).snapshot('p1')).availability, 'missing');
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('봉투는 groupId 와 projectId 중 정확히 하나만 허용한다(쓰기)', () => {
  const base = { id: 'x', seq: 1, writer: 'w', type: 'message' } as const;
  const group = makeEnvelope({ ...base, groupId: 'g1' });
  assert.equal(group.groupId, 'g1');
  assert.equal('projectId' in group, false);
  const project = makeEnvelope({ ...base, projectId: 'p1' });
  assert.equal(project.projectId, 'p1');
  assert.equal('groupId' in project, false);
  // 타입을 우회한 입력(JSON 경로)도 런타임이 막는다. 빈 projectId 도 그룹으로 오해될 수 있어 거부한다.
  const loose = (input: object): unknown => makeEnvelope({ ...base, ...input } as Parameters<typeof makeEnvelope>[0]);
  assert.throws(() => loose({ groupId: 'g1', projectId: 'p1' }), /정확히 하나/u);
  assert.throws(() => loose({}), /정확히 하나/u);
  assert.throws(() => loose({ projectId: '' }), /projectId 는 비어 있을 수 없습니다/u);
  assert.throws(() => loose({ groupId: '' }), /groupId 는 비어 있을 수 없습니다/u);
});

test('읽기: groupId·projectId 가 둘 다 있거나 둘 다 없거나 projectId 가 비면 깨진 줄로 센다', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'harness-store-envelope-'));
  try {
    const file = stateFilePath(join(dataDir, 'root'));
    const store = createHarnessStore({ stateFile: file, scope: 'project' });
    await mkdir(dirname(file), { recursive: true });
    const ok = { type: 'message', id: 'm1', projectId: 'p1', seq: 1, at: 'x', schemaVersion: 1, writer: 'w' };
    const lines = [
      JSON.stringify(ok),
      JSON.stringify({ ...ok, id: 'm2', seq: 2, groupId: 'g1' }),
      JSON.stringify({ type: 'message', id: 'm3', seq: 3, at: 'x', schemaVersion: 1, writer: 'w' }),
      JSON.stringify({ ...ok, id: 'm4', seq: 4, projectId: '' }),
    ];
    await writeFile(file, `${lines.join('\n')}\n`, 'utf8');
    assert.equal((await store.read('p1')).length, 1);
    assert.match((await store.snapshot('p1')).warnings[0] ?? '', /3개 레코드를 읽지 못했습니다/u);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('배럴이 envelope·records·store 표면을 다시 내보낸다', () => {
  assert.equal(typeof barrel.makeEnvelope, 'function');
  assert.equal(typeof barrel.nextSeq, 'function');
  assert.equal(typeof barrel.applyRecords, 'function');
  assert.equal(typeof barrel.questionRecord, 'function');
  assert.equal(typeof barrel.createHarnessStore, 'function');
  assert.equal(typeof barrel.createHarnessStore, 'function');
});
