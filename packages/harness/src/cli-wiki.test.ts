/**
 * `wiki` CLI 테스트(ADR-0019·SPEC-llm-wiki): 하위 명령 12개, 범위·권한·종료 코드, Root/Group 위키, KR 알림.
 * 실행: `node --test packages/harness/src/cli-wiki.test.ts`
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SESSION_ROLE_LABELS } from '../../../src/shared/contract/bots.ts';
import { botSessionName } from '../../../src/shared/bots/names.ts';
import { stateFile } from './paths.ts';
import { createHarnessStore } from './store.ts';

const CLI = join(import.meta.dirname, 'cli.ts');

function childEnv(data: string, extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env['PI_SESSION_ID'];
  delete env['GRAPH_PI_ROLE'];
  return { ...env, GRAPH_PI_DATA_DIR: data, ...extra };
}

type Run = { status: number; stdout: string; stderr: string };

function run(data: string, argv: string[], extraEnv: Record<string, string | undefined> = {}): Run {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...argv], {
      encoding: 'utf8',
      env: childEnv(data, extraEnv),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { status: failure.status ?? -1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' };
  }
}

type Fixture = {
  base: string;
  data: string;
  repo: string;
  projectRoot: string;
  groupFolder: string;
  body: string;
  badBody: string;
  warnBody: string;
  branch: string;
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
}

function validBody(): string {
  return [
    '## 정의',
    '토큰 서명을 확인해 요청을 인증하는 절차다.',
    '',
    '## 쓰는 곳',
    '- 인증 미들웨어에서 쓴다. `src/auth.ts`',
    '',
    '## 근거',
    '- `src/auth.ts` 구현에서 확인했다.',
    '',
  ].join('\n');
}

/** data 폴더 + git 저장소 + Root/Group 위키 작성자 목록. 본문은 kind term 의 E 검사를 통과한다. */
function fixture(label: string): Fixture {
  const base = mkdtempSync(join(tmpdir(), `harness-wiki-${label}-`));
  const data = join(base, 'data');
  const repo = join(base, 'repo');
  const projectFolder = join(data, 'projects', 'p1');
  const projectRoot = join(projectFolder, 'root');
  const rootWiki = join(projectRoot, 'wiki');
  const groupFolder = join(data, 'group_g1');
  const groupWiki = join(groupFolder, 'wiki');
  mkdirSync(join(rootWiki, '.wiki'), { recursive: true });
  mkdirSync(join(groupWiki, '.wiki'), { recursive: true });
  writeFileSync(join(rootWiki, '.wiki', 'writers.json'), JSON.stringify(['km', 'kg']));
  writeFileSync(join(groupWiki, '.wiki', 'writers.json'), JSON.stringify(['kg']));

  mkdirSync(join(repo, 'src'), { recursive: true });
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'src', 'auth.ts'), "export const AUTH = 'one';\n");
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'first');
  const branch = git(repo, 'branch', '--show-current');

  writeFileSync(
    join(data, 'projects.json'),
    JSON.stringify({
      version: 1,
      projects: [
        { id: 'p1', name: 'P', slug: 'p1', folder: projectFolder, repos: [{ path: repo }] },
      ],
    }),
  );
  writeFileSync(
    join(data, 'groups.json'),
    JSON.stringify({
      version: 1,
      groups: [{ id: 'g1', name: 'g1', projectId: 'p1', hubCwd: groupFolder }],
    }),
  );

  const body = join(base, 'body.md');
  writeFileSync(body, validBody());
  const badBody = join(base, 'bad.md');
  writeFileSync(badBody, '## 정의\n토큰 서명을 확인한다.\n');
  const warnBody = join(base, 'warn.md');
  writeFileSync(
    warnBody,
    [
      '## 정의',
      '토큰 서명을 확인해 요청을 인증한다. 아마 이것이 핵심이다.',
      '',
      '## 쓰는 곳',
      '- 인증 미들웨어에서 쓴다.',
      '',
      '## 근거',
      '- 구현에서 확인했다.',
      '',
    ].join('\n'),
  );

  return { base, data, repo, projectRoot, groupFolder, body, badBody, warnBody, branch };
}

function writeArgs(f: Fixture, extra: string[] = []): string[] {
  return [
    'wiki', 'write', '--project', 'p1', '--writer', 'km',
    '--page', 'auth-term', '--base-revision', '0',
    '--title', '인증', '--kind', 'term',
    '--summary', '토큰 서명을 확인해 요청을 인증하는 절차를 정리한다.',
    '--body-file', f.body, '--reason', '첫 작성', ...extra,
  ];
}

async function messagesOf(f: Fixture) {
  const store = createHarnessStore({ stateFile: stateFile(f.projectRoot), scope: 'project' });
  return (await store.snapshot('p1')).messages;
}

test('wiki --help 는 하위 명령 12개를 보여주고 범위·하위 명령 오류는 exit 2 다', () => {
  const f = fixture('help');
  const help = run(f.data, ['wiki', '--help']);
  assert.equal(help.status, 0);
  for (const sub of [
    'search', 'read', 'template', 'write', 'archive', 'history',
    'request', 'requests', 'resolve', 'lint', 'status', 'reflected',
  ]) {
    assert.match(help.stdout, new RegExp(`wiki ${sub} `));
  }
  const overview = run(f.data, ['help']);
  assert.match(overview.stdout, /^  wiki +프로젝트 위키/m);

  const missing = run(f.data, ['wiki', '--project', 'p1']);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /wiki 하위 명령이 필요합니다 \(search, read, template, write, archive, history, request, requests, resolve, lint, status, reflected\)/);
  const noProject = run(f.data, ['wiki', 'search', '--group', 'g1', '--query', '인증']);
  assert.equal(noProject.status, 2);
  assert.match(noProject.stderr, /wiki 는 --project 범위 전용입니다/);
  const statusGroup = run(f.data, ['wiki', 'status', '--project', 'p1', '--group', 'g1']);
  assert.equal(statusGroup.status, 2);
  assert.match(statusGroup.stderr, /wiki status 는 Root 위키 전용입니다/);
  const lintGroup = run(f.data, ['wiki', 'lint', '--project', 'p1', '--group', 'g1', '--file-requests']);
  assert.equal(lintGroup.status, 2);
  assert.match(lintGroup.stderr, /--group 과 --file-requests 는 함께 쓸 수 없습니다/);
  const unknown = run(f.data, ['wiki', 'readd', '--project', 'p1']);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /알 수 없는 하위 명령: readd/);
});

test('wiki template 은 kind 9가지 본문을 내고 모르는 kind 는 exit 2 다', () => {
  const f = fixture('template');
  for (const kind of ['structure', 'feature', 'plan', 'term', 'work', 'decision', 'issue', 'attempt', 'howto']) {
    const out = run(f.data, ['wiki', 'template', '--project', 'p1', '--kind', kind]);
    assert.equal(out.status, 0, `${kind}: ${out.stderr}`);
    assert.match(out.stdout, /^## /);
  }
  const bad = run(f.data, ['wiki', 'template', '--project', 'p1', '--kind', 'nope']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /모르는 위키 kind 입니다: nope/);
});

test('작성자만 쓰고, 쓰면 페이지·문서가 생기며 W 는 warn 줄로 알린다', () => {
  const f = fixture('writer');
  const denied = run(f.data, [
    'wiki', 'write', '--project', 'p1', '--writer', 'impl',
    '--page', 'auth-term', '--base-revision', '0',
    '--title', '인증', '--kind', 'term',
    '--summary', '토큰 서명을 확인해 요청을 인증하는 절차를 정리한다.',
    '--body-file', f.body, '--reason', '첫 작성',
  ]);
  assert.equal(denied.status, 1);
  assert.equal(denied.stderr.trim(), '위키는 지식 관리자만 쓸 수 있습니다');
  assert.equal(existsSync(join(f.projectRoot, 'wiki', 'pages', 'auth-term.md')), false);

  const roleDenied = run(
    f.data,
    writeArgs(f),
    { GRAPH_PI_ROLE: 'implementer' },
  );
  assert.equal(roleDenied.status, 1);
  assert.equal(roleDenied.stderr.trim(), '위키는 지식 관리자만 쓸 수 있습니다');

  const written = run(f.data, writeArgs(f, ['--status', 'verified', '--anchor', 'repo@src/auth.ts']));
  assert.equal(written.status, 0, written.stderr);
  assert.match(written.stdout, /^ok wiki auth-term rev=1/m);
  const root = join(f.projectRoot, 'wiki');
  assert.equal(existsSync(join(root, 'pages', 'auth-term.md')), true);
  assert.equal(existsSync(join(root, 'SCHEMA.md')), true);
  assert.equal(existsSync(join(root, 'STATUS.md')), true);
  assert.match(readFileSync(join(root, 'index.md'), 'utf8'), /\[\[auth-term\]\]/);
  assert.match(readFileSync(join(root, '.wiki', 'events.jsonl'), 'utf8'), /"type":"write"/);

  const warned = run(f.data, [
    'wiki', 'write', '--project', 'p1', '--writer', 'km',
    '--page', 'warn-term', '--base-revision', '0',
    '--title', '경고 용어', '--kind', 'term',
    '--summary', '추측 표현이 있는 페이지가 경고와 함께 저장되는지 확인한다.',
    '--body-file', f.warnBody, '--reason', '경고 확인',
  ]);
  assert.equal(warned.status, 0, warned.stderr);
  assert.match(warned.stdout, /^ok wiki warn-term rev=1/m);
  assert.match(warned.stdout, /^warn\thedge\t/m);
});

test('wiki write 는 등급 E 위반·base-revision 없음·잘못된 값을 exit 2 로 거부하고 아무것도 쓰지 않는다', () => {
  const f = fixture('usage');
  const eBad = run(f.data, [
    'wiki', 'write', '--project', 'p1', '--writer', 'km',
    '--page', 'bad-term', '--base-revision', '0',
    '--title', '인증', '--kind', 'term',
    '--summary', '필수 절이 빠진 페이지가 거부되는지 확인한다.',
    '--body-file', f.badBody, '--reason', '검사',
  ]);
  assert.equal(eBad.status, 2);
  assert.match(eBad.stderr, /필수 절이 없습니다/);
  assert.equal(existsSync(join(f.projectRoot, 'wiki', 'pages', 'bad-term.md')), false);

  const noBase = run(f.data, writeArgs(f).filter((token, index, list) => token !== '--base-revision' && list[index - 1] !== '--base-revision'));
  assert.equal(noBase.status, 2);
  const badSlug = run(f.data, ['wiki', 'read', '--project', 'p1', '--page', '../x']);
  assert.equal(badSlug.status, 2);
  assert.match(badSlug.stderr, /페이지 slug 는 \[a-z0-9-\]\+ 형식이어야 합니다/);
  const badKind = run(f.data, ['wiki', 'write', '--project', 'p1', '--writer', 'km', '--page', 'x-term', '--base-revision', '0', '--title', 'x', '--kind', 'nope', '--summary', '아무 내용이나 길게 적어 요약 검사를 맞춘다.', '--body-file', f.body, '--reason', 'x']);
  assert.equal(badKind.status, 2);
  assert.match(badKind.stderr, /모르는 위키 kind 입니다/);
  const missingBody = run(f.data, ['wiki', 'write', '--project', 'p1', '--writer', 'km', '--page', 'x-term', '--base-revision', '0', '--title', 'x', '--kind', 'term', '--summary', '아무 내용이나 길게 적어 요약 검사를 맞춘다.', '--body-file', join(f.data, 'none.md'), '--reason', 'x']);
  assert.equal(missingBody.status, 2);
  assert.match(missingBody.stderr, /를 읽을 수 없습니다/);
  assert.equal(existsSync(join(f.projectRoot, 'wiki', 'pages', 'bad-term.md')), false);
  assert.equal(existsSync(join(f.projectRoot, 'wiki', 'pages', 'x-term.md')), false);
  assert.equal(existsSync(join(f.projectRoot, 'wiki', 'pages', 'auth-term.md')), false);
});

test('read 는 앞머리·본문·freshness 를 보여 주고, 소스가 바뀌면 stale 로 바뀐 앵커를 알린다', () => {
  const f = fixture('read');
  const written = run(f.data, writeArgs(f, ['--status', 'verified', '--anchor', 'repo@src/auth.ts']));
  assert.equal(written.status, 0, written.stderr);

  const read = run(f.data, ['wiki', 'read', '--project', 'p1', '--page', 'auth-term']);
  assert.equal(read.status, 0, read.stderr);
  assert.match(read.stdout, /^page: auth-term$/m);
  assert.match(read.stdout, /^wiki: root$/m);
  assert.match(read.stdout, /^kind: term$/m);
  assert.match(read.stdout, /^status: verified$/m);
  assert.match(read.stdout, /^revision: 1$/m);
  assert.match(read.stdout, /^freshness: fresh$/m);
  assert.match(read.stdout, /^backlinks: -$/m);
  assert.match(read.stdout, /^amends: -$/m);
  assert.match(read.stdout, /^---$/m);
  assert.match(read.stdout, /토큰 서명을 확인해/);

  writeFileSync(join(f.repo, 'src', 'auth.ts'), "export const AUTH = 'two';\n");
  git(f.repo, 'add', '-A');
  git(f.repo, 'commit', '-q', '-m', 'change auth');
  const staleRead = run(f.data, ['wiki', 'read', '--project', 'p1', '--page', 'auth-term']);
  assert.equal(staleRead.status, 0, staleRead.stderr);
  assert.match(staleRead.stdout, /^freshness: stale$/m);
  assert.match(staleRead.stdout, new RegExp(`^stale: stale repo@${f.branch}:src/auth\\.ts$`, 'm'));

  const lint = run(f.data, ['wiki', 'lint', '--project', 'p1', '--page', 'auth-term']);
  assert.equal(lint.status, 0, lint.stderr);
  assert.match(lint.stdout, /^stale\tauth-term\t/m);
  const history = run(f.data, ['wiki', 'history', '--project', 'p1', '--page', 'auth-term']);
  assert.equal(history.status, 0, history.stderr);
  assert.match(history.stdout, /^1\t/);
});

test('Root KR 은 번호가 늘고 중복을 알리며, 지식 관리자 방에 한 번 알린다', async () => {
  const f = fixture('requests');
  const one = run(f.data, ['wiki', 'request', '--project', 'p1', '--writer', 'impl', '--question', '첫 질문', '--reason', '이유', '--scope', 'src/auth.ts']);
  assert.equal(one.status, 0, one.stderr);
  assert.equal(one.stdout.trim(), 'ok request KR-001');
  const two = run(f.data, ['wiki', 'request', '--project', 'p1', '--writer', 'rev', '--question', '둘째 질문', '--reason', '이유']);
  assert.equal(two.stdout.trim(), 'ok request KR-002');
  const dup = run(f.data, ['wiki', 'request', '--project', 'p1', '--writer', 'impl', '--question', '첫 질문', '--reason', '또']);
  assert.equal(dup.status, 0, dup.stderr);
  assert.equal(dup.stdout.trim(), 'ok request KR-001 duplicate');

  const messages = await messagesOf(f);
  assert.equal(messages.length, 2);
  assert.equal(messages[0]?.toSessionId, botSessionName(SESSION_ROLE_LABELS.knowledge));
  assert.equal(messages[0]?.body, 'Root KR KR-001');
  assert.equal(messages[1]?.body, 'Root KR KR-002');

  const listed = run(f.data, ['wiki', 'requests', '--project', 'p1', '--status', 'open']);
  assert.deepEqual(listed.stdout.trim().split('\n'), [
    'KR-001\topen\timpl\t첫 질문',
    'KR-002\topen\trev\t둘째 질문',
  ]);

  assert.equal(run(f.data, writeArgs(f)).status, 0);
  const denied = run(f.data, ['wiki', 'resolve', '--project', 'p1', '--writer', 'impl', '--id', 'KR-001', '--page', 'auth-term']);
  assert.equal(denied.status, 1);
  const resolved = run(f.data, ['wiki', 'resolve', '--project', 'p1', '--writer', 'km', '--id', 'KR-001', '--page', 'auth-term', '--unknown', '만료 처리는 미확인']);
  assert.equal(resolved.status, 0, resolved.stderr);
  assert.equal(resolved.stdout.trim(), 'ok resolve KR-001 page=auth-term');
  const byId = run(f.data, ['wiki', 'requests', '--project', 'p1', '--id', 'KR-001']);
  assert.equal(byId.stdout.trim(), 'KR-001\tresolved\timpl\t첫 질문');
  const missing = run(f.data, ['wiki', 'resolve', '--project', 'p1', '--writer', 'km', '--id', 'KR-999', '--page', 'auth-term']);
  assert.equal(missing.status, 1);
  assert.equal(missing.stderr.trim(), '없는 지식 요청입니다: KR-999');
});

test('lint --file-requests 는 stale 페이지마다 Root KR 을 만들고 알린다', async () => {
  const f = fixture('lint');
  assert.equal(run(f.data, writeArgs(f, ['--status', 'verified', '--anchor', 'repo@src/auth.ts'])).status, 0);
  writeFileSync(join(f.repo, 'src', 'auth.ts'), "export const AUTH = 'three';\n");
  git(f.repo, 'add', '-A');
  git(f.repo, 'commit', '-q', '-m', 'change auth again');

  const lint = run(f.data, ['wiki', 'lint', '--project', 'p1', '--writer', 'km', '--file-requests']);
  assert.equal(lint.status, 0, lint.stderr);
  assert.match(lint.stdout, /^ok lint requests=1$/m);
  const messages = await messagesOf(f);
  assert.equal(messages.length, 1);
  assert.equal(messages[0]?.body, 'Root KR KR-001');
  const again = run(f.data, ['wiki', 'lint', '--project', 'p1', '--writer', 'km', '--file-requests']);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /^ok lint requests=0$/m);
});

test('--group 쓰기는 Group 작성자만, search 는 Group 다음 Root 결과를 보여 주고 Group KR 은 알리지 않는다', async () => {
  const f = fixture('group');
  assert.equal(run(f.data, writeArgs(f)).status, 0);
  assert.equal(
    run(f.data, ['wiki', 'write', '--project', 'p1', '--writer', 'km', '--page', 'root-term', '--base-revision', '0', '--title', '루트 용어', '--kind', 'term', '--summary', '루트 위키에만 있는 인증 용어 문서를 작성한다.', '--body-file', f.body, '--reason', '루트']).status,
    0,
  );

  const groupDenied = run(f.data, [
    'wiki', 'write', '--project', 'p1', '--group', 'g1', '--writer', 'km',
    '--page', 'group-term', '--base-revision', '0',
    '--title', '그룹 용어', '--kind', 'term',
    '--summary', '그룹 위키에만 있는 인증 용어 문서를 작성한다.',
    '--body-file', f.body, '--reason', '그룹',
  ]);
  assert.equal(groupDenied.status, 1);
  const groupWrite = run(f.data, [
    'wiki', 'write', '--project', 'p1', '--group', 'g1', '--writer', 'kg',
    '--page', 'group-term', '--base-revision', '0',
    '--title', '그룹 인증 용어', '--kind', 'term',
    '--summary', '그룹 위키에만 있는 인증 용어 문서를 작성한다.',
    '--body-file', f.body, '--reason', '그룹',
  ]);
  assert.equal(groupWrite.status, 0, groupWrite.stderr);
  assert.equal(existsSync(join(f.groupFolder, 'wiki', 'pages', 'group-term.md')), true);

  const groupRead = run(f.data, ['wiki', 'read', '--project', 'p1', '--group', 'g1', '--page', 'group-term']);
  assert.equal(groupRead.status, 0, groupRead.stderr);
  assert.match(groupRead.stdout, /^wiki: group g1$/m);

  const search = run(f.data, ['wiki', 'search', '--project', 'p1', '--group', 'g1', '--query', '인증']);
  assert.equal(search.status, 0, search.stderr);
  const hitLines = search.stdout.trim().split('\n').filter((line) => !line.startsWith('ok search'));
  assert.ok(hitLines.some((line) => line.startsWith('group\tgroup-term\t')));
  assert.ok(hitLines.some((line) => line.startsWith('root\troot-term\t')));
  assert.ok(hitLines.findIndex((line) => line.startsWith('group\t')) < hitLines.findIndex((line) => line.startsWith('root\t')));
  assert.match(search.stdout, /^ok search hits=\d+ mode=keyword reason=model-missing$/m);

  const groupRequest = run(f.data, ['wiki', 'request', '--project', 'p1', '--group', 'g1', '--writer', 'impl', '--question', '그룹 질문', '--reason', '그룹']);
  assert.equal(groupRequest.status, 0, groupRequest.stderr);
  assert.equal((await messagesOf(f)).length, 0);
});

test('status --pending 과 reflected 는 병합 사건을 반영 대기로 보여 주고 반영을 기록한다', async () => {
  const f = fixture('reflect');
  assert.equal(run(f.data, writeArgs(f)).status, 0);
  const { appendGroupEvent } = await import('./wiki/store.ts');
  const rootWiki = join(f.projectRoot, 'wiki');
  await appendGroupEvent(rootWiki, { groupId: 'g1', name: 'g1', state: 'created' });
  const pending = run(f.data, ['wiki', 'status', '--project', 'p1', '--pending']);
  assert.equal(pending.status, 0, pending.stderr);
  assert.equal(pending.stdout.trim(), 'ok status pending=0');

  await appendGroupEvent(rootWiki, {
    groupId: 'g1', name: 'g1', state: 'merged',
    mergeGroupId: 'mg1', mergeHubSessionId: 'hub1',
  });
  const after = run(f.data, ['wiki', 'status', '--project', 'p1', '--pending']);
  assert.equal(after.status, 0, after.stderr);
  assert.match(after.stdout, /^g1\tg1\t\S+\thub1$/m);
  assert.match(after.stdout, /^ok status pending=1$/m);

  const reflected = run(f.data, [
    'wiki', 'reflected', '--project', 'p1', '--group', 'g1', '--writer', 'km',
    '--pages', 'auth-term',
  ]);
  assert.equal(reflected.status, 0, reflected.stderr);
  assert.equal(reflected.stdout.trim(), 'ok reflected g1 pages=1');
  assert.equal(run(f.data, ['wiki', 'status', '--project', 'p1', '--pending']).stdout.trim(), 'ok status pending=0');
  const archive = run(f.data, ['wiki', 'archive', '--project', 'p1', '--writer', 'km', '--page', 'auth-term', '--base-revision', '1', '--reason', '종료']);
  assert.equal(archive.status, 0, archive.stderr);
  assert.equal(archive.stdout.trim(), 'ok archive auth-term rev=2');
});
