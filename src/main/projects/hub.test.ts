import assert from 'node:assert/strict';
import test from 'node:test';
import type { OrcaRunResult } from '../orca/cli.ts';
import type { LaunchRequest } from '../pi/launch.ts';
import type { GroupRecord } from '../state/groups.ts';
import type { Project } from '../../shared/contract/bots.ts';
import { HUB_RESUME_PROMPT, createProjectHub } from './hub.ts';

type Fixture = {
  group: GroupRecord;
  project: Project;
  launches: LaunchRequest[];
  closed: string[];
  hubSessions: (string | null)[];
  hubTerminals: (string | null)[];
  state: { reachable: boolean; fileExists: boolean; launchOk: boolean; groupGone: boolean };
  hub: ReturnType<typeof createProjectHub>;
};

function fixture(patch: { group?: Partial<GroupRecord>; project?: Partial<Project> } = {}): Fixture {
  const project = {
    id: 'p1',
    name: 'Nimbus',
    slug: 'nimbus',
    folder: 'C:/ws/nimbus',
    folderRepoId: 'rf',
    repos: [{ path: 'C:/code/web', orcaRepoId: 'r1' }],
    botSessionId: 'bot-1',
    botTerminalId: null,
    deleting: null,
    createdAt: '2026-12-06T00:00:00.000Z',
    ...patch.project,
  } as Project;
  const group = {
    id: 'g1',
    name: '결제',
    hubCwd: 'C:/ws/nimbus/gyeolje',
    hubSessionId: 'hub-1',
    hubTerminalId: 'old-term',
    projectId: 'p1',
    preset: 'feature',
    firstPrompt: '결제 만들기',
    ...patch.group,
  } as GroupRecord;
  const f: Fixture = {
    group,
    project,
    launches: [],
    closed: [],
    hubSessions: [],
    hubTerminals: [],
    state: { reachable: true, fileExists: true, launchOk: true, groupGone: false },
    hub: undefined as never,
  };
  f.hub = createProjectHub({
    projects: { get: (id) => (id === project.id ? f.project : null) },
    groups: {
      get: (id) => (id === group.id && !f.state.groupGone ? f.group : null),
      setHubSession: (_id, sessionId) => {
        f.hubSessions.push(sessionId);
        f.group = { ...f.group, hubSessionId: sessionId };
        return Promise.resolve();
      },
      setHubTerminal: (_id, terminalId) => {
        f.hubTerminals.push(terminalId);
        return Promise.resolve();
      },
    },
    orcaReachable: () => f.state.reachable,
    launch: (req): Promise<OrcaRunResult<{ sessionId: string; terminalId: string }>> => {
      f.launches.push(req);
      return Promise.resolve(f.state.launchOk ? { ok: true, result: { sessionId: req.sessionId ?? 'x', terminalId: 'new-term' } } : { ok: false, error: '실패' });
    },
    closeTerminal: (id) => {
      f.closed.push(id);
      return Promise.resolve();
    },
    sessionFileExists: () => f.state.fileExists,
    cliPath: () => 'C:/app/cli.ts',
    newSessionId: () => 'fresh-id',
  });
  return f;
}

const text = (value: LaunchRequest['systemPrompt'], id: string): string => (typeof value === 'function' ? value(id) : (value ?? ''));

test('결정 43: 세션 파일이 있으면 기록된 허브 세션 id 로 이어 시작하고 새 터미널을 기록한다', async () => {
  const f = fixture();
  await f.hub.relaunch('g1');
  assert.equal(f.launches.length, 1);
  const req = f.launches[0];
  assert.equal(req?.role, 'hub');
  assert.equal(req?.sessionId, 'hub-1');
  assert.equal(req?.cwd, 'C:/ws/nimbus/gyeolje');
  assert.equal(req?.resume?.prompt, HUB_RESUME_PROMPT);
  // 시스템 지시는 프로젝트 허브용이고 --writer 는 기록된 세션 id 다.
  assert.ok(text(req?.systemPrompt, 'hub-1').includes('hub-1'));
  assert.deepEqual(f.closed, ['old-term']);
  assert.deepEqual(f.hubTerminals, ['new-term']);
  assert.deepEqual(f.hubSessions, []);
});

test('결정 43: 세션 파일이 없으면 같은 id 로 새로 시작하고 처음 프롬프트를 다시 넣는다(재개 프롬프트 없음)', async () => {
  const f = fixture();
  f.state.fileExists = false;
  await f.hub.relaunch('g1');
  const req = f.launches[0];
  assert.equal(req?.sessionId, 'hub-1');
  assert.equal(req?.resume, undefined);
  assert.ok(text(req?.firstPrompt, 'hub-1').includes('결제 만들기'));
});

test('결정 43: 허브 세션 id 가 기록돼 있지 않으면 새 id 를 정해 저장하고 새로 시작한다', async () => {
  const f = fixture({ group: { hubSessionId: null, hubTerminalId: null } });
  await f.hub.relaunch('g1');
  assert.deepEqual(f.hubSessions, ['fresh-id']);
  assert.equal(f.launches[0]?.sessionId, 'fresh-id');
  assert.equal(f.launches[0]?.resume, undefined);
  assert.deepEqual(f.closed, []);
});

test('결정 43: 삭제 중인 프로젝트·Orca 연결 없음·프로젝트 기록이 없는 그룹은 건너뛴다', async () => {
  const deleting = fixture({ project: { deleting: { startedAt: 'x' } as never } });
  await deleting.hub.relaunch('g1');
  assert.equal(deleting.launches.length, 0);

  const offline = fixture();
  offline.state.reachable = false;
  await offline.hub.relaunch('g1');
  assert.equal(offline.launches.length, 0);

  const plain = fixture({ group: { projectId: null } });
  await plain.hub.relaunch('g1');
  assert.equal(plain.launches.length, 0);
});

test('결정 43: 시작에 실패하면 터미널을 기록하지 않고, 띄우는 동안 그룹이 지워지면 방금 띄운 허브를 거둔다', async () => {
  const failed = fixture();
  failed.state.launchOk = false;
  await failed.hub.relaunch('g1');
  // 옛 터미널은 이미 닫았으므로 기록의 터미널 id 를 비운다(새 터미널 id 는 기록하지 않는다, 검토 04g F5).
  assert.deepEqual(failed.hubTerminals, [null]);
  assert.deepEqual(failed.closed, ['old-term']);

  const racing = fixture();
  const original = racing.hub;
  racing.state.groupGone = false;
  const launchAndDelete = original.relaunch('g1');
  racing.state.groupGone = true; // launch 가 비동기로 끝나기 전에 그룹이 삭제된 상황
  await launchAndDelete;
  assert.deepEqual(racing.hubTerminals, []);
  assert.ok(racing.closed.includes('new-term'));
});
