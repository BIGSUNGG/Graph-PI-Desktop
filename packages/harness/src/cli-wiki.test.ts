/**
 * `wiki` CLI 테스트(계획 W2, SPEC-llm-wiki 수용 기준): 하위 명령 7개, 범위·권한·경로 오류, 페이지·요청·stale 출력.
 * 실행: `node --test packages/harness/src/cli-wiki.test.ts`
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const CLI = join(import.meta.dirname, 'cli.ts');

/** 자식 env — 테스트가 Pi 셸 안에서 돌아도 PI_SESSION_ID 가 새지 않게 지운다. */
function childEnv(data: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, GRAPH_PI_DATA_DIR: data };
  delete env['PI_SESSION_ID'];
  return env;
}

type Run = { status: number; stdout: string; stderr: string };

function run(data: string, argv: string[]): Run {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...argv], {
      encoding: 'utf8',
      env: childEnv(data),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return { status: failure.status ?? -1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' };
  }
}

type Fixture = { data: string; repo: string; body: string };

/** data 폴더 + git 저장소 + 본문 파일. 작성자 목록은 앱이 하는 것처럼 `km` 만 둔다. */
function fixture(label: string): Fixture {
  const base = mkdtempSync(join(tmpdir(), `harness-wiki-${label}-`));
  const data = join(base, 'data');
  const repo = join(base, 'repo');
  mkdirSync(join(data, 'projects', 'p1', 'root', 'wiki', '.meta'), { recursive: true });
  writeFileSync(join(data, 'projects', 'p1', 'root', 'wiki', '.meta', 'writers.json'), '["km"]');
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ version: 1, projects: [{ id: 'p1', name: 'p1', slug: 'p1', folder: join(data, 'projects', 'p1'), repos: [] }] }));
  mkdirSync(join(repo, 'src'), { recursive: true });
  git(repo, 'init', '-q');
  writeFileSync(join(repo, 'src', 'auth.ts'), "export const AUTH = 'one';\n");
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'first');
  const body = join(base, 'body.md');
  writeFileSync(body, '토큰 검증은 서명으로 한다.\n');
  return { data, repo, body };
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
}

function head(repo: string): string {
  return git(repo, 'rev-parse', 'HEAD');
}

function writePage(f: Fixture, extra: string[] = []): Run {
  return run(f.data, [
    'wiki',
    'write',
    '--project',
    'p1',
    '--writer',
    'km',
    '--page',
    'architecture/auth.md',
    '--title',
    '인증 흐름',
    '--module',
    'auth',
    '--status',
    'verified',
    '--repo',
    f.repo,
    '--source',
    'src/auth.ts',
    '--body-file',
    f.body,
    ...extra,
  ]);
}

function wikiRoot(f: Fixture): string {
  return join(f.data, 'projects', 'p1', 'root', 'wiki');
}

test('wiki --help 는 하위 명령 7개를 보여주고, 하위 명령 없이는 사용법 오류다', () => {
  const f = fixture('help');
  const help = run(f.data, ['wiki', '--help']);
  assert.equal(help.status, 0);
  for (const sub of ['search', 'read', 'write', 'request', 'requests', 'resolve', 'sync']) {
    assert.match(help.stdout, new RegExp(`wiki ${sub} `));
  }
  const overview = run(f.data, ['help']);
  assert.match(overview.stdout, /^  wiki +프로젝트 위키/m);

  const missing = run(f.data, ['wiki', '--project', 'p1']);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /wiki 하위 명령이 필요합니다 \(search, read, write, request, requests, resolve, sync\)/);
  const group = run(f.data, ['wiki', 'search', '--group', 'g1', '--query', '인증']);
  assert.equal(group.status, 2);
  assert.match(group.stderr, /wiki 는 --project 범위 전용입니다/);
  const unknown = run(f.data, ['wiki', 'readd', '--project', 'p1']);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /알 수 없는 하위 명령: readd/);
});

test('지식 관리자만 쓰고, 쓰면 페이지·색인·로그·SCHEMA 가 생기며, 거부는 아무것도 남기지 않는다', () => {
  const f = fixture('writer');
  const denied = run(f.data, [
    'wiki', 'write', '--project', 'p1', '--writer', 'impl',
    '--page', 'architecture/auth.md', '--title', 'x', '--module', 'y', '--body-file', f.body,
  ]);
  assert.equal(denied.status, 1);
  assert.equal(denied.stderr.trim(), '위키는 지식 관리자만 쓸 수 있습니다');
  assert.deepEqual(readdirSync(wikiRoot(f)), ['.meta']);

  const written = writePage(f);
  assert.equal(written.status, 0);
  assert.equal(written.stdout.trim(), 'ok wiki architecture/auth.md');
  const root = wikiRoot(f);
  assert.match(readFileSync(join(root, 'architecture', 'auth.md'), 'utf8'), /^---\ntitle: "인증 흐름"\n/);
  assert.match(readFileSync(join(root, 'architecture', 'auth.md'), 'utf8'), /verified_commit: "/);
  assert.match(readFileSync(join(root, 'index.md'), 'utf8'), /\(architecture\/auth\.md\)/);
  assert.match(readFileSync(join(root, 'log.md'), 'utf8'), /km\tarchitecture\/auth\.md\tverified/);
  assert.equal(existsSync(join(root, 'SCHEMA.md')), true);

  // 해결도 작성자만 — 목록 밖 세션은 exit 1 이고 요청 기록이 바뀌지 않는다.
  const requested = run(f.data, ['wiki', 'request', '--project', 'p1', '--writer', 'impl', '--question', '왜?', '--reason', '모름']);
  assert.match(requested.stdout, /ok request KR-001/);
  const before = readFileSync(join(root, '.meta', 'requests.jsonl'), 'utf8');
  const resolveDenied = run(f.data, [
    'wiki', 'resolve', '--project', 'p1', '--writer', 'impl', '--id', 'KR-001', '--page', 'architecture/auth.md',
  ]);
  assert.equal(resolveDenied.status, 1);
  assert.equal(resolveDenied.stderr.trim(), '위키는 지식 관리자만 쓸 수 있습니다');
  assert.equal(readFileSync(join(root, '.meta', 'requests.jsonl'), 'utf8'), before);
});

test('검색은 제목 일치를 먼저 내고 점수 0 은 빼며, 읽기는 앞머리·본문을 보여 준다', () => {
  const f = fixture('read');
  assert.equal(writePage(f).status, 0);
  writeFileSync(f.body, '캔버스에 카드를 그린다.\n');
  const second = run(f.data, [
    'wiki', 'write', '--project', 'p1', '--writer', 'km', '--page', 'implementation/board.md',
    '--title', '보드 그리기', '--module', 'board', '--body-file', f.body,
  ]);
  assert.equal(second.status, 0);

  const hits = run(f.data, ['wiki', 'search', '--project', 'p1', '--query', '인증 흐름']);
  assert.equal(hits.status, 0);
  assert.equal(hits.stdout.split('\n')[0], 'architecture/auth.md\tverified\t인증 흐름\t토큰 검증은 서명으로 한다.');
  const none = run(f.data, ['wiki', 'search', '--project', 'p1', '--query', '없는단어']);
  assert.equal(none.status, 0);
  assert.equal(none.stdout.trim(), 'ok search hits=0');

  const read = run(f.data, ['wiki', 'read', '--project', 'p1', '--page', 'architecture/auth.md']);
  assert.equal(read.status, 0);
  const lines = read.stdout.split('\n');
  assert.equal(lines[0], 'page: architecture/auth.md');
  assert.equal(lines[1], 'status: verified');
  assert.equal(lines[2], '---');
  assert.equal(lines.slice(3).join('\n').trim(), '토큰 검증은 서명으로 한다.');

  const missing = run(f.data, ['wiki', 'read', '--project', 'p1', '--page', 'architecture/none.md']);
  assert.equal(missing.status, 1);
  assert.equal(missing.stderr.trim(), '없는 위키 페이지입니다: architecture/none.md');
});

test('지식 요청은 id 가 늘고, 목록·필터·해결이 동작하며 없는 요청 해결은 exit 1 이다', () => {
  const f = fixture('requests');
  assert.equal(writePage(f).status, 0);
  const one = run(f.data, ['wiki', 'request', '--project', 'p1', '--writer', 'impl', '--question', '첫 질문', '--reason', '이유', '--scope', 'src/a.ts']);
  const two = run(f.data, ['wiki', 'request', '--project', 'p1', '--writer', 'rev', '--question', '둘째 질문', '--reason', '이유']);
  assert.equal(one.stdout.trim(), 'ok request KR-001');
  assert.equal(two.stdout.trim(), 'ok request KR-002');

  const listed = run(f.data, ['wiki', 'requests', '--project', 'p1', '--status', 'open']);
  assert.deepEqual(listed.stdout.trim().split('\n'), [
    'KR-001\topen\t-\timpl\t첫 질문',
    'KR-002\topen\t-\trev\t둘째 질문',
  ]);

  const resolved = run(f.data, [
    'wiki', 'resolve', '--project', 'p1', '--writer', 'km', '--id', 'KR-001',
    '--page', 'architecture/auth.md', '--unknown', '만료 처리는 미확인',
  ]);
  assert.equal(resolved.status, 0);
  assert.equal(resolved.stdout.trim(), 'ok resolve KR-001 page=architecture/auth.md');
  const openOnly = run(f.data, ['wiki', 'requests', '--project', 'p1', '--status', 'open']);
  assert.equal(openOnly.stdout.trim(), 'KR-002\topen\t-\trev\t둘째 질문');
  const byId = run(f.data, ['wiki', 'requests', '--project', 'p1', '--id', 'KR-001']);
  assert.equal(byId.stdout.trim(), 'KR-001\tresolved\tarchitecture/auth.md\timpl\t첫 질문');

  const unknown = run(f.data, ['wiki', 'resolve', '--project', 'p1', '--writer', 'km', '--id', 'KR-999', '--page', 'architecture/auth.md']);
  assert.equal(unknown.status, 1);
  assert.equal(unknown.stderr.trim(), '없는 지식 요청입니다: KR-999');
});

test('소스가 바뀌면 read 는 stale 과 바뀐 파일을 보여 주고 sync 가 그것을 나열한다', () => {
  const f = fixture('stale');
  assert.equal(writePage(f).status, 0);
  assert.equal(run(f.data, ['wiki', 'sync', '--project', 'p1']).stdout.trim(), 'ok sync stale=0');

  writeFileSync(join(f.repo, 'src', 'auth.ts'), "export const AUTH = 'two';\n");
  git(f.repo, 'add', '-A');
  git(f.repo, 'commit', '-q', '-m', 'change auth');

  const read = run(f.data, ['wiki', 'read', '--project', 'p1', '--page', 'architecture/auth.md']);
  assert.equal(read.status, 0);
  assert.equal(read.stdout.split('\n')[1], 'status: stale');
  assert.match(read.stdout.split('\n')[2] ?? '', /^reason: .*src\/auth\.ts/);
  const sync = run(f.data, ['wiki', 'sync', '--project', 'p1']);
  assert.match(sync.stdout.trim(), /^architecture\/auth\.md\t.*src\/auth\.ts/);

  // 현재 HEAD 로 다시 쓰면 verified 로 돌아간다.
  assert.equal(writePage(f).status, 0);
  assert.equal(run(f.data, ['wiki', 'read', '--project', 'p1', '--page', 'architecture/auth.md']).stdout.split('\n')[1], 'status: verified');
  assert.equal(head(f.repo).length, 40);
});

test('경로·값·본문 파일 오류는 아무것도 쓰지 않고 exit 2 이며 문구가 SPEC 과 같다', () => {
  const f = fixture('usage');
  const cases: [string[], RegExp][] = [
    [['wiki', 'write', '--project', 'p1', '--writer', 'km', '--page', '../x.md', '--title', 'x', '--module', 'y', '--body-file', f.body], /페이지 경로에 \.\. 또는 절대 경로를 쓸 수 없습니다: \.\.\/x\.md/],
    [['wiki', 'write', '--project', 'p1', '--writer', 'km', '--page', 'other/x.md', '--title', 'x', '--module', 'y', '--body-file', f.body], /페이지 경로는 <폴더>\/<이름>\.md 형식이어야 합니다/],
    [['wiki', 'write', '--project', 'p1', '--writer', 'km', '--page', 'architecture/a.md', '--title', 'x', '--module', 'y', '--level', '4', '--body-file', f.body], /--level 은 1\|2\|3 중 하나여야 합니다/],
    [['wiki', 'write', '--project', 'p1', '--writer', 'km', '--page', 'architecture/a.md', '--title', 'x', '--module', 'y', '--status', 'stale', '--body-file', f.body], /--status 는 verified\|draft 중 하나여야 합니다/],
    [['wiki', 'write', '--project', 'p1', '--writer', 'km', '--page', 'architecture/a.md', '--title', 'x', '--module', 'y', '--body-file', join(f.data, 'none.md')], / 를 읽을 수 없습니다/],
    [['wiki', 'write', '--project', 'p1', '--writer', 'km', '--page', 'architecture/a.md', '--title', 'x', '--module', 'y', '--status', 'verified', '--body-file', f.body], /verified 페이지에는 --repo, --commit, --source 가 필요합니다/],
  ];
  for (const [argv, expected] of cases) {
    const result = run(f.data, argv);
    assert.equal(result.status, 2, `${argv.join(' ')} → ${result.status} ${result.stderr}`);
    assert.match(result.stderr, expected);
  }
  // 오류 경로는 페이지도 SCHEMA 도 만들지 않는다(작성자 목록만 원래 있던 것).
  assert.deepEqual(readdirSync(wikiRoot(f)), ['.meta']);
});
