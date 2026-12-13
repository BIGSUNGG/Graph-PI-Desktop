/**
 * 실행↔세션 짝짓기 규칙. 실행: `node --test src/main/pi/claim.test.ts`
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  claimLaunchedSessions,
  isLaunchExpired,
  LAUNCH_CLAIM_WINDOW_MS,
  type ClaimableSession,
  type UserLaunch,
} from './claim.ts';

const WT = 'C:/ws/nimbus/wt1';

function launch(requestedAt: string, terminalId = 'term-a', cwd = WT): UserLaunch {
  return { groupId: 'g1', cwd, requestedAt, terminalId };
}

function session(id: string, startedAt: string, patch: Partial<ClaimableSession> = {}): ClaimableSession {
  return {
    id,
    worktreeId: WT,
    startedAt,
    isHub: false,
    filePath: `C:/sessions/${id}.jsonl`,
    pendingLaunch: false,
    ...patch,
  };
}

const unbound = (): boolean => false;

test('같은 폴더에 이미 있던 세션은 가져가지 않고, 두 실행이 각자 뒤에 생긴 세션을 순서대로 가져간다', () => {
  const first = launch('2026-12-13T10:00:00.000Z', 'term-a');
  const second = launch('2026-12-13T10:05:00.000Z', 'term-b');
  const sessions = [
    session('old', '2026-12-13T09:00:00.000Z'),
    session('s1', '2026-12-13T10:00:30.000Z'),
    session('s2', '2026-12-13T10:05:30.000Z'),
  ];
  const claims = claimLaunchedSessions([second, first], sessions, unbound);
  assert.deepEqual(
    claims.map((claim) => [claim.launch.terminalId, claim.sessionId]),
    [
      ['term-a', 's1'],
      ['term-b', 's2'],
    ]
  );
});

test('시작 시각이 요청 시각보다 1ms 이른 세션은 가져가지 않고, 같은 ms 는 가져간다', () => {
  const requestedAt = '2026-12-13T10:00:00.000Z';
  const early = session('early', '2026-12-13T09:59:59.999Z');
  assert.deepEqual(claimLaunchedSessions([launch(requestedAt)], [early], unbound), []);

  const same = session('same', '2026-12-13T10:00:00.000Z');
  assert.deepEqual(
    claimLaunchedSessions([launch(requestedAt)], [same], unbound).map((claim) => claim.sessionId),
    ['same']
  );
});

test('터미널이 이미 묶인 세션·허브 세션·다른 폴더 세션·대기 노드는 건너뛴다', () => {
  const requestedAt = '2026-12-13T10:00:00.000Z';
  const sessions = [
    session('bound', '2026-12-13T10:00:10.000Z'),
    session('hub', '2026-12-13T10:00:11.000Z', { isHub: true }),
    session('other', '2026-12-13T10:00:12.000Z', { worktreeId: 'C:/ws/nimbus/wt2' }),
    session('pending', '2026-12-13T10:00:13.000Z', { filePath: null, pendingLaunch: true }),
    session('mine', '2026-12-13T10:00:20.000Z'),
  ];
  const claims = claimLaunchedSessions([launch(requestedAt)], sessions, (id) => id === 'bound');
  assert.deepEqual(
    claims.map((claim) => claim.sessionId),
    ['mine']
  );
});

test('한계: 앞 실행이 세션을 만들지 못한 채 다음 실행이 같은 폴더에서 세션을 만들면, 앞 실행이 그 세션을 가져간다', () => {
  // 현재 동작을 고정한다. 앱은 어느 실행이 실패했는지 알 수 없어 시작 시각만 본다.
  const first = launch('2026-12-13T10:00:00.000Z', 'term-a');
  const second = launch('2026-12-13T10:01:00.000Z', 'term-b');
  const claims = claimLaunchedSessions([first, second], [session('only', '2026-12-13T10:01:30.000Z')], unbound);
  assert.deepEqual(
    claims.map((claim) => [claim.launch.terminalId, claim.sessionId]),
    [['term-a', 'only']]
  );
});

test('요청 시각이 10분 넘게 지난 실행은 만료로 본다', () => {
  const requestedAt = '2026-12-13T10:00:00.000Z';
  const at = Date.parse(requestedAt);
  assert.equal(isLaunchExpired(launch(requestedAt), at + LAUNCH_CLAIM_WINDOW_MS), false);
  assert.equal(isLaunchExpired(launch(requestedAt), at + LAUNCH_CLAIM_WINDOW_MS + 1), true);
  assert.equal(isLaunchExpired(launch('nonsense'), at), true);
});
