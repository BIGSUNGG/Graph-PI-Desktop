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

test('입력이 객체가 아니거나 문자열이 아니면 막지 않는다', () => {
  assert.equal(guardDecision('write', null, DATA), undefined);
  assert.equal(guardDecision('bash', { command: 1 }, DATA), undefined);
  assert.equal(guardDecision('read', { path: `${WIKI}/a.md` }, DATA), undefined);
});

test('기본 내보내기는 tool_call 핸들러를 등록하고 환경 변수 폴더로 판정한다', () => {
  const previous = process.env['GRAPH_PI_DATA_DIR'];
  process.env['GRAPH_PI_DATA_DIR'] = DATA;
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
  }
});
