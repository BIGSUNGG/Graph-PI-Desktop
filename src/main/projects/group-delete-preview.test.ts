import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionState } from '../../shared/contract/index.ts';
import { GROUP_MISSING_MESSAGE } from './group-edit.ts';
import { previewGroupDelete } from './group-delete-preview.ts';

function deps(groups: string[], sessions: { state: SessionState }[] | Error) {
  const calls: string[] = [];
  return {
    calls,
    deps: {
      hasGroup: (groupId: string): boolean => {
        calls.push(`hasGroup:${groupId}`);
        return groups.includes(groupId);
      },
      readSessions: async (groupId: string): Promise<readonly { state: SessionState }[]> => {
        calls.push(`readSessions:${groupId}`);
        if (sessions instanceof Error) throw sessions;
        return sessions;
      },
      isUnreflectedWiki: async () => false,
    },
  };
}

test('실행 중 세션과 전체 세션을 센다(허브 포함, running 만 실행 중)', async () => {
  const { deps: d, calls } = deps(['g1'], [{ state: 'running' }, { state: 'running' }, { state: 'done' }, { state: 'idle' }, { state: 'failed' }]);
  assert.deepEqual(await previewGroupDelete(d, 'g1'), { ok: true, runningSessions: 2, totalSessions: 5, unreflectedWiki: false });
  // 의존 호출은 두 개뿐이다(그룹 확인, 세션 읽기): 그룹 확인 한 번, 세션 읽기 한 번(같은 그룹). 다른 일을 시킬 수단이 의존에 없다.
  assert.deepEqual(calls, ['hasGroup:g1', 'readSessions:g1']);
});

test('세션이 없으면 0 이다', async () => {
  const { deps: d } = deps(['g1'], []);
  assert.deepEqual(await previewGroupDelete(d, 'g1'), { ok: true, runningSessions: 0, totalSessions: 0, unreflectedWiki: false });
});

test('없는 그룹은 세션을 읽지 않고 찾을 수 없다고 답한다', async () => {
  const { deps: d, calls } = deps(['g1'], [{ state: 'running' }]);
  assert.deepEqual(await previewGroupDelete(d, 'nope'), { ok: false, error: GROUP_MISSING_MESSAGE });
  assert.deepEqual(calls, ['hasGroup:nope']);
});

test('세션을 읽다 실패하면 0 이 아니라 사유와 함께 실패한다', async () => {
  const { deps: d } = deps(['g1'], new Error('세션 폴더를 읽을 수 없습니다'));
  assert.deepEqual(await previewGroupDelete(d, 'g1'), { ok: false, error: '세션 폴더를 읽을 수 없습니다' });
});

test('사유가 비어 있으면 대체 문구를 쓴다', async () => {
  const { deps: d } = deps(['g1'], new Error(''));
  assert.deepEqual(await previewGroupDelete(d, 'g1'), { ok: false, error: '세션을 읽지 못했습니다' });
});

test('Root 에 반영되지 않은 활성 위키가 있으면 표시한다', async () => {
  const { deps: d } = deps(['g1'], []);
  d.isUnreflectedWiki = async () => true;
  assert.deepEqual(await previewGroupDelete(d, 'g1'), { ok: true, runningSessions: 0, totalSessions: 0, unreflectedWiki: true });
});

test('위키 반영 상태를 읽다 실패하면 미반영으로 표시하지 않는다', async () => {
  const { deps: d } = deps(['g1'], []);
  d.isUnreflectedWiki = async () => { throw new Error('disk'); };
  assert.deepEqual(await previewGroupDelete(d, 'g1'), { ok: true, runningSessions: 0, totalSessions: 0, unreflectedWiki: false });
});
