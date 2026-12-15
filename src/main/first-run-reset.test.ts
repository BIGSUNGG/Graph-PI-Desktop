import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { applyFirstRunResetOnce } from './first-run-reset.ts';

test('첫 실행 초기화: 표식이 없으면 앱 기록을 한 번 지우고 설정의 view 만 chat 으로 바꾼다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gpd-first-run-'));
  const outside = mkdtempSync(join(tmpdir(), 'gpd-first-run-outside-'));
  try {
    writeFileSync(join(dir, 'projects.json'), '{}');
    writeFileSync(join(dir, 'groups.json'), '{}');
    for (const name of ['projects', 'groups', 'launch']) mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, 'projects', 'old.txt'), 'old');
    writeFileSync(join(dir, 'groups', 'old.txt'), 'old');
    writeFileSync(join(dir, 'launch', 'old.txt'), 'old');
    writeFileSync(join(dir, 'terminal-layout.json'), JSON.stringify({ version: 1, root: null }));
    writeFileSync(join(dir, 'layout-v2'), 'old');
    writeFileSync(join(dir, 'keep.json'), 'keep');
    writeFileSync(join(outside, 'keep.txt'), 'keep');
    writeFileSync(
      join(dir, 'app-settings.json'),
      JSON.stringify({ view: 'board', background: false, keptProjectIds: ['p1'] }),
    );

    assert.equal(await applyFirstRunResetOnce(dir), true);
    for (const name of ['projects.json', 'groups.json', 'projects', 'groups', 'launch', 'terminal-layout.json']) {
      assert.equal(existsSync(join(dir, name)), false, name);
    }
    assert.equal(existsSync(join(dir, 'keep.json')), true);
    assert.equal(existsSync(join(dir, 'layout-v2')), true);
    assert.equal(existsSync(join(outside, 'keep.txt')), true);
    const settings = JSON.parse(readFileSync(join(dir, 'app-settings.json'), 'utf8')) as Record<string, unknown>;
    assert.equal(settings['view'], 'chat');
    assert.equal(settings['background'], false);
    assert.deepEqual(settings['keptProjectIds'], ['p1']);
    assert.equal(existsSync(join(dir, 'layout-v3')), true);
    assert.equal(Number.isNaN(Date.parse(readFileSync(join(dir, 'layout-v3'), 'utf8').trim())), false);

    const markerBefore = readFileSync(join(dir, 'layout-v3'), 'utf8');
    mkdirSync(join(dir, 'projects'), { recursive: true });
    writeFileSync(join(dir, 'projects', 'new.txt'), 'new');
    assert.equal(await applyFirstRunResetOnce(dir), false);
    assert.equal(existsSync(join(dir, 'projects', 'new.txt')), true);
    assert.equal(readFileSync(join(dir, 'layout-v3'), 'utf8'), markerBefore);
    assert.equal(readdirSync(join(dir, 'projects')).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
