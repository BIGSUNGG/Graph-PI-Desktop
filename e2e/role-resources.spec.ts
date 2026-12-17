/**
 * 앱 설정 › 역할별 스킬·확장·MCP(M10). 설치 이름을 실제 파일에서 읽고, 체크한 허용 목록을 role-resources.json에 저장한다.
 * 다음 세션 적용은 src/main/pi/launch.test.ts 와 packages/launcher/src/resources.test.ts 가 같은 파일·launch.json·런처 로딩을 검증한다.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'

function makeFixture(): { base: string; data: string; sessions: string; fakeCli: string } {
  const base = mkdtempSync(join(tmpdir(), 'graph-pi-role-resources-'))
  const data = join(base, 'data')
  const sessions = join(base, 'sessions')
  const agent = join(data, 'pi', 'agent')
  mkdirSync(join(agent, 'skills', 'alpha'), { recursive: true })
  mkdirSync(join(agent, 'extensions'), { recursive: true })
  mkdirSync(sessions, { recursive: true })
  writeFileSync(
    join(agent, 'skills', 'alpha', 'SKILL.md'),
    '---\nname: alpha\ndescription: alpha skill\n---\n',
  )
  writeFileSync(join(agent, 'extensions', 'two.js'), 'export default function () {}\n')
  writeFileSync(
    join(agent, 'mcp.json'),
    JSON.stringify({ mcpServers: { allowed: { command: 'node', args: ['server.js'] } } }),
  )
  const fakeCli = join(base, 'fake-pi-cli.js')
  writeFileSync(fakeCli, `if (process.argv[2] !== '--list-models') process.exit(2)\nprocess.stdout.write('provider model\\n')\n`)
  return { base, data, sessions, fakeCli }
}

test('역할별 스킬·확장·MCP를 켜고 저장하면 다음 세션용 파일에 남는다', async () => {
  const fx = makeFixture()
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      GRAPH_PI_DATA_DIR: fx.data,
      PI_SESSIONS_DIR: fx.sessions,
      GP_PI_BIN: fx.fakeCli,
      APPDATA: join(fx.base, 'appdata'),
      NODE_ENV: 'production',
    },
  })
  try {
    const page = await app.firstWindow()
    await page.setViewportSize({ width: 1240, height: 860 })
    await page.locator('#settings-open').click()
    await page.getByRole('tab', { name: '역할별 스킬·확장·MCP' }).click()
    await expect(page.getByRole('note')).toHaveText(
      '변경은 다음 세션부터 적용됩니다. 실행 중인 세션에는 적용되지 않습니다.',
    )
    await expect(page.getByRole('checkbox', { name: '기획자 스킬 alpha' })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: '기획자 확장 two' })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: '기획자 MCP allowed' })).toBeVisible()

    await page.getByRole('checkbox', { name: '기획자 스킬 alpha' }).check()
    await page.getByRole('checkbox', { name: '기획자 확장 two' }).check()
    await page.getByRole('checkbox', { name: '기획자 MCP allowed' }).check()
    await page.getByRole('button', { name: '저장' }).click()
    await expect(page.getByText('저장했습니다. 다음 세션부터 적용됩니다.', { exact: true })).toBeVisible()

    const saved = JSON.parse(readFileSync(join(fx.data, 'role-resources.json'), 'utf8'))
    expect(saved.version).toBe(1)
    expect(saved.roles.planner).toEqual({ skills: ['alpha'], extensions: ['two'], mcp: ['allowed'] })
    expect(saved.roles.bot).toEqual({ skills: [], extensions: [], mcp: [] })
  } finally {
    await app.close()
  }
})
