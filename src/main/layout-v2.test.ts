import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { applyLayoutV2Once } from './layout-v2.ts';

test('레이아웃 v2: 마커가 없으면 옛 고정 경로만 지우고 마커를 쓴 뒤, 다음에는 아무것도 지우지 않는다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gpd-layout-v2-'));
  const outside = mkdtempSync(join(tmpdir(), 'gpd-layout-v2-outside-'));
  try {
    writeFileSync(join(dir, 'projects.json'), '{}');
    writeFileSync(join(dir, 'groups.json'), '{}');
    for (const name of ['projects', 'groups', 'launch']) mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, 'projects', 'old.txt'), 'old');
    writeFileSync(join(dir, 'groups', 'old.txt'), 'old');
    writeFileSync(join(dir, 'launch', 'old.txt'), 'old');
    writeFileSync(join(dir, 'keep.json'), 'keep');
    writeFileSync(join(outside, 'keep.txt'), 'keep');

    assert.equal(await applyLayoutV2Once(dir), true);
    for (const name of ['projects.json', 'groups.json', 'projects', 'groups', 'launch']) {
      assert.equal(existsSync(join(dir, name)), false, name);
    }
    assert.equal(existsSync(join(dir, 'keep.json')), true);
    assert.equal(existsSync(join(outside, 'keep.txt')), true);
    assert.equal(existsSync(join(dir, 'layout-v2')), true);

    mkdirSync(join(dir, 'projects'), { recursive: true });
    writeFileSync(join(dir, 'projects', 'new.txt'), 'new');
    assert.equal(await applyLayoutV2Once(dir), false);
    assert.equal(existsSync(join(dir, 'projects', 'new.txt')), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
