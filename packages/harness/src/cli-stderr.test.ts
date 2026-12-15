/**
 * CLI stderr 청결 테스트(AX-06): CLI 를 부를 때마다 Node 모듈 타입 경고가 stderr 로 나오면
 * Pi 에이전트의 도구 출력이 오염된다. `help` 와 상태를 쓰는 명령 모두 경고 없이 끝나야 한다.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const CLI = join(import.meta.dirname, 'cli.ts');

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

/**
 * 자식 env — 경고를 끄는 변수(NODE_OPTIONS=--no-warnings, NODE_NO_WARNINGS=1)를 지운다.
 * 그대로 물려주면 실행 환경에 따라 stderr 검사가 공허해진다(경고가 원래 꺼져 통과).
 * PI_SESSION_ID 도 지운다 — Pi 셸 안에서 돌 때 기록자 기본값이 셸 세션으로 바뀌지 않게 한다.
 */
function childEnv(data: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, GRAPH_PI_DATA_DIR: data };
  delete env['NODE_OPTIONS'];
  delete env['NODE_NO_WARNINGS'];
  delete env['PI_SESSION_ID'];
  return env;
}

/** 성공·실패 모두 stderr 를 꺼내야 하므로 execFileSync 대신 spawnSync 로 받는다. */
function run(data: string, argv: string[]): Run {
  const result = spawnSync(process.execPath, [CLI, ...argv], {
    encoding: 'utf8',
    env: childEnv(data),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/** stderr 는 정확히 빈 문자열이어야 한다 — 경고 문자열 검사만으로는 다른 잡음이 숨는다. */
function assertQuiet(command: string, result: Run): void {
  assert.equal(result.status, 0, `${command} 이 실패했습니다: ${result.stderr}`);
  assert.equal(result.stderr, '', `${command} stderr 가 비어 있지 않습니다: ${result.stderr}`);
}

test('help 는 stderr 가 정확히 비어 있다', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-stderr-'));
  try {
    assertQuiet('help', run(data, ['help']));
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test('상태를 쓰는 명령도 stderr 가 정확히 비어 있다', () => {
  const data = mkdtempSync(join(tmpdir(), 'harness-stderr-write-'));
  try {
    writeFileSync(join(data, 'groups.json'), JSON.stringify({ version: 1, groups: [{ id: 'g1', name: 'g1', hubCwd: join(data, 'group_g1') }] }));
    const created = run(data, ['goal', '--group', 'g1', '--writer', 'hub', '--objective', '경고 없는 CLI', '--check', '테스트']);
    assertQuiet('goal', created);
    assert.match(created.stdout, /^ok goal \S+/m);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});
