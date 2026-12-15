/**
 * CLI 런타임 전이 테스트(수용기준 51·52·611): Audit 시작은 대상 Goal 을 `auditing` 으로 만들고,
 * 거부되면 Goal 이 `active` 로 돌아오면서 원 항목은 그대로 둔 채 보완 항목이 대기로 추가된다.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { HarnessSnapshot } from '../../../src/shared/contract/index.ts';
import { auditRecord } from './records.ts';
import { stateFile } from './paths.ts';
import { createHarnessStore } from './store.ts';

const CLI = join(import.meta.dirname, 'cli.ts');

function ensureGroup(data: string): void {
  const file = join(data, 'groups.json');
  if (!existsSync(file)) writeFileSync(file, JSON.stringify({ version: 1, groups: [{ id: 'g1', name: 'g1', hubCwd: join(data, 'group_g1') }] }));
}

function groupStore(data: string) {
  return createHarnessStore({ stateFile: stateFile(join(data, 'group_g1')) });
}

function run(data: string, argv: string[]): string {
  ensureGroup(data);
  return execFileSync(process.execPath, [CLI, ...argv], {
    encoding: 'utf8',
    env: childEnv(data),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** 자식 env — 테스트가 Pi 셸 안에서 돌아도 PI_SESSION_ID 가 새지 않게 지운다(기본 기록자는 cli). */
function childEnv(data: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, GRAPH_PI_DATA_DIR: data };
  delete env['PI_SESSION_ID'];
  return env;
}

function idOf(out: string, kind: string): string {
  const match = new RegExp(`^ok ${kind} (\\S+)`, 'm').exec(out);
  assert.ok(match, `명령 출력에서 ${kind} id 를 찾지 못했습니다: ${out}`);
  return match[1] as string;
}

/** 앱과 같은 리플레이 규칙으로 스냅샷을 만든다(마지막 레코드가 이긴다). */
async function snapshot(data: string): Promise<HarnessSnapshot> {
  return await groupStore(data).snapshot('g1');
}

test('audit start 는 대상 Goal 을 auditing 으로 옮긴다', async () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-audit-'));
  const goalId = idOf(run(data, ['goal', '--group', 'g1', '--writer', 'hub', '--objective', '감사 전이', '--check', '테스트']), 'goal');

  const started = run(data, ['audit', 'start', '--group', 'g1', '--writer', 'audit-agent', '--goal', goalId]);
  assert.match(started, /status=auditing/);

  const latest = (await snapshot(data)).goals.find((goal) => goal.id === goalId);
  assert.equal(latest?.status, 'auditing');
});

test('거부된 감사는 Goal 을 active 로 되돌리고 보완 항목을 대기에 넣는다', async () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-audit-'));
  const itemId = idOf(run(data, ['list', '--group', 'g1', '--writer', 'hub', '--title', '로그인 API']), 'list_item');
  const goalId = idOf(
    run(data, ['goal', '--group', 'g1', '--writer', 'hub', '--objective', '로그인 API 완성', '--check', '테스트', '--parent-list-item', itemId]),
    'goal',
  );

  run(data, ['audit', 'start', '--group', 'g1', '--writer', 'audit-agent', '--goal', goalId]);
  const finished = run(data, ['audit', 'finish', '--group', 'g1', '--writer', 'audit-agent', '--goal', goalId, '--verdict', 'rejected', '--summary', '토큰 만료 처리 누락']);
  assert.match(finished, /status=active/);

  const shown = await snapshot(data);
  const goal = shown.goals.find((candidate) => candidate.id === goalId);
  assert.equal(goal?.status, 'active');

  const items = shown.listItems;
  const original = items.find((item) => item.id === itemId);
  assert.equal(original?.title, '로그인 API');
  const complement = items.find((item) => item.title === '보완: 로그인 API');
  assert.equal(complement?.state, 'queued');
  assert.equal(complement?.parentGoalId, null);
});

test('audit skip 은 사유와 주체를 남기고, 사유 없이는 거부된다', async () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-audit-'));
  const goalId = idOf(run(data, ['goal', '--group', 'g1', '--writer', 'hub', '--objective', '생략 감사', '--check', '테스트']), 'goal');

  assert.throws(() => {
    run(data, ['audit', 'skip', '--group', 'g1', '--writer', 'hub', '--goal', goalId]);
  }, /감사를 생략하려면/);

  const out = run(data, ['audit', 'skip', '--group', 'g1', '--writer', 'hub', '--goal', goalId, '--reason', '하위 Goal 없음', '--by', 'hub']);
  const auditId = idOf(out, 'audit');

  const audits = (await snapshot(data)).audits;
  const skipped = audits.find((audit) => audit.id === auditId);
  assert.equal(skipped?.state, 'skipped');
  assert.equal(skipped?.skipReason, '하위 Goal 없음');
  assert.equal(skipped?.skippedBy, 'hub');
});

test('Loop 상한에 닿으면 Loop 와 Goal 이 함께 멈춘다', async () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-loop-'));
  const goalId = idOf(run(data, ['goal', '--group', 'g1', '--writer', 'hub', '--objective', '상한 목표', '--check', '테스트']), 'goal');
  const loopId = idOf(
    run(data, ['loop', '--group', 'g1', '--writer', 'hub', '--goal', goalId, '--target', '에러 0', '--measure', 'npm test', '--max', '1']),
    'loop',
  );

  const measured = run(data, ['loop', 'measure', '--group', 'g1', '--writer', 'hub', '--loop', loopId, '--value', '3']);
  assert.match(measured, /outcome=bounds/);
  assert.match(measured, /status=paused pause=loop_bounds/);

  const shown = await snapshot(data);
  const loop = shown.loops.find((candidate) => candidate.id === loopId);
  assert.equal(loop?.status, 'stopped');
  assert.equal(loop?.pauseKind, 'bounds');
  const goal = shown.goals.find((candidate) => candidate.id === goalId);
  assert.equal(goal?.status, 'paused');
  assert.equal(goal?.pauseReason, 'loop_bounds');
});

test('중단한 Goal 은 아카이브에 남고 기록에서 계속 조회된다', async () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-archive-'));
  const goalId = idOf(
    run(data, ['goal', '--group', 'g1', '--writer', 'hub', '--objective', '보관 대상', '--check', '테스트']),
    'goal',
  );

  const aborted = run(data, ['goal', 'abort', '--group', 'g1', '--writer', 'hub', '--id', goalId, '--reason', '범위 변경']);
  assert.match(aborted, /status=aborted/);

  const archive = run(data, ['archive', '--group', 'g1', '--writer', 'hub']);
  assert.match(archive, new RegExp(`archived ${goalId} status=aborted`));
  assert.match(archive, /ok archive count=1/);

  // 세션 파일이 아니라 그룹 기록에 남으므로 세션이 없어도 조회된다.
  const shown = await snapshot(data);
  assert.equal(shown.goals.find((goal) => goal.id === goalId)?.archivedAt !== null, true);
});

test('감사 중 워크트리가 바뀌면 verdict 를 error 로 기록한다', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-drift-'));
  const repo = mkdtempSync(join(tmpdir(), 'harness-repo-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'a@b.c'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'a'], { cwd: repo });
  writeFileSync(join(repo, 'a.txt'), 'one\n');
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: repo });

  const goalId = idOf(
    run(data, ['goal', '--group', 'g1', '--writer', 'hub', '--objective', '감사 드리프트', '--check', '테스트']),
    'goal',
  );
  run(data, ['audit', 'start', '--group', 'g1', '--writer', 'audit-agent', '--goal', goalId, '--cwd', repo]);

  // 감사 세션이 몰래 파일을 고쳤다.
  writeFileSync(join(repo, 'a.txt'), 'two\n');

  const finished = run(data, [
    'audit', 'finish', '--group', 'g1', '--writer', 'audit-agent', '--goal', goalId,
    '--gate', 'passed', '--summary', '테스트 통과', '--cwd', repo,
  ]);
  assert.match(finished, /verdict=error drift=1/);

  // 승인이 아니므로 Goal 은 완료되지 않는다.
  const drift = run(data, ['audit', 'finish', '--group', 'g1', '--writer', 'audit-agent', '--goal', goalId, '--gate', 'passed', '--summary', 'x']);
  void drift;
});

test('감사 중인 Goal 의 소유 세션은 쓰기를 거부당한다', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-lock-'));
  const goalId = idOf(
    run(data, ['goal', '--group', 'g1', '--session', 's1', '--objective', '읽기 전용', '--check', '테스트']),
    'goal',
  );
  run(data, ['audit', 'start', '--group', 'g1', '--writer', 'audit-agent', '--goal', goalId]);

  assert.throws(
    () => run(data, ['todo', '--group', 'g1', '--session', 's1', '--text', '몰래 쓰기']),
    /감사 중에는 쓰기를 할 수 없습니다/,
  );
});

test('승인된 감사는 별도 goal complete 없이 Goal 을 완료하고 List 를 진행한다', async () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-approve-'));
  const itemId = idOf(run(data, ['list', '--group', 'g1', '--writer', 'hub', '--title', '로그인 API']), 'list_item');
  const nextId = idOf(run(data, ['list', '--group', 'g1', '--writer', 'hub', '--title', '다음 주기']), 'list_item');
  const goalId = idOf(
    run(data, ['goal', '--group', 'g1', '--writer', 'hub', '--objective', '로그인 API 완성', '--check', '테스트', '--parent-list-item', itemId]),
    'goal',
  );

  run(data, ['audit', 'start', '--group', 'g1', '--writer', 'audit-agent', '--goal', goalId]);
  const finished = run(data, [
    'audit', 'finish', '--group', 'g1', '--writer', 'audit-agent', '--goal', goalId,
    '--verdict', 'approved', '--summary', '통과',
  ]);
  assert.match(finished, new RegExp(`ok goal ${goalId} .*status=complete`));
  assert.match(finished, /closed=yes/);
  assert.match(finished, /activated=yes/);

  const shown = await snapshot(data);
  const goal = shown.goals.find((candidate) => candidate.id === goalId);
  assert.equal(goal?.status, 'complete');
  assert.equal(goal?.completedRevision, goal?.revision);
  assert.notEqual(shown.listItems.find((item) => item.id === itemId)?.completedAt, null);
  assert.equal(shown.listItems.find((item) => item.id === nextId)?.state, 'active');
});

test('승인만 받고 남은 active Goal 은 goal complete 로 복구한다', async () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-recover-'));
  const goalId = idOf(run(data, ['goal', '--group', 'g1', '--writer', 'hub', '--objective', '복구', '--check', '테스트']), 'goal');

  // 예전 정책이 남긴 상태: 승인 Audit 은 기록됐지만 Goal 은 active 로 남아 있다.
  const store = groupStore(data);
  const seq = await store.nextSeqFor('g1');
  await store.append(
    'g1',
    auditRecord(
      {
        goalId,
        scope: 'session',
        auditSessionId: null,
        state: 'finished',
        skipReason: null,
        skippedBy: null,
        skippedAt: null,
        verdict: 'approved',
        cause: null,
        commitHash: null,
        worktreeState: null,
        criteriaResults: [{ criterion: '테스트', result: 'pass', evidence: '통과' }],
        evidenceSummary: '통과',
        report: null,
        model: null,
        revision: 1,
        createdAt: '2026-12-14T00:00:00.000Z',
        finishedAt: '2026-12-14T00:00:00.000Z',
        durationMs: 0,
      },
      { groupId: 'g1', id: 'audit-recover', seq, writer: 'audit-agent', at: '2026-12-14T00:00:00.000Z' },
    ),
  );

  const completed = run(data, ['goal', 'complete', '--group', 'g1', '--writer', 'hub', '--id', goalId, '--summary', '복구 완료']);
  assert.match(completed, /status=complete/);
  assert.equal((await snapshot(data)).goals.find((candidate) => candidate.id === goalId)?.status, 'complete');

  // 같은 완료를 다시 주장하면 상태 전이가 거부된다.
  assert.throws(
    () => run(data, ['goal', 'complete', '--group', 'g1', '--writer', 'hub', '--id', goalId]),
    /진행 중인 Goal 만/,
  );
});
