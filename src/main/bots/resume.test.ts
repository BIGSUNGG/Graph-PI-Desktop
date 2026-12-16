import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import type { OrcaRunResult } from '../orca/cli.ts';
import type { LaunchRequest } from '../pi/launch.ts';
import { createRoleResumer, type RoleResumerDeps } from './resume.ts';

type Group = ReturnType<RoleResumerDeps['groups']['list']>[number];

const group = (patch: Partial<Group>): Group =>
  ({
    id: 'g1',
    name: '로그인',
    projectId: 'p1',
    hubSessionId: 'hub-1',
    hubCwd: 'C:/ws/p/group_login',
    sessionRoles: { 'impl-1': 'implementer' },
    sessionNames: { 'impl-1': '구현자' },
    ...patch,
  }) as unknown as Group;

function setup(launchResult: OrcaRunResult<{ sessionId: string; terminalId: string }> = { ok: true, result: { sessionId: 's', terminalId: 't-new' } }) {
  const log: string[] = [];
  const requests: LaunchRequest[] = [];
  // 저장한 터미널을 읽는 쪽(recordedTerminal)이 쓰도록 setter 가 상태를 바꾼다.
  const state = { botTerminalId: null as string | null, hubTerminalId: null as string | null, sessionTerminals: {} as Record<string, string>, querySessions: {} as Record<string, { name: string; terminalId: string | null }> };
  const deps: RoleResumerDeps = {
    projects: {
      get: (id) =>
        id === 'p1'
          ? ({ id: 'p1', name: 'Nimbus', folder: 'C:/ws/p', botSessionId: 'bot-1', botTerminalId: state.botTerminalId, knowledgeSessionId: null, knowledgeTerminalId: null, querySessions: state.querySessions } as unknown as ReturnType<
              RoleResumerDeps['projects']['get']
            >)
          : null,
      setBot: async (id, bot) => {
        log.push(`setBot ${id} ${bot.sessionId} ${bot.terminalId}`);
        state.botTerminalId = bot.terminalId;
      },
      setKnowledge: async (id, knowledge) => {
        log.push(`setKnowledge ${id} ${knowledge.sessionId ?? 'null'} ${knowledge.terminalId ?? 'null'}`);
      },
      setQuerySession: async (id, sessionId, entry) => {
        log.push(`setQuerySession ${id} ${sessionId} ${entry.terminalId ?? 'null'}`);
        state.querySessions[sessionId] = entry;
      },
    },
    groups: {
      list: () => [
        group({ hubTerminalId: state.hubTerminalId, sessionTerminals: state.sessionTerminals }),
        group({ id: 'g2', projectId: 'p2', hubSessionId: 'other-hub' }),
      ],
      setHubTerminal: async (id, terminalId) => {
        log.push(`setHubTerminal ${id} ${terminalId}`);
        state.hubTerminalId = terminalId;
      },
      setSessionTerminal: async (id, sessionId, terminalId) => {
        log.push(`setSessionTerminal ${id} ${sessionId} ${terminalId}`);
        state.sessionTerminals = { ...state.sessionTerminals, [sessionId]: terminalId };
      },
    },
    launch: async (req) => {
      requests.push(req);
      return launchResult;
    },
    sendPrompt: async (terminalId, text) => {
      log.push(`send ${terminalId}: ${text}`);
      return { ok: true, result: undefined };
    },
  };
  return { deps, log, requests, state };
}

function briefs(requests: LaunchRequest[]) {
  return requests.map(({ scope: _scope, ...rest }) => rest);
}

test('봇: 프로젝트 폴더에서 같은 세션 id 로 재개하고 새 터미널을 프로젝트에 저장한다', async () => {
  const { deps, log, requests } = setup();
  const result = await createRoleResumer(deps).resume({ projectId: 'p1', sessionId: 'bot-1', cwd: null, prompt: '이어서' });
  assert.deepEqual(result, { ok: true, result: { terminalId: 't-new' } });
  assert.deepEqual(briefs(requests), [{ role: 'bot', cwd: join('C:/ws/p', 'root'), title: 'Nimbus · Bot', sessionId: 'bot-1', resume: { prompt: '이어서' } }]);
  assert.deepEqual(requests[0]?.scope, { projectDir: 'C:/ws/p', groupDir: null, stateDir: join('C:/ws/p', 'root') });
  assert.deepEqual(log, ['setBot p1 bot-1 t-new']);
});

test('프로젝트 질의자: 프로젝트 폴더에서 재개하고 querySessions 에 새 터미널을 기록한다(질의자세션 2단계)', async () => {
  const { deps, log, requests, state } = setup();
  state.querySessions['q-1'] = { name: '의존성조사', terminalId: null };
  const result = await createRoleResumer(deps).resume({ projectId: 'p1', sessionId: 'q-1', cwd: null, prompt: '이어서' });
  assert.deepEqual(result, { ok: true, result: { terminalId: 't-new' } });
  assert.deepEqual(briefs(requests), [{ role: 'querier', cwd: join('C:/ws/p', 'root'), title: 'Bot/의존성조사', sessionId: 'q-1', resume: { prompt: '이어서' } }]);
  assert.deepEqual(log, ['setQuerySession p1 q-1 t-new']);
  assert.deepEqual(state.querySessions['q-1'], { name: '의존성조사', terminalId: 't-new' });
});

test('허브: 그룹 폴더에서 재개하고 허브 터미널을 그룹에 저장한다', async () => {
  const { deps, log, requests } = setup();
  await createRoleResumer(deps).resume({ projectId: 'p1', sessionId: 'hub-1', cwd: null, prompt: '이어서' });
  assert.deepEqual(briefs(requests), [{ role: 'hub', cwd: 'C:/ws/p/group_login', title: '로그인/허브', sessionId: 'hub-1', resume: { prompt: '이어서' } }]);
  assert.deepEqual(requests[0]?.scope, { projectDir: 'C:/ws/p', groupDir: 'C:/ws/p/group_login', stateDir: 'C:/ws/p/group_login' });
  assert.deepEqual(log, ['setHubTerminal g1 t-new']);
});

test('역할 세션: 받은 cwd 로 재개하고 저장한 이름을 제목에 쓴다', async () => {
  const { deps, log, requests } = setup();
  await createRoleResumer(deps).resume({ projectId: 'p1', sessionId: 'impl-1', cwd: 'C:/wt/login', prompt: '이어서' });
  assert.deepEqual(briefs(requests), [
    { role: 'implementer', cwd: 'C:/wt/login', title: '로그인/구현자', sessionId: 'impl-1', resume: { prompt: '이어서' } },
  ]);
  assert.deepEqual(log, ['setSessionTerminal g1 impl-1 t-new']);
});

test('역할 세션: 저장한 이름이 없으면 역할 이름을 쓰고 cwd 를 모르면 재개하지 않는다', async () => {
  const { deps, requests } = setup();
  deps.groups.list = () => [group({ sessionNames: {} })];
  const resumer = createRoleResumer(deps);
  await resumer.resume({ projectId: 'p1', sessionId: 'impl-1', cwd: 'C:/wt/login', prompt: 'x' });
  assert.equal(requests[0]?.title, '로그인/구현자');
  assert.deepEqual(await resumer.resume({ projectId: 'p1', sessionId: 'impl-1', cwd: null, prompt: 'x' }), {
    ok: false,
    error: '받는 세션의 작업 경로를 알 수 없습니다',
  });
  assert.equal(requests.length, 1);
});

test('기록에 없는 세션·다른 프로젝트의 세션·없는 프로젝트는 재개하지 않는다(결정 22·35)', async () => {
  const { deps, requests } = setup();
  const resumer = createRoleResumer(deps);
  const missing = { ok: false, error: '받는 세션이 없습니다' };
  assert.deepEqual(await resumer.resume({ projectId: 'p1', sessionId: 'user-made', cwd: 'C:/ws/p', prompt: 'x' }), missing);
  assert.deepEqual(await resumer.resume({ projectId: 'p1', sessionId: 'other-hub', cwd: 'C:/x', prompt: 'x' }), missing);
  assert.deepEqual(await resumer.resume({ projectId: 'zz', sessionId: 'bot-1', cwd: null, prompt: 'x' }), missing);
  assert.equal(requests.length, 0);
});

test('실행 실패는 터미널을 저장하지 않고 사유를 그대로 돌려준다', async () => {
  const { deps, log } = setup({ ok: false, error: 'orca 가 응답하지 않습니다' });
  const result = await createRoleResumer(deps).resume({ projectId: 'p1', sessionId: 'bot-1', cwd: null, prompt: 'x' });
  assert.deepEqual(result, { ok: false, error: 'orca 가 응답하지 않습니다' });
  assert.deepEqual(log, []);
});

test('던져진 예외는 실패 결과로 바꾼다', async () => {
  const { deps } = setup();
  deps.launch = async () => {
    throw new Error('디스크가 가득 찼습니다');
  };
  const result = await createRoleResumer(deps).resume({ projectId: 'p1', sessionId: 'bot-1', cwd: null, prompt: 'x' });
  assert.deepEqual(result, { ok: false, error: '디스크가 가득 찼습니다' });
});

test('같은 세션을 동시에 두 번 재개하면 한 번만 띄우고 두 번째는 새 터미널로 프롬프트만 보낸다(검토 M-3)', async () => {
  const { deps, log, requests } = setup();
  const launch = deps.launch;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  deps.launch = async (req) => {
    await gate;
    return launch(req);
  };
  const resumer = createRoleResumer(deps);
  const first = resumer.resume({ projectId: 'p1', sessionId: 'bot-1', cwd: null, prompt: '첫째' });
  const second = resumer.resume({ projectId: 'p1', sessionId: 'bot-1', cwd: null, prompt: '둘째' });
  release();
  assert.deepEqual(await first, { ok: true, result: { terminalId: 't-new' } });
  assert.deepEqual(await second, { ok: true, result: { terminalId: 't-new' } });
  assert.equal(requests.length, 1);
  assert.deepEqual(log, ['setBot p1 bot-1 t-new', 'send t-new: 둘째']);
});

test('앞선 재개가 실패하면 기다리던 호출이 다시 띄워 본다(검토 M-3)', async () => {
  const { deps, requests } = setup({ ok: false, error: 'orca 가 응답하지 않습니다' });
  const resumer = createRoleResumer(deps);
  const first = resumer.resume({ projectId: 'p1', sessionId: 'bot-1', cwd: null, prompt: 'a' });
  const second = resumer.resume({ projectId: 'p1', sessionId: 'bot-1', cwd: null, prompt: 'b' });
  assert.equal((await first).ok, false);
  assert.equal((await second).ok, false);
  assert.equal(requests.length, 2);
});

test('다른 세션의 재개는 서로 기다리지 않는다(검토 M-3)', async () => {
  const { deps, requests } = setup();
  const resumer = createRoleResumer(deps);
  await Promise.all([
    resumer.resume({ projectId: 'p1', sessionId: 'bot-1', cwd: null, prompt: 'a' }),
    resumer.resume({ projectId: 'p1', sessionId: 'hub-1', cwd: null, prompt: 'b' }),
    resumer.resume({ projectId: 'p1', sessionId: 'impl-1', cwd: 'C:/wt', prompt: 'c' }),
  ]);
  assert.deepEqual(requests.map((req) => req.role).sort(), ['bot', 'hub', 'implementer']);
});

test('이미 기록된 터미널이 있어도 호출 전과 같으면 그대로 다시 띄운다(죽은 터미널 재개)', async () => {
  const { deps, requests, state } = setup();
  state.botTerminalId = 't-dead';
  await createRoleResumer(deps).resume({ projectId: 'p1', sessionId: 'bot-1', cwd: null, prompt: 'x' });
  assert.equal(requests.length, 1);
  assert.equal(state.botTerminalId, 't-new');
});
