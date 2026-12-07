import { defineConfig } from '@playwright/test'

// 테스트가 Electron 앱을 직접 launch 하므로 webServer를 두지 않는다.
export default defineConfig({
  testDir: 'e2e',
  // 앱이 시작할 때 모델 목록을 미리 읽으므로 모든 e2e 의 `GP_PI_BIN` 을 가짜 pi 로 둔다.
  globalSetup: './e2e/global-setup.ts',
  workers: 1,
  timeout: 60_000,
  reporter: 'list',
  fullyParallel: false,
  forbidOnly: Boolean(process.env['CI']),
  use: { trace: 'retain-on-failure' }
})
