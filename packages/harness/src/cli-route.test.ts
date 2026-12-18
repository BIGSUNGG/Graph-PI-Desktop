import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { HarnessSnapshot, RouteRecord } from '../../../src/shared/contract/index.ts';
import { stateFile } from './paths.ts';
import { createHarnessStore } from './store.ts';
import { createGitRunner } from './wiki/anchors.ts';
import { createWikiStore } from './wiki/store.ts';

const CLI = join(import.meta.dirname, 'cli.ts');

function ensureGroup(data: string): void {
  const file = join(data, 'groups.json');
  if (!existsSync(file)) writeFileSync(file, JSON.stringify({ version: 1, groups: [{ id: 'g1', name: 'g1', projectId: 'p1', hubCwd: join(data, 'group_g1') }] }));
  const projects = join(data, 'projects.json');
  if (!existsSync(projects)) writeFileSync(projects, JSON.stringify({ version: 1, projects: [{ id: 'p1', name: 'P', slug: 'p', folder: join(data, 'projects', 'p1'), repos: [] }] }));
}

function run(data: string, argv: string[]): string {
  ensureGroup(data);
  return execFileSync(process.execPath, [CLI, ...argv], {
    encoding: 'utf8',
    env: childEnv(data),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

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

async function snapshot(data: string): Promise<HarnessSnapshot> {
  return await createHarnessStore({ stateFile: stateFile(join(data, 'group_g1')) }).snapshot('g1');
}

function routesOf(data: string): RouteRecord[] {
  return JSON.parse(run(data, ['show', '--group', 'g1', '--type', 'route'])) as RouteRecord[];
}

function listItem(data: string, title: string): string {
  return idOf(run(data, ['list', '--group', 'g1', '--writer', 'hub', '--title', title]), 'list_item');
}

function goal(data: string, itemId?: string): string {
  const argv = ['goal', '--group', 'g1', '--writer', 'hub', '--objective', '로그인 API 완성', '--check', '테스트'];
  if (itemId !== undefined) argv.push('--parent-list-item', itemId);
  return idOf(run(data, argv), 'goal');
}

test('route 는 항목의 경로·위험·역할·사유를 기록하고 show --type route 로 나온다', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-route-'));
  const itemId = listItem(data, '로그인 API');

  const out = run(data, ['route', '--group', 'g1', '--writer', 'hub', '--item', itemId, '--path', 'normal', '--reason', '기본 흐름']);
  assert.match(out, /path=normal roles=architect,implementer,reviewer trigger=initial attempt=1/);

  const first = routesOf(data)[0];
  assert.equal(first?.listItemId, itemId);
  assert.equal(first?.path, 'normal');
  assert.deepEqual(first?.risks, []);
  assert.deepEqual(first?.roles, ['architect', 'implementer', 'reviewer']);
  assert.equal(first?.attempt, 1);
  assert.equal(first?.pathAttempt, 1);
  assert.equal(first?.previousRouteId, null);
  assert.equal(first?.krId, null);
  assert.equal(first?.reason, '기본 흐름');

  run(data, ['route', '--group', 'g1', '--writer', 'hub', '--item', itemId, '--path', 'complex', '--risk', 'auth', '--reason', '인증 변경']);
  const second = routesOf(data)[1];
  assert.equal(second?.attempt, 2);
  assert.equal(second?.previousRouteId, first?.id);
  assert.deepEqual(second?.risks, ['auth']);
});

test('위험 태그가 있는데 complex 가 아니면 종료 2 로 거부하고 아무것도 쓰지 않는다', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-route-'));
  const itemId = listItem(data, '결제');

  assert.throws(
    () => run(data, ['route', '--group', 'g1', '--writer', 'hub', '--item', itemId, '--path', 'simple', '--risk', 'payment', '--reason', '결제 수정']),
    /complex/,
  );
  assert.deepEqual(routesOf(data), []);
});

test('없는 항목이면 종료 1 이고 경로 기록은 남지 않는다', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-route-'));

  assert.throws(
    () => run(data, ['route', '--group', 'g1', '--writer', 'hub', '--item', 'item-none', '--path', 'simple', '--reason', '없는 항목']),
    /List 항목을 찾을 수 없습니다: item-none/,
  );
  assert.deepEqual(routesOf(data), []);
});

test('goal submit 은 active Goal 을 auditing 으로 옮기고 감사 레코드는 만들지 않는다', async () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-route-'));
  const goalId = goal(data);

  const out = run(data, ['goal', 'submit', '--group', 'g1', '--writer', 'hub', '--id', goalId]);
  assert.match(out, /status=auditing submit=1/);

  const shown = await snapshot(data);
  assert.equal(shown.goals.find((candidate) => candidate.id === goalId)?.status, 'auditing');
  assert.deepEqual(shown.audits, []);

  assert.throws(
    () => run(data, ['goal', 'submit', '--group', 'g1', '--writer', 'hub', '--id', goalId]),
    /감사 중에는 쓰기를 할 수 없습니다/,
  );
});

test('거부 정산은 종전 경로와 연결된 재라우팅 기록을 남긴다', async () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-route-'));
  const itemId = listItem(data, '로그인 API');
  const goalId = goal(data, itemId);

  run(data, ['route', '--group', 'g1', '--writer', 'hub', '--item', itemId, '--path', 'normal', '--reason', '기본 흐름']);
  run(data, ['audit', 'start', '--group', 'g1', '--writer', 'audit-agent', '--goal', goalId]);
  const finished = run(data, [
    'audit', 'finish', '--group', 'g1', '--writer', 'audit-agent', '--goal', goalId,
    '--verdict', 'rejected', '--cause', 'design', '--summary', '설계 누락',
  ]);
  assert.match(finished, /ok route /);

  const shown = await snapshot(data);
  const audit = shown.audits.find((candidate) => candidate.goalId === goalId && candidate.verdict === 'rejected');
  const routes = shown.routes.filter((route) => route.listItemId === itemId);
  assert.equal(routes.length, 2);
  const retry = routes[1];
  assert.equal(retry?.trigger, 'retry');
  assert.equal(retry?.cause, 'design');
  assert.equal(retry?.attempt, 2);
  assert.equal(retry?.pathAttempt, 2);
  assert.equal(retry?.previousRouteId, routes[0]?.id);
  assert.equal(retry?.failedAuditId, audit?.id);
});

test('--cause wiki 재라우팅은 KR 을 만들고 경로에 krId 를 남긴다', async () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-route-'));
  const itemId = listItem(data, '로그인 API');
  const goalId = goal(data, itemId);


  run(data, ['route', '--group', 'g1', '--writer', 'hub', '--item', itemId, '--path', 'normal', '--reason', '기본 흐름']);
  run(data, ['audit', 'start', '--group', 'g1', '--writer', 'audit-agent', '--goal', goalId]);
  const finished = run(data, [
    'audit', 'finish', '--group', 'g1', '--writer', 'audit-agent', '--goal', goalId,
    '--verdict', 'rejected', '--cause', 'wiki', '--summary', '토큰 만료 문서 없음',
  ]);
  assert.match(finished, /ok request KR-\d+/);

  const store = createWikiStore({
    dir: join(data, 'group_g1', 'wiki'),
    scope: 'group',
    repos: [],
    git: createGitRunner(),
    embedder: async () => null,
  });
  const listed = await store.requests();
  assert.ok(listed.ok);
  const requests = listed.value;
  assert.equal(requests.length, 1);
  const request = requests[0];
  assert.equal(request?.question, '토큰 만료 문서 없음');
  assert.equal(request?.requestedBy, 'audit-agent');
  assert.match(request?.reason ?? '', new RegExp(goalId, 'u'));

  const shown = await snapshot(data);
  const retry = shown.routes.filter((route) => route.listItemId === itemId)[1];
  assert.equal(retry?.krId, request?.id);
  assert.ok(retry?.roles.includes('knowledge'));
});
