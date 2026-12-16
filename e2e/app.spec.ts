import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitForFirstRunStart } from './project-fixture.ts';

/**
 * 앱이 실제로 뜨는지 확인하는 최소 스모크. 외부 CLI 없이도 창과 셸은 렌더되어야 한다.
 * 데이터 디렉터리는 임시 폴더로 격리해 사용자의 실제 그룹 상태를 건드리지 않는다.
 */
test('앱이 부팅되어 대화 화면으로 시작하고 셸과 화면 전환이 동작한다', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'graph-pi-e2e-'));
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: dataDir,
      NODE_ENV: 'production',
    },
  });

  const window = await app.firstWindow();
  await expect(window.locator('.app')).toBeVisible();
  // 빈 데이터로 시작하면 대화 화면(첫 줄 `전체` 방)이 열린다(UX-13). 탭을 누르기 전에 그 시작을 기다린다.
  await waitForFirstRunStart(window);

  // 좌측 레일과 뷰 전환 컨트롤이 목업 클래스 그대로 존재한다.
  await expect(window.locator('.sidebar, .rail').first()).toBeVisible();
  await expect(window.locator('.topbar').first()).toBeVisible();

  // 보드 탭은 누를 때마다 보드↔대화를 오간다.
  const board = window.getByRole('tab', { name: '보드' })
  await board.click();
  await expect(board).toHaveAttribute('aria-selected', 'true');
  await expect(window.locator('#view-board')).toBeVisible();
  await board.click();
  await expect(board).toHaveAttribute('aria-selected', 'false');
  await expect(window.locator('#view-chat')).toBeVisible();

  await app.close();
});
