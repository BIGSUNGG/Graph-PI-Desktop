import assert from 'node:assert/strict';
import test from 'node:test';
import type { BotsRoomView, RoomParticipant } from '../../shared/contract/bots.ts';
import type { AgentMessageRecord, HarnessSnapshot } from '../../shared/contract/harness.ts';
import type { OrcaRunResult } from '../orca/cli.ts';
import {
  createBotsService,
  planSend,
  projectDeliveryText,
  senderNoticeText,
  type BotsServiceDeps,
  type TargetState,
} from './service.ts';

const BOT: RoomParticipant = { id: 'bot-1', name: 'Bot', kind: 'bot', groupId: null };
const HUB: RoomParticipant = { id: 'hub-1', name: '로그인/허브', kind: 'hub', groupId: 'g1' };
const IMPL: RoomParticipant = { id: 'impl-1', name: '로그인/구현자', kind: 'session', groupId: 'g1' };
const USER: RoomParticipant = { id: 'user', name: '사용자', kind: 'user', groupId: null };
const ROOM: BotsRoomView = { projectId: 'p1', participants: [BOT, HUB, IMPL, USER], entries: [], pendingQuestions: 0 };

const emptySnapshot = (messages: AgentMessageRecord[] = []): HarnessSnapshot => ({
  availability: 'ok',
  groupId: '',
  projectId: 'p1',
  schemaVersion: 1,
  goals: [],
  listItems: [],
  loops: [],
  audits: [],
  todos: [],
  questions: [],
  messages,
  commands: [],
  warnings: [],
}) as unknown as HarnessSnapshot;

const ok = <T,>(result: T): OrcaRunResult<T> => ({ ok: true, result });

type Harness = {
  deps: BotsServiceDeps;
  log: string[];
  records: Map<string, AgentMessageRecord>;
  states: Map<string, TargetState>;
  project: { deleting: unknown };
  reachable: { value: boolean };
  sendResult: { value: OrcaRunResult<void> };
  resumeResult: { value: OrcaRunResult<{ terminalId: string }> };
};

function harness(initial: AgentMessageRecord[] = []): Harness {
  const log: string[] = [];
  const records = new Map(initial.map((m) => [m.id, m]));
  const states = new Map<string, TargetState>([
    ['bot-1', { terminalId: 't-bot', session: { state: 'running' }, cwd: 'C:/ws/p' }],
    ['hub-1', { terminalId: 't-hub', session: { state: 'running' }, cwd: 'C:/ws/p/login' }],
    ['impl-1', { terminalId: null, session: { state: 'idle' }, cwd: 'C:/wt/login' }],
  ]);
  const project = { deleting: null as unknown };
  const reachable = { value: true };
  const sendResult = { value: ok<void>(undefined) as OrcaRunResult<void> };
  const resumeResult = { value: ok({ terminalId: 't-new' }) as OrcaRunResult<{ terminalId: string }> };
  let n = 0;
  const deps: BotsServiceDeps = {
    project: (id) => (id === 'p1' ? { id: 'p1', name: 'Nimbus', deleting: project.deleting } : null),
    orcaReachable: () => reachable.value,
    loadRoom: async (id) => (id === 'p1' ? ROOM : null),
    snapshot: async () => emptySnapshot([...records.values()]),
    append: async (_id, record) => {
      log.push(`append ${record.id} ${record.status}${record.failureReason === null ? '' : ` (${record.failureReason})`}`);
      records.set(record.id, record);
    },
    targetState: async (_id, participant) => states.get(participant.id) ?? { terminalId: null, session: null, cwd: null },
    sendPrompt: async (terminalId, text) => {
      log.push(`send ${terminalId}: ${text}`);
      return sendResult.value;
    },
    resume: async (_id, participant, cwd, prompt) => {
      log.push(`resume ${participant.id} ${cwd}: ${prompt}`);
      return resumeResult.value;
    },
    cliPath: () => 'C:/App/cli.ts',
    now: () => '2026-12-06T10:00:00.000Z',
    newId: () => `m${++n}`,
  };
  return { deps, log, records, states, project, reachable, sendResult, resumeResult };
}

test('planSend: 실행 중이면 터미널로, 터미널을 모르면 실패', () => {
  assert.deepEqual(planSend({ terminalId: 't', session: { state: 'running' }, cwd: null }), { action: 'deliver', terminalId: 't' });
  assert.deepEqual(planSend({ terminalId: null, session: { state: 'running' }, cwd: 'C:/x' }), {
    action: 'fail',
    reason: '실행 중인 받는 세션의 터미널을 찾을 수 없습니다',
  });
});

test('planSend: 꺼져 있으면 같은 폴더로 재개하고 폴더를 모르면 실패(Q-A6)', () => {
  for (const state of ['idle', 'done', 'failed'] as const) {
    assert.deepEqual(planSend({ terminalId: null, session: { state }, cwd: 'C:/x' }), { action: 'resume', cwd: 'C:/x' });
  }
  assert.equal(planSend({ terminalId: null, session: { state: 'idle' }, cwd: null }).action, 'fail');
  assert.equal(planSend({ terminalId: null, session: { state: 'idle' }, cwd: '' }).action, 'fail');
});

test('planSend: 세션 파일이 없으면 터미널만 살아 있을 때(첫 턴 전) 보내고, 아니면 받는 세션이 없다', () => {
  assert.deepEqual(planSend({ terminalId: 't', session: null, cwd: null }), { action: 'deliver', terminalId: 't' });
  assert.deepEqual(planSend({ terminalId: null, session: null, cwd: 'C:/x' }), { action: 'fail', reason: '받는 세션이 없습니다' });
});

test('projectDeliveryText: 보낸 이름과 프로젝트 범위 답장 명령을 한 줄로 담고 줄바꿈을 접는다', () => {
  const text = projectDeliveryText({ projectId: 'p1', cliPath: 'C:/App/cli.ts', fromName: 'Bot', toSessionId: 'hub-1', body: '첫째\n둘째' });
  assert.equal(
    text,
    '[에이전트 메시지] 보낸 이름: Bot — 답장: node "C:/App/cli.ts" say --project "p1" --session "hub-1" --to "Bot" --text "<답장 내용>" — 본문: 「첫째 둘째」',
  );
  assert.ok(!/[\r\n]/.test(text));
});

test('send: @ 없이 보내면 Bot 에게 본문만 전달하고 전달됨으로 정리한다(결정 4)', async () => {
  const h = harness();
  const result = await createBotsService(h.deps).send({ projectId: 'p1', text: '로그인 만들어줘' });
  assert.deepEqual(result, { ok: true, error: null });
  assert.deepEqual(h.log, ['append m1 pending', 'send t-bot: 로그인 만들어줘', 'append m1 delivered']);
  const record = h.records.get('m1');
  assert.equal(record?.fromSessionId, '사용자');
  assert.equal(record?.toSessionId, 'bot-1'); // 받는 쪽은 세션 id 로 저장한다(결정 40)
  assert.equal(record?.toName, 'Bot'); // 그때의 표시 이름도 함께 저장한다(결정 48)
  assert.equal(record?.projectId, 'p1');
  assert.equal(record?.groupId, undefined);
});

test('send: 앞 @이름은 떼고 그 이름의 참가자에게 본문만 보낸다', async () => {
  const h = harness();
  await createBotsService(h.deps).send({ projectId: 'p1', text: '@로그인/허브 진행 상황 알려줘' });
  assert.deepEqual(h.log, ['append m1 pending', 'send t-hub: 진행 상황 알려줘', 'append m1 delivered']);
  assert.equal(h.records.get('m1')?.toSessionId, 'hub-1');
});

test('send: 입력 검사 오류는 기록 없이 끝난다(알 수 없는 이름·@사용자·빈 본문·Orca 없음)', async () => {
  const h = harness();
  const service = createBotsService(h.deps);
  assert.deepEqual(await service.send({ projectId: 'p1', text: '@없는사람 안녕' }), {
    ok: false,
    error: '받는 이름을 찾을 수 없습니다. @ 뒤에서 참가자를 고르세요.',
  });
  assert.deepEqual(await service.send({ projectId: 'p1', text: '@사용자 안녕' }), { ok: false, error: '사용자에게는 보낼 수 없습니다.' });
  assert.deepEqual(await service.send({ projectId: 'p1', text: '@Bot    ' }), { ok: false, error: '보낼 내용이 없습니다.' });
  h.reachable.value = false;
  assert.deepEqual(await service.send({ projectId: 'p1', text: '안녕' }), { ok: false, error: 'Orca 연결이 없어 프롬프트를 보낼 수 없습니다' });
  assert.deepEqual(h.log, []);
});

test('send: 없는 프로젝트와 삭제 중인 프로젝트는 거절한다(H6)', async () => {
  const h = harness();
  const service = createBotsService(h.deps);
  assert.deepEqual(await service.send({ projectId: 'zz', text: '안녕' }), { ok: false, error: '프로젝트를 찾을 수 없습니다.' });
  h.project.deleting = { startedAt: 'x', lastError: null };
  assert.deepEqual(await service.send({ projectId: 'p1', text: '안녕' }), { ok: false, error: '프로젝트를 삭제하는 중입니다.' });
  assert.deepEqual(h.log, []);
});

test('send: 꺼진 대상은 같은 세션으로 재개해 전달하고 재개했다고 기록한다', async () => {
  const h = harness();
  await createBotsService(h.deps).send({ projectId: 'p1', text: '@로그인/구현자 이어서 해' });
  assert.deepEqual(h.log, ['append m1 pending', 'resume impl-1 C:/wt/login: 이어서 해', 'append m1 delivered']);
  assert.equal(h.records.get('m1')?.resumeAttempted, true);
});

test('send: 재개에 실패하면 실패로 정리하고 사유를 `전달하지 못했습니다: …` 로 돌려준다', async () => {
  const h = harness();
  h.resumeResult.value = { ok: false, error: 'orca 가 응답하지 않습니다' };
  const result = await createBotsService(h.deps).send({ projectId: 'p1', text: '@로그인/구현자 이어서 해' });
  assert.deepEqual(result, { ok: false, error: '전달하지 못했습니다: orca 가 응답하지 않습니다' });
  assert.equal(h.records.get('m1')?.status, 'failed');
  assert.equal(h.records.get('m1')?.failureReason, 'orca 가 응답하지 않습니다');
  assert.equal(h.records.get('m1')?.resumeAttempted, true);
});

test('send: 삭제된 세션(파일도 터미널도 없음)은 `받는 세션이 없습니다` 로 실패한다', async () => {
  const h = harness();
  h.states.set('impl-1', { terminalId: null, session: null, cwd: null });
  const result = await createBotsService(h.deps).send({ projectId: 'p1', text: '@로그인/구현자 안녕' });
  assert.deepEqual(result, { ok: false, error: '전달하지 못했습니다: 받는 세션이 없습니다' });
});

test('send: 터미널 전송 실패도 실패로 정리한다', async () => {
  const h = harness();
  h.sendResult.value = { ok: false, error: '터미널이 닫혔습니다' };
  const result = await createBotsService(h.deps).send({ projectId: 'p1', text: '안녕' });
  assert.deepEqual(result, { ok: false, error: '전달하지 못했습니다: 터미널이 닫혔습니다' });
  assert.equal(h.records.get('m1')?.deliveredAt, null);
});

function agentSay(id: string, from: string, to: string, body = '본문'): AgentMessageRecord {
  return {
    type: 'message',
    id,
    projectId: 'p1',
    seq: 1,
    at: '2026-12-06T10:00:00.000Z',
    schemaVersion: 1,
    writer: from,
    fromSessionId: from,
    toSessionId: to,
    body,
    status: 'pending',
    createdAt: '2026-12-06T10:00:00.000Z',
    deliveredAt: null,
    failureReason: null,
    resumeAttempted: false,
  };
}

/** 보낸 세션이 받을 실패 알림의 기대 줄. `names` 는 보낸 세션을 뺀 참가자 이름이다. */
const noticeFor = (senderId: string, toName: string, reason: string, names: string[], body = '본문'): string =>
  senderNoticeText({ projectId: 'p1', cliPath: 'C:/App/cli.ts', senderId, toName, reason, names, body });

/** console.error 를 모아 두고 돌려준다. 알림 실패 로그가 테스트 출력을 어지럽히지 않게 한다. */
async function captureErrors(run: () => Promise<void>): Promise<unknown[][]> {
  const original = console.error;
  const calls: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    calls.push(args);
  };
  try {
    await run();
  } finally {
    console.error = original;
  }
  return calls;
}

test('deliver: 사용자에게 가는 말은 바로 전달됨으로 정리한다(터미널 없음)', async () => {
  const h = harness([agentSay('a1', 'bot-1', '사용자')]);
  await createBotsService(h.deps).deliver('p1');
  assert.deepEqual(h.log, ['append a1 delivered']);
});

test('deliver: 참가자에 없는 이름은 `받는 이름을 찾을 수 없습니다: <이름>` 으로 실패한다', async () => {
  const h = harness([agentSay('a1', 'bot-1', '없는그룹/허브')]);
  await createBotsService(h.deps).deliver('p1');
  assert.deepEqual(h.log, [
    'append a1 failed (받는 이름을 찾을 수 없습니다: 없는그룹/허브)',
    // 에이전트(Bot)가 보낸 메시지라 보낸 세션에 알린다(AX-12). 알림 형식은 `senderNoticeText` 테스트가 고정한다.
    `send t-bot: ${noticeFor('bot-1', '없는그룹/허브', '받는 이름을 찾을 수 없습니다: 없는그룹/허브', ['로그인/허브', '로그인/구현자', '사용자'])}`,
  ]);
});

test('deliver: 에이전트 say 는 보낸 이름과 답장 명령을 붙여 보낸다', async () => {
  const h = harness([agentSay('a1', 'hub-1', 'Bot', '그룹 준비 끝')]);
  await createBotsService(h.deps).deliver('p1');
  assert.equal(
    h.log[0],
    'send t-bot: [에이전트 메시지] 보낸 이름: 로그인/허브 — 답장: node "C:/App/cli.ts" say --project "p1" --session "bot-1" --to "로그인/허브" --text "<답장 내용>" — 본문: 「그룹 준비 끝」',
  );
  assert.equal(h.log[1], 'append a1 delivered');
});

test('deliver: 이름 비교는 예약어 대소문자를 구분하지 않는다(결정 27)', async () => {
  const h = harness([agentSay('a1', 'hub-1', 'bot')]);
  await createBotsService(h.deps).deliver('p1');
  assert.ok(h.log[0]?.startsWith('send t-bot:'));
});

test('deliver: 받는 쪽이 세션 id 인 기록은 이름이 바뀌어도 전달되고 id 그대로 정리된다(결정 40)', async () => {
  const h = harness([agentSay('a1', 'bot-1', 'hub-1', '진행 상황')]);
  // 허브 이름이 바뀐 뒤의 방: 기록은 id 라서 옛 이름에 묶이지 않는다.
  const renamedHub = { ...HUB, name: '회원가입/허브' };
  h.deps.loadRoom = async () => ({ ...ROOM, participants: [BOT, renamedHub, IMPL, USER] });
  await createBotsService(h.deps).deliver('p1');
  assert.ok(h.log[0]?.startsWith('send t-hub:'));
  assert.equal(h.records.get('a1')?.status, 'delivered');
  assert.equal(h.records.get('a1')?.toSessionId, 'hub-1');
});

test('deliver: 받는 쪽이 이름인 옛 기록·하네스 CLI 기록도 전달하고 정리하며 세션 id 로 바꿔 남긴다(결정 40 호환)', async () => {
  const h = harness([agentSay('a1', 'hub-1', 'Bot', '그룹 준비 끝'), agentSay('a2', 'bot-1', '사용자')]);
  await createBotsService(h.deps).deliver('p1');
  assert.equal(h.records.get('a1')?.toSessionId, 'bot-1');
  assert.equal(h.records.get('a1')?.status, 'delivered');
  assert.equal(h.records.get('a2')?.toSessionId, '사용자'); // 사용자에게는 세션 id 가 없다
  assert.equal(h.records.get('a1')?.toName, 'Bot', '이름으로 온 기록을 id 로 바꿀 때 그 이름을 함께 남긴다(결정 48)');
  assert.equal(h.records.get('a2')?.toName, undefined);
});

test('deliver: 받는 세션이 사라져 못 찾으면 실패 사유에 id 대신 저장된 이름을 쓴다(결정 48)', async () => {
  const h = harness([{ ...agentSay('a1', 'bot-1', 'gone-uuid'), toName: '없어진/허브' }]);
  await createBotsService(h.deps).deliver('p1');
  assert.deepEqual(h.log, [
    'append a1 failed (받는 이름을 찾을 수 없습니다: 없어진/허브)',
    `send t-bot: ${noticeFor('bot-1', '없어진/허브', '받는 이름을 찾을 수 없습니다: 없어진/허브', ['로그인/허브', '로그인/구현자', '사용자'])}`,
  ]);
  assert.equal(h.records.get('a1')?.toSessionId, 'gone-uuid');
  assert.equal(h.records.get('a1')?.toName, '없어진/허브');
});

test('deliver: 본문이 문자열이 아닌 손상 레코드만 실패로 정리하고 나머지는 계속한다', async () => {
  const bad = { ...agentSay('a1', 'bot-1', '사용자'), body: 7 as unknown as string };
  const h = harness([bad, agentSay('a2', 'bot-1', '사용자')]);
  await createBotsService(h.deps).deliver('p1');
  assert.deepEqual(h.log, [
    'append a1 failed (메시지 본문(body)이 문자열이 아닙니다)',
    // 문자열이 아닌 본문은 `String(body)` 로 알림에 담는다.
    `send t-bot: ${noticeFor('bot-1', '사용자', '메시지 본문(body)이 문자열이 아닙니다', ['로그인/허브', '로그인/구현자', '사용자'], '7')}`,
    'append a2 delivered',
  ]);
});

test('deliver: 한 메시지에서 던져도 그 메시지만 실패로 정리한다', async () => {
  const h = harness([agentSay('a1', 'hub-1', 'Bot'), agentSay('a2', 'bot-1', '사용자')]);
  h.deps.sendPrompt = async () => {
    throw new Error('pty 가 죽었습니다');
  };
  // 보낸 세션(허브)에 알리려는 전송도 같은 pty 예외로 실패한다 — 로그만 남기고 다음 메시지로 간다(AX-12).
  await captureErrors(() => createBotsService(h.deps).deliver('p1'));
  assert.deepEqual(h.log, ['append a1 failed (pty 가 죽었습니다)', 'append a2 delivered']);
});

test('deliver: 결과 기록이 한 건 실패해도 나머지 메시지는 계속 전달한다(검토 L-6)', async () => {
  const h = harness([agentSay('a1', 'bot-1', '사용자'), agentSay('a2', 'bot-1', '사용자')]);
  const append = h.deps.append;
  let first = true;
  h.deps.append = async (id, record) => {
    if (first) {
      first = false;
      throw new Error('디스크가 가득 찼습니다');
    }
    await append(id, record);
  };
  await captureErrors(() => createBotsService(h.deps).deliver('p1'));
  assert.deepEqual(h.log, ['append a2 delivered']);
  assert.equal(h.records.get('a1')?.status, 'pending');
});

test('deliver: 삭제 중인 프로젝트와 없는 프로젝트는 건너뛴다', async () => {
  const h = harness([agentSay('a1', 'bot-1', '사용자')]);
  h.project.deleting = { startedAt: 'x', lastError: null };
  const service = createBotsService(h.deps);
  await service.deliver('p1');
  await service.deliver('zz');
  assert.deepEqual(h.log, []);
  assert.equal(h.records.get('a1')?.status, 'pending');
});

test('deliver: 같은 프로젝트의 동시 호출은 차례로 돌아 같은 메시지가 두 번 가지 않는다', async () => {
  const h = harness([agentSay('a1', 'hub-1', 'Bot')]);
  const original = h.deps.sendPrompt;
  h.deps.sendPrompt = async (terminalId, text) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return original(terminalId, text);
  };
  const service = createBotsService(h.deps);
  await Promise.all([service.deliver('p1'), service.deliver('p1'), service.deliver('p1')]);
  assert.equal(h.log.filter((line) => line.startsWith('send ')).length, 1);
});

test('senderNoticeText: 받는 이름·사유·보낼 수 있는 이름·다시 보내기 명령·보낸 본문을 한 줄로 담고 줄바꿈을 접는다(AX-12)', () => {
  const text = senderNoticeText({
    projectId: 'p1',
    cliPath: 'C:/App/cli.ts',
    senderId: 'hub-1',
    toName: '없는\n이름',
    reason: '받는 이름을 찾을 수 없습니다: 없는\n이름',
    names: ['Bot', '로그인/구현자', '사용자'],
    body: '첫째\n둘째',
  });
  assert.equal(
    text,
    '[전달 실패] 받는 이름: 없는 이름 — 사유: 받는 이름을 찾을 수 없습니다: 없는 이름 — 보낼 수 있는 이름: Bot, 로그인/구현자, 사용자 — ' +
      '다시 보내기: node "C:/App/cli.ts" say --project "p1" --session "hub-1" --to "<이름>" --text "<내용>" — 보낸 본문: 「첫째 둘째」',
  );
  assert.ok(!/[\r\n]/.test(text));
});

test('deliver: 에이전트가 없는 이름으로 보낸 메시지는 실패를 기록한 뒤 보낸 세션에 사유와 참가자 이름 목록을 알린다(AX-12)', async () => {
  const h = harness([agentSay('a1', 'hub-1', '없는이름', '진행 상황')]);
  await createBotsService(h.deps).deliver('p1');
  assert.deepEqual(h.log, [
    'append a1 failed (받는 이름을 찾을 수 없습니다: 없는이름)',
    'send t-hub: [전달 실패] 받는 이름: 없는이름 — 사유: 받는 이름을 찾을 수 없습니다: 없는이름 — 보낼 수 있는 이름: Bot, 로그인/구현자, 사용자 — ' +
      '다시 보내기: node "C:/App/cli.ts" say --project "p1" --session "hub-1" --to "<이름>" --text "<내용>" — 보낸 본문: 「진행 상황」',
  ]);
  assert.equal(h.records.size, 1, '알림은 메시지 기록으로 남기지 않는다');
});

test('deliver: 보낸 세션이 꺼져 있으면 같은 세션으로 재개해 실패를 알린다(AX-12, 기존 전달 규칙)', async () => {
  const h = harness([agentSay('a1', 'impl-1', '없는이름')]);
  await createBotsService(h.deps).deliver('p1');
  assert.deepEqual(h.log, [
    'append a1 failed (받는 이름을 찾을 수 없습니다: 없는이름)',
    `resume impl-1 C:/wt/login: ${noticeFor('impl-1', '없는이름', '받는 이름을 찾을 수 없습니다: 없는이름', ['Bot', '로그인/허브', '사용자'])}`,
  ]);
});

test('deliver: 사용자가 보낸 글의 실패에는 알림이 없다(입력창·방에만 보인다)', async () => {
  const h = harness([agentSay('a1', '사용자', '없는이름')]);
  await createBotsService(h.deps).deliver('p1');
  assert.deepEqual(h.log, ['append a1 failed (받는 이름을 찾을 수 없습니다: 없는이름)']);

  const sent = harness();
  sent.sendResult.value = { ok: false, error: '터미널이 닫혔습니다' };
  const result = await createBotsService(sent.deps).send({ projectId: 'p1', text: '안녕' });
  assert.deepEqual(result, { ok: false, error: '전달하지 못했습니다: 터미널이 닫혔습니다' });
  assert.deepEqual(sent.log, ['append m1 pending', 'send t-bot: 안녕', 'append m1 failed (터미널이 닫혔습니다)']);
});

test('deliver: 방에서 풀리지 않는 보낸 쪽(없어진 세션)에는 알릴 곳이 없어 알리지 않는다', async () => {
  const h = harness([agentSay('a1', 'gone-session', '없는이름')]);
  await createBotsService(h.deps).deliver('p1');
  assert.deepEqual(h.log, ['append a1 failed (받는 이름을 찾을 수 없습니다: 없는이름)']);
});

test('deliver: 받는 쪽 터미널 전송 실패도 보낸 세션에 알리고 받는 이름은 참가자의 현재 이름이다(AX-12)', async () => {
  const h = harness([agentSay('a1', 'hub-1', 'bot-1', '진행 상황')]);
  h.deps.sendPrompt = async (terminalId, text) => {
    h.log.push(`send ${terminalId}: ${text}`);
    return terminalId === 't-bot' ? { ok: false, error: '터미널이 닫혔습니다' } : ok<void>(undefined);
  };
  await createBotsService(h.deps).deliver('p1');
  assert.equal(h.log.length, 3);
  assert.ok(h.log[0]?.startsWith('send t-bot: [에이전트 메시지]'));
  assert.equal(h.log[1], 'append a1 failed (터미널이 닫혔습니다)');
  assert.equal(h.log[2], `send t-hub: ${noticeFor('hub-1', 'Bot', '터미널이 닫혔습니다', ['Bot', '로그인/구현자', '사용자'], '진행 상황')}`);
});

test('deliver: 같은 배치에서 꺼진 참가자는 한 번만 재개하고 이어서 오는 전송은 재개한 터미널로 보낸다(AX-12)', async () => {
  // 꺼진 봇이 받는 메시지(a1)와 봇이 보낸 실패 메시지의 알림(a2): 메시지로 재개한 봇에게 알림은 재개 터미널로 간다.
  const first = harness([agentSay('a1', 'hub-1', 'Bot', '시작'), agentSay('a2', 'bot-1', '없는이름', '보고')]);
  first.states.set('bot-1', { terminalId: null, session: { state: 'idle' }, cwd: 'C:/ws/p' });
  await createBotsService(first.deps).deliver('p1');
  assert.equal(first.log.filter((line) => line.startsWith('resume ')).length, 1);
  assert.deepEqual(
    first.log.map((line) => line.split(': ')[0]),
    ['resume bot-1 C:/ws/p', 'append a1 delivered', 'append a2 failed (받는 이름을 찾을 수 없습니다', 'send t-new'],
  );
  assert.ok(first.log[3]?.startsWith('send t-new: [전달 실패] 받는 이름: 없는이름'));

  // 반대 순서: 알림으로 재개한 봇이 같은 배치에서 받는 메시지는 재개 터미널로 간다.
  const second = harness([agentSay('a1', 'bot-1', '없는이름', '보고'), agentSay('a2', 'hub-1', 'Bot', '시작')]);
  second.states.set('bot-1', { terminalId: null, session: { state: 'idle' }, cwd: 'C:/ws/p' });
  await createBotsService(second.deps).deliver('p1');
  assert.equal(second.log.filter((line) => line.startsWith('resume ')).length, 1);
  assert.deepEqual(
    second.log.map((line) => line.split(': ')[0]),
    ['append a1 failed (받는 이름을 찾을 수 없습니다', 'resume bot-1 C:/ws/p', 'send t-new', 'append a2 delivered'],
  );
  assert.equal(second.records.get('a2')?.status, 'delivered');
});

test('deliver: 알림 전송이 실패하거나 던져도 로그만 남기고 나머지 메시지는 계속 처리한다(재시도 없음)', async () => {
  for (const mode of ['fail', 'throw'] as const) {
    const h = harness([agentSay('a1', 'hub-1', '없는이름'), agentSay('a2', 'bot-1', '사용자')]);
    let attempts = 0;
    h.deps.sendPrompt = async () => {
      attempts += 1;
      if (mode === 'throw') throw new Error('pty 가 죽었습니다');
      return { ok: false, error: '터미널이 닫혔습니다' };
    };
    const errors = await captureErrors(() => createBotsService(h.deps).deliver('p1'));
    assert.deepEqual(h.log, ['append a1 failed (받는 이름을 찾을 수 없습니다: 없는이름)', 'append a2 delivered'], mode);
    assert.equal(attempts, 1, `${mode}: 알림은 한 번만 시도한다`);
    assert.equal(errors.length, 1, mode);
    assert.equal(errors[0]?.[0], '[bots:deliver] 보낸 세션에 실패를 알리지 못했습니다', mode);
  }
});

test('deliver: 결과 기록이 실패하면 알리지 않고, 다음 주기에 기록이 성공하면 한 번만 알린다(AX-12)', async () => {
  const h = harness([agentSay('a1', 'hub-1', '없는이름')]);
  const append = h.deps.append;
  let broken = true;
  h.deps.append = async (id, record) => {
    if (broken) throw new Error('디스크가 가득 찼습니다');
    await append(id, record);
  };
  const service = createBotsService(h.deps);
  await captureErrors(() => service.deliver('p1'));
  assert.equal(h.log.length, 0, '기록 실패 뒤에는 알림도 없다');
  assert.equal(h.records.get('a1')?.status, 'pending');

  broken = false;
  await service.deliver('p1');
  assert.equal(h.log.filter((line) => line.startsWith('send ')).length, 1);
  assert.equal(h.records.get('a1')?.status, 'failed');
});

test('room: 프로젝트가 없으면 오류, 있으면 방을 돌려준다', async () => {
  const service = createBotsService(harness().deps);
  assert.deepEqual(await service.room('zz'), { ok: false, error: '프로젝트를 찾을 수 없습니다.' });
  assert.deepEqual(await service.room('p1'), { ok: true, room: ROOM });
});

test('tell: 방에 있는 세션은 본문만 보내고 꺼져 있으면 재개한다, 방에 없으면 받는 세션이 없다', async () => {
  const h = harness();
  const service = createBotsService(h.deps);
  assert.equal(await service.tell('p1', 'hub-1', '이어서 진행하라'), null);
  assert.equal(await service.tell('p1', 'impl-1', '이어서 진행하라'), null);
  assert.deepEqual(h.log, ['send t-hub: 이어서 진행하라', 'resume impl-1 C:/wt/login: 이어서 진행하라']);
  assert.equal(await service.tell('p1', 'user-made', 'x'), '받는 세션이 없습니다');
  assert.equal(await service.tell('p1', 'user', 'x'), '받는 세션이 없습니다');
});

test('tell: 없는 프로젝트·삭제 중·Orca 없음·예외는 사유 문자열로 돌려준다', async () => {
  const h = harness();
  const service = createBotsService(h.deps);
  assert.equal(await service.tell('zz', 'hub-1', 'x'), '프로젝트를 찾을 수 없습니다.');
  h.reachable.value = false;
  assert.equal(await service.tell('p1', 'hub-1', 'x'), 'Orca 연결이 없어 프롬프트를 보낼 수 없습니다');
  h.reachable.value = true;
  h.deps.sendPrompt = async () => {
    throw new Error('pty 가 죽었습니다');
  };
  assert.equal(await service.tell('p1', 'hub-1', 'x'), 'pty 가 죽었습니다');
  h.project.deleting = { startedAt: 'x', lastError: null };
  assert.equal(await service.tell('p1', 'hub-1', 'x'), '프로젝트를 삭제하는 중입니다.');
});
