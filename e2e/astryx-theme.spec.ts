import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 앱 바탕이 Astryx neutral 다크 테마 토큰(--color-background-body, 다크 #1b1b1b)으로 그려진다. */
test('앱 바탕은 Astryx neutral 다크 테마로 그려진다', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'graph-pi-e2e-'))
  const app = await electron.launch({ args: ['.'], env: { ...process.env, GRAPH_PI_DATA_DIR: dataDir, NODE_ENV: 'production' } })
  try {
    const page = await app.firstWindow()
    await expect(page.locator('.app')).toBeVisible()
    const html = page.locator('html')
    await expect(html).toHaveAttribute('data-theme', 'dark')
    await expect(html).toHaveAttribute('data-astryx-theme', 'neutral')
    await expect(html).toHaveCSS('color-scheme', 'dark')
    await expect(page.locator('.app')).toHaveCSS('background-color', 'rgb(27, 27, 27)')
    await expect(page.locator('.app')).toHaveCSS('color', 'rgb(255, 255, 255)')
  } finally {
    await app.close()
  }
})
