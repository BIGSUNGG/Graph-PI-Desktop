import assert from 'node:assert/strict';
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
    hubCwd: 'C:/ws/p/login',
    sessionRoles: { 'impl-1': 'implementer' },
    sessionNames: { 'impl-1': '구현자' },
    ...patch,
  }) as unknown as Group;

function setup(launchResult: OrcaRunResult<{ sessionId: string; terminalId: string }> = { ok: true, result: { sessionId: 's', terminalId: 't-new' } }) {
  const log: string[] = [];
  const requests: LaunchRequest[] = [];
  const deps: RoleResumerDeps = {
    projects: {
      get: (id) =>
        id === 'p1'
          ? ({ id: 'p1', name: 'Nimbus', folder: 'C:/ws/p', botSessionId: 'bot-1' } as unknown as ReturnType<RoleResumerDeps['projects']['get']>)
          : null,
      setBot: async (id, bot) => {
        log.push(`setBot ${id} ${bot.sessionId} ${bot.terminalId}`);
      },
    },
    groups: {
      list: () => [group({}), group({ id: 'g2', projectId: 'p2', hubSessionId: 'other-hub' })],
      setHubTerminal: async (id, terminalId) => {
        log.push(`setHubTerminal ${id} ${terminalId}`);
      },
      setSessionTerminal: async (id, sessionId, terminalId) => {
        log.push(`setSessionTerminal ${id} ${sessionId} ${terminalId}`);
      },
    },
    launch: async (req) => {
      requests.push(req);
      return launchResult;
    },
  };
  return { deps, log, requests };
}

test('봇: 프로젝트 폴더에서 같은 세션 id 로 재개하고 새 터미널을 프로젝트에 저장한다', async () => {
  const { deps, log, requests } = setup();
  const result = await createRoleResumer(deps).resume({ projectId: 'p1', sessionId: 'bot-1', cwd: null, prompt: '이어서' });
  assert.deepEqual(result, { ok: true, result: { terminalId: 't-new' } });
  assert.deepEqual(requests, [{ role: 'bot', cwd: 'C:/ws/p', title: 'Nimbus · Bot', sessionId: 'bot-1', resume: { prompt: '이어서' } }]);
  assert.deepEqual(log, ['setBot p1 bot-1 t-new']);
});

test('허브: 그룹 폴더에서 재개하고 허브 터미널을 그룹에 저장한다', async () => {
  const { deps, log, requests } = setup();
  await createRoleResumer(deps).resume({ projectId: 'p1', sessionId: 'hub-1', cwd: null, prompt: '이어서' });
  assert.deepEqual(requests, [{ role: 'hub', cwd: 'C:/ws/p/login', title: '로그인/허브', sessionId: 'hub-1', resume: { prompt: '이어서' } }]);
  assert.deepEqual(log, ['setHubTerminal g1 t-new']);
});

test('역할 세션: 받은 cwd 로 재개하고 저장한 이름을 제목에 쓴다', async () => {
  const { deps, log, requests } = setup();
  await createRoleResumer(deps).resume({ projectId: 'p1', sessionId: 'impl-1', cwd: 'C:/wt/login', prompt: '이어서' });
  assert.deepEqual(requests, [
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
