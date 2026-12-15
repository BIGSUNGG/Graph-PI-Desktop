/**
 * 위키 쓰기 가드 확장 테스트(계획 §4.3). store 없이 순수 판정 함수만 돈다.
 * 실행: `node --test packages/harness/src/wiki/guard.test.ts`
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import guard, { WIKI_GUARD_REASON, guardDecision, type GuardPaths } from './guard.ts';

const BS = String.fromCharCode(92);
const DATA = 'C:/Users/tester/.graph-pi/data';
const PROJECT = `${DATA}/projects/p_x`;
const GROUP = `${PROJECT}/group_g1`;
const WIKI = `${PROJECT}/root/wiki`;
const PATHS: GuardPaths = { dataDir: DATA, projectDir: PROJECT, groupDir: GROUP };

test('write·edit 의 위키 폴더 경로는 차단하고, 그 밖의 경로는 통과한다', () => {
  for (const tool of ['write', 'edit']) {
    assert.deepEqual(guardDecision(tool, { path: `${WIKI}/architecture/auth.md` }, PATHS), {
      block: true,
      reason: WIKI_GUARD_REASON,
    });
    assert.equal(guardDecision(tool, { path: `${PROJECT}/root/notes/a.md` }, PATHS), undefined);
    // 저장소의 위키 코드 경로(`packages/harness/src/wiki/...`)는 위키 폴더가 아니다.
    assert.equal(guardDecision(tool, { path: 'packages/harness/src/wiki/guard.ts' }, PATHS), undefined);
    // 그룹 위키(`group_*/wiki`)도 같은 위키다.
    assert.equal(guardDecision(tool, { path: `${GROUP}/wiki/a.md` }, PATHS)?.block, true);
  }
});

test('Windows 역슬래시·대소문자·상대 경로도 같은 위키로 본다', () => {
  const backslash = WIKI.replace(/\//g, BS);
  assert.equal(guardDecision('write', { path: `${backslash}${BS}a.md` }, PATHS)?.block, true);
  assert.equal(guardDecision('write', { path: `${WIKI.toUpperCase()}/a.md` }, PATHS)?.block, true);
  assert.equal(guardDecision('write', { path: 'root/wiki/a.md' }, PATHS)?.block, true);
  assert.equal(guardDecision('write', { path: 'wiki/a.md' }, PATHS)?.block, true);
  assert.equal(guardDecision('write', { path: `${GROUP.toUpperCase()}/wiki/a.md` }, PATHS)?.block, true);
});

test('bash 의 wiki write·wiki resolve 는 차단하고 wiki read·search 는 허용한다', () => {
  const cli = 'node packages/harness/src/cli.ts';
  assert.equal(guardDecision('bash', { command: `${cli} wiki write --page architecture/a.md` }, PATHS)?.block, true);
  assert.equal(guardDecision('bash', { command: `wiki  resolve --project p_x --id KR-001` }, PATHS)?.block, true);
  assert.equal(guardDecision('bash', { command: `${cli} wiki archive --project p_x --page a` }, PATHS)?.block, true);
  assert.equal(guardDecision('bash', { command: `${cli} wiki reflected --project p_x --group g1` }, PATHS)?.block, true);
  assert.equal(guardDecision('bash', { command: `${cli} wiki read --project p_x --page architecture/a.md` }, PATHS), undefined);
  assert.equal(guardDecision('bash', { command: `${cli} wiki search --project p_x --query auth` }, PATHS), undefined);
  assert.equal(guardDecision('bash', { command: `${cli} wiki request --project p_x` }, PATHS), undefined);
});

test('bash 가 위키 폴더 경로를 담으면 차단한다', () => {
  assert.equal(guardDecision('bash', { command: `cat "${WIKI}/architecture/auth.md"` }, PATHS)?.block, true);
  assert.equal(guardDecision('bash', { command: `echo x > root/wiki/a.md` }, PATHS)?.block, true);
  assert.equal(guardDecision('bash', { command: `echo x > ${GROUP}/wiki/a.md` }, PATHS)?.block, true);
  assert.equal(guardDecision('bash', { command: `echo x > group_g1/wiki/a.md` }, PATHS)?.block, true);
  assert.equal(guardDecision('bash', { command: `ls ${PROJECT}/root` }, PATHS), undefined);
});

test('역할별 쓰기 범위: 기획자·설계자는 산출물 폴더, 지식 관리자는 scratch, 리뷰어·감사자는 쓰기 없음', () => {
  const artifact = `${GROUP}/.graph-pi/artifacts/item-1/design.md`;
  assert.equal(guardDecision('write', { path: artifact }, PATHS, 'planner'), undefined);
  assert.equal(guardDecision('write', { path: artifact }, PATHS, 'architect'), undefined);
  assert.equal(guardDecision('edit', { path: artifact }, PATHS, 'architect'), undefined);
  assert.equal(guardDecision('write', { path: `${GROUP}/notes/a.md` }, PATHS, 'planner')?.block, true);
  assert.equal(guardDecision('write', { path: 'C:/repo/src/a.ts' }, PATHS, 'architect')?.block, true);
  assert.equal(guardDecision('write', { path: `${DATA}/scratch/s-1/a.md` }, PATHS, 'knowledge'), undefined);
  assert.equal(guardDecision('write', { path: 'C:/repo/a.ts' }, PATHS, 'knowledge')?.block, true);
  for (const role of ['reviewer', 'auditor', 'querier'] as const) {
    assert.equal(guardDecision('write', { path: artifact }, PATHS, role)?.block, true, role);
    assert.equal(guardDecision('edit', { path: 'C:/repo/a.ts' }, PATHS, role)?.block, true, role);
  }
  assert.equal(guardDecision('write', { path: 'C:/repo/a.ts' }, PATHS, 'implementer'), undefined);
});

test('역할 쓰기 차단 사유는 역할과 쓸 수 있는 곳을 알려 준다', () => {
  assert.match(guardDecision('write', { path: 'C:/repo/a.ts' }, PATHS, 'planner')?.reason ?? '', /planner.*artifacts/);
  assert.match(guardDecision('write', { path: 'C:/repo/a.ts' }, PATHS, 'reviewer')?.reason ?? '', /reviewer.*없음/);
});

test('지식 관리자는 위키 CLI 를 쓰고 위키 폴더 직접 쓰기는 막는다', () => {
  const cli = 'node packages/harness/src/cli.ts';
  assert.equal(guardDecision('bash', { command: `${cli} wiki write --project p_x --page a.md` }, PATHS, 'knowledge'), undefined);
  assert.equal(guardDecision('write', { path: `${WIKI}/a.md` }, PATHS, 'knowledge')?.block, true);
  assert.equal(guardDecision('bash', { command: `echo x > "${WIKI}/a.md"` }, PATHS, 'knowledge')?.block, true);
});

test('PROJECT_DIR·GROUP_DIR 가 없거나 비면 위키·산출물 쓰기를 막는다', () => {
  const noProject: GuardPaths = { dataDir: DATA, projectDir: '', groupDir: GROUP };
  assert.equal(guardDecision('write', { path: `${WIKI}/a.md` }, noProject, 'knowledge')?.block, true);
  assert.equal(guardDecision('bash', { command: 'echo x > a.md' }, noProject, 'knowledge')?.block, true);
  const noGroup: GuardPaths = { dataDir: DATA, projectDir: PROJECT, groupDir: null };
  assert.equal(guardDecision('write', { path: `${GROUP}/.graph-pi/artifacts/item-1/design.md` }, noGroup, 'planner')?.block, true);
  assert.equal(guardDecision('write', { path: 'C:/repo/a.ts' }, noGroup, 'implementer'), undefined);
});

test('입력이 객체가 아니거나 문자열이 아니면 막지 않는다', () => {
  assert.equal(guardDecision('write', null, PATHS), undefined);
  assert.equal(guardDecision('bash', { command: 1 }, PATHS), undefined);
  assert.equal(guardDecision('read', { path: `${WIKI}/a.md` }, PATHS), undefined);
});

test('기본 내보내기는 tool_call 핸들러를 등록하고 환경 변수 폴더로 판정한다', () => {
  const previous = process.env['GRAPH_PI_DATA_DIR'];
  const previousRole = process.env['GRAPH_PI_ROLE'];
  const previousProject = process.env['GRAPH_PI_PROJECT_DIR'];
  const previousGroup = process.env['GRAPH_PI_GROUP_DIR'];
  process.env['GRAPH_PI_DATA_DIR'] = DATA;
  process.env['GRAPH_PI_PROJECT_DIR'] = PROJECT;
  process.env['GRAPH_PI_GROUP_DIR'] = GROUP;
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
    assert.equal(handler({ toolName: 'write', input: { path: `${PROJECT}/root/notes/a.md` } }), undefined);
  } finally {
    if (previous === undefined) delete process.env['GRAPH_PI_DATA_DIR'];
    else process.env['GRAPH_PI_DATA_DIR'] = previous;
    if (previousRole === undefined) delete process.env['GRAPH_PI_ROLE'];
    else process.env['GRAPH_PI_ROLE'] = previousRole;
    if (previousProject === undefined) delete process.env['GRAPH_PI_PROJECT_DIR'];
    else process.env['GRAPH_PI_PROJECT_DIR'] = previousProject;
    if (previousGroup === undefined) delete process.env['GRAPH_PI_GROUP_DIR'];
    else process.env['GRAPH_PI_GROUP_DIR'] = previousGroup;
  }
});
