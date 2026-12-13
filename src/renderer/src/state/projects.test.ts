import assert from 'node:assert/strict';
import { test } from 'node:test';
import { botBanner, botPill, composerPlaceholder, roleSessionCount, selectedProjectId } from './projects.ts';

test('selectedProjectId: 저장된 프로젝트가 있으면 그것, 사라졌으면 첫 프로젝트, 없으면 null', () => {
  const projects = [{ id: 'p1' }, { id: 'p2' }];
  assert.equal(selectedProjectId(projects, 'p2'), 'p2');
  assert.equal(selectedProjectId(projects, 'gone'), 'p1');
  assert.equal(selectedProjectId(projects, null), 'p1');
  assert.equal(selectedProjectId([], 'p1'), null);
});

test('roleSessionCount: 역할 세션과 질의자를 센다(봇·허브·사용자는 제외, 결정 39)', () => {
  assert.equal(roleSessionCount([{ kind: 'bot' }, { kind: 'hub' }, { kind: 'hub' }, { kind: 'session' }, { kind: 'session' }, { kind: 'user' }]), 2);
  assert.equal(roleSessionCount([{ kind: 'querier' }, { kind: 'session' }, { kind: 'hub' }]), 2);
  assert.equal(roleSessionCount([{ kind: 'bot' }, { kind: 'hub' }, { kind: 'user' }]), 0);
});

test('botPill: 삭제 중·삭제 실패·실행 중·대기', () => {
  assert.deepEqual(botPill({ botTerminalId: 't1', deleting: null }), { tone: 'running', label: '실행 중' });
  assert.deepEqual(botPill({ botTerminalId: null, deleting: null }), { tone: 'idle', label: '대기' });
  assert.deepEqual(botPill({ botTerminalId: 't1', deleting: { startedAt: 'x', lastError: null } }), { tone: 'idle', label: '삭제 중' });
  assert.deepEqual(botPill({ botTerminalId: 't1', deleting: { startedAt: 'x', lastError: '삭제하지 못했습니다: 잠김' } }), {
    tone: 'failed',
    label: '삭제 실패',
  });
});

test('botBanner: 삭제 사유 > 삭제 중 > 봇 미시작 > 없음', () => {
  assert.equal(botBanner({ botTerminalId: 't', deleting: null }, null), null);
  assert.equal(botBanner({ botTerminalId: 't', deleting: { startedAt: 'x', lastError: '삭제하지 못했습니다: 잠김' } }, null), '삭제하지 못했습니다: 잠김');
  assert.equal(botBanner({ botTerminalId: 't', deleting: { startedAt: 'x', lastError: null } }, null), '프로젝트를 삭제하는 중입니다.');
  assert.equal(botBanner({ botTerminalId: null, deleting: null }, null), '봇을 시작하지 못했습니다: 실행 중인 봇 터미널이 없습니다');
  assert.equal(botBanner({ botTerminalId: null, deleting: null }, 'Orca 연결이 없습니다'), '봇을 시작하지 못했습니다: Orca 연결이 없습니다');
});

test('composerPlaceholder: 못 보내는 이유가 안내보다 먼저다', () => {
  assert.equal(composerPlaceholder({ hasProject: false, deleting: false, orcaOk: true }), '프로젝트가 없습니다');
  assert.equal(composerPlaceholder({ hasProject: true, deleting: true, orcaOk: false }), '프로젝트를 삭제하는 중입니다.');
  assert.equal(composerPlaceholder({ hasProject: true, deleting: false, orcaOk: false }), 'Orca 연결이 없어 프롬프트를 보낼 수 없습니다');
  assert.match(composerPlaceholder({ hasProject: true, deleting: false, orcaOk: true }), /^@로 받는 이름을 고르세요\. 생략하면 @Bot 으로 보냅니다/);
});
