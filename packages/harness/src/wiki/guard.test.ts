/**
 * 위키 쓰기 가드 확장 테스트(계획 §4.3). store 없이 순수 판정 함수만 돈다.
 * 실행: `node --test packages/harness/src/wiki/guard.test.ts`
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import guard, { WIKI_GUARD_REASON, guardDecision } from './guard.ts';

const BS = String.fromCharCode(92);
const DATA = 'C:/Users/tester/.graph-pi/data';
const WIKI = `${DATA}/projects/p_x/wiki`;

test('write·edit 의 위키 폴더 경로는 차단하고, 그 밖의 경로는 통과한다', () => {
  for (const tool of ['write', 'edit']) {
    assert.deepEqual(guardDecision(tool, { path: `${WIKI}/architecture/auth.md` }, DATA), {
      block: true,
      reason: WIKI_GUARD_REASON,
    });
    assert.equal(guardDecision(tool, { path: `${DATA}/projects/p_x/notes/a.md` }, DATA), undefined);
    // 저장소의 위키 코드 경로(`packages/harness/src/wiki/...`)는 위키 폴더가 아니다.
    assert.equal(guardDecision(tool, { path: 'packages/harness/src/wiki/guard.ts' }, DATA), undefined);
  }
});

test('Windows 역슬래시·대소문자·상대 경로도 같은 위키로 본다', () => {
  const backslash = WIKI.replace(/\//g, BS);
  assert.equal(guardDecision('write', { path: `${backslash}${BS}a.md` }, DATA)?.block, true);
  assert.equal(guardDecision('write', { path: `${WIKI.toUpperCase()}/a.md` }, DATA)?.block, true);
  assert.equal(guardDecision('write', { path: 'projects/p_x/wiki/a.md' }, DATA)?.block, true);
});

test('bash 의 wiki write·wiki resolve 는 차단하고 wiki read·search 는 허용한다', () => {
  const cli = 'node packages/harness/src/cli.ts';
  assert.equal(guardDecision('bash', { command: `${cli} wiki write --page architecture/a.md` }, DATA)?.block, true);
  assert.equal(guardDecision('bash', { command: `wiki  resolve --project p_x --id KR-001` }, DATA)?.block, true);
  assert.equal(guardDecision('bash', { command: `${cli} wiki read --project p_x --page architecture/a.md` }, DATA), undefined);
  assert.equal(guardDecision('bash', { command: `${cli} wiki search --project p_x --query auth` }, DATA), undefined);
  assert.equal(guardDecision('bash', { command: `${cli} wiki request --project p_x` }, DATA), undefined);
});

test('bash 가 위키 폴더 경로를 담으면 차단한다', () => {
  assert.equal(guardDecision('bash', { command: `cat "${WIKI}/architecture/auth.md"` }, DATA)?.block, true);
  assert.equal(guardDecision('bash', { command: `echo x > projects/p_x/wiki/a.md` }, DATA)?.block, true);
  assert.equal(guardDecision('bash', { command: `ls ${DATA}/projects/p_x` }, DATA), undefined);
});

test('역할별 쓰기 범위: 기획자·설계자는 산출물 폴더, 지식 관리자는 scratch, 리뷰어·감사자는 쓰기 없음', () => {
  const artifact = `${DATA}/groups/g_1/artifacts/item-1/design.md`;
  assert.equal(guardDecision('write', { path: artifact }, DATA, 'planner'), undefined);
  assert.equal(guardDecision('write', { path: artifact }, DATA, 'architect'), undefined);
  assert.equal(guardDecision('edit', { path: artifact }, DATA, 'architect'), undefined);
  assert.equal(guardDecision('write', { path: `${DATA}/groups/g_1/notes/a.md` }, DATA, 'planner')?.block, true);
  assert.equal(guardDecision('write', { path: 'C:/repo/src/a.ts' }, DATA, 'architect')?.block, true);
  assert.equal(guardDecision('write', { path: `${DATA}/scratch/s-1/a.md` }, DATA, 'knowledge'), undefined);
  assert.equal(guardDecision('write', { path: 'C:/repo/a.ts' }, DATA, 'knowledge')?.block, true);
  for (const role of ['reviewer', 'auditor', 'querier'] as const) {
    assert.equal(guardDecision('write', { path: artifact }, DATA, role)?.block, true, role);
    assert.equal(guardDecision('edit', { path: 'C:/repo/a.ts' }, DATA, role)?.block, true, role);
  }
  assert.equal(guardDecision('write', { path: 'C:/repo/a.ts' }, DATA, 'implementer'), undefined);
});

test('역할 쓰기 차단 사유는 역할과 쓸 수 있는 곳을 알려 준다', () => {
  assert.match(guardDecision('write', { path: 'C:/repo/a.ts' }, DATA, 'planner')?.reason ?? '', /planner.*artifacts/);
  assert.match(guardDecision('write', { path: 'C:/repo/a.ts' }, DATA, 'reviewer')?.reason ?? '', /reviewer.*없음/);
});

test('지식 관리자는 위키 CLI 를 쓰고 위키 폴더 직접 쓰기는 막는다', () => {
  const cli = 'node packages/harness/src/cli.ts';
  assert.equal(guardDecision('bash', { command: `${cli} wiki write --project p_x --page a.md` }, DATA, 'knowledge'), undefined);
  assert.equal(guardDecision('write', { path: `${WIKI}/a.md` }, DATA, 'knowledge')?.block, true);
  assert.equal(guardDecision('bash', { command: `echo x > "${WIKI}/a.md"` }, DATA, 'knowledge')?.block, true);
});

test('입력이 객체가 아니거나 문자열이 아니면 막지 않는다', () => {
  assert.equal(guardDecision('write', null, DATA), undefined);
  assert.equal(guardDecision('bash', { command: 1 }, DATA), undefined);
  assert.equal(guardDecision('read', { path: `${WIKI}/a.md` }, DATA), undefined);
});

test('기본 내보내기는 tool_call 핸들러를 등록하고 환경 변수 폴더로 판정한다', () => {
  const previous = process.env['GRAPH_PI_DATA_DIR'];
  const previousRole = process.env['GRAPH_PI_ROLE'];
  process.env['GRAPH_PI_DATA_DIR'] = DATA;
  delete process.env['GRAPH_PI_ROLE'];
  try {
    const handlers: ((event: { toolName: string; input: unknown }) => unknown)[] = [];
    guard({ on: (event, handler) => { assert.equal(event, 'tool_call'); handlers.push(handler); } });
    assert.equal(handlers.length, 1);
    const handler = handlers[0];
    assert.ok(handler);
    assert.deepEqual(handler({ toolName: 'write', input: { path: `${WIKI}/a.md` } }), {
      block: true,
      reason: WIKI_GUARD_REASON,
    });
    assert.equal(handler({ toolName: 'write', input: { path: `${DATA}/projects/p_x/notes/a.md` } }), undefined);
  } finally {
    if (previous === undefined) delete process.env['GRAPH_PI_DATA_DIR'];
    else process.env['GRAPH_PI_DATA_DIR'] = previous;
    if (previousRole === undefined) delete process.env['GRAPH_PI_ROLE'];
    else process.env['GRAPH_PI_ROLE'] = previousRole;
  }
});
