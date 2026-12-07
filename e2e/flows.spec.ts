/**
 * 화면 흐름 E2E. `e2e/app.spec.ts` 와 같은 실행 관례(임시 데이터 디렉터리 + Electron launch)를 따른다.
 * 여기서는 뷰 전환·그룹 생성 UI 부재·대화 빈 상태·인스펙터 탭 4가지만 확인한다(선택자는 실제 컴포넌트 기준).
 */
import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitForFirstRunStart } from './project-fixture.ts';

const VIEW_TABS = [
  { tab: 'Bots', section: '#view-bots' },
  { tab: '보드', section: '#view-board' },
  { tab: '대화', section: '#view-chat' },
  { tab: '오케스트레이션', section: '#view-orch' },
  { tab: '히스토리', section: '#view-history' }
] as const;

const INSPECTOR_TABS = ['Goal', 'List', 'Loop', 'Audit'] as const;

async function launchApp() {
  const dataDir = await mkdtemp(join(tmpdir(), 'graph-pi-flows-'));
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: dataDir,
      NODE_ENV: 'production'
    }
  });
  const window = await app.firstWindow();
  await expect(window.locator('.app')).toBeVisible();
  // 빈 데이터로 시작하면 Bots 가 열린다(UX-13). 탭을 누르기 전에 그 시작을 기다린다.
  await waitForFirstRunStart(window);
  return { app, window, dataDir };
}

/** 임시 데이터 디렉터리를 매번 지운다(테스트가 사용자 그룹 상태를 오염시키지 않게). */
async function closeApp(app: Awaited<ReturnType<typeof electron.launch>>, dataDir: string): Promise<void> {
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
}

test('5개 화면 탭을 차례로 누르면 각 뷰 섹션이 보인다', async () => {
  const { app, window, dataDir } = await launchApp();
  try {
    for (const view of VIEW_TABS) {
      const tab = window.getByRole('tab', { name: view.tab });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(window.locator(view.section)).toBeVisible();
    }
  } finally {
    await closeApp(app, dataDir);
  }
});

test('사용자가 직접 그룹을 만드는 UI·IPC 가 없다(결정 7)', async () => {
  const { app, window, dataDir } = await launchApp();
  try {
    await expect(window.getByTitle('새 그룹')).toHaveCount(0);
    await expect(window.getByRole('button', { name: '새 그룹' })).toHaveCount(0);

    // 옛 `group` 다이얼로그 이벤트를 보내도 다이얼로그가 열리지 않는다.
    await window.evaluate(() => {
      // 바깥 `window`(Playwright Page)가 이름을 가리므로 브라우저 전역은 globalThis 로 쓴다.
      globalThis.dispatchEvent(new CustomEvent('graph-pi:dialog', { detail: { kind: 'group' } }));
    });
    await expect(window.locator('#dialog')).toHaveCount(0);

    // 그룹은 프로젝트 허브가 `create-group` 명령으로만 만든다. 옛 IPC 채널은 핸들러가 없다.
    const rejected = await window.evaluate(async () => {
      const api = (globalThis as unknown as { api: { invoke: (channel: string, request: unknown) => Promise<unknown> } }).api;
      try {
        await api.invoke('group:create', {});
        return false;
      } catch {
        return true;
      }
    });
    expect(rejected).toBe(true);
  } finally {
    await closeApp(app, dataDir);
  }
});

test('세션이 없는 대화 뷰는 안내 문구를 보여준다', async () => {
  const { app, window, dataDir } = await launchApp();
  try {
    await window.getByRole('tab', { name: '대화' }).click();
    await expect(window.locator('#view-chat')).toBeVisible();
    await expect(window.locator('#view-chat .chat-list')).toContainText('세션이 없습니다');
  } finally {
    await closeApp(app, dataDir);
  }
});

test('인스펙터 Goal/List/Loop/Audit 탭을 누르면 aria-selected 가 따라간다', async () => {
  const { app, window, dataDir } = await launchApp();
  try {
    await window.getByRole('tab', { name: '보드' }).click();
    await expect(window.locator('.insp-tabs')).toBeVisible();

    for (const name of INSPECTOR_TABS) {
      const tab = window.getByRole('tab', { name });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      for (const other of INSPECTOR_TABS) {
        if (other === name) continue;
        await expect(window.getByRole('tab', { name: other })).toHaveAttribute('aria-selected', 'false');
      }
    }
  } finally {
    await closeApp(app, dataDir);
  }
});
