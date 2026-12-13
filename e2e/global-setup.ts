/**
 * playwright 전역 준비: 앱이 시작할 때 `pi --list-models` 로 모델 목록을 미리 읽는다(UX-15).
 * 모든 e2e 가 진짜 pi 를 부르지 않도록 `GP_PI_BIN` 을 즉시 표를 내는 가짜 `cli.js` 로 둔다.
 * 워커는 이 프로세스의 환경을 물려받고, 각 spec 은 `...process.env` 로 앱에 넘긴다.
 * 다른 표·지연·기록이 필요한 spec 은 자기 `env.GP_PI_BIN` 으로 덮어쓴다(예: e2e/model-lists.spec.ts).
 * 사용자 셸에 이미 `GP_PI_BIN` 이 있어도 덮어쓴다: e2e 는 사용자의 pi 를 부르지 않는다.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFakePiCli } from './project-fixture.ts'

export default function globalSetup(): () => void {
  const dir = mkdtempSync(join(tmpdir(), 'graph-pi-e2e-pi-'))
  process.env['GP_PI_BIN'] = writeFakePiCli(join(dir, 'cli.js'))
  // 프로젝트를 시드한 앱은 프로젝트 봇을 띄우려 Orca CLI 를 부른다. 사용자의 Orca 에 닿지 않게 없는 파일로 둔다.
  // 실제 Orca 를 쓰는 `GP_LIVE=1` 실행과 `GP_ORCA_BIN` 을 스스로 정하는 spec(가짜 Orca 등)은 건드리지 않는다.
  // 앱 창을 띄우지 않는다: 테스트가 사용자의 창을 가리거나 포커스를 빼앗지 않게. 창을 보며 디버깅할 때는 `GRAPH_PI_HEADLESS=0`.
  process.env['GRAPH_PI_HEADLESS'] ??= '1'
  if (process.env['GP_LIVE'] !== '1') process.env['GP_ORCA_BIN'] = join(dir, 'no-such-orca.exe')
  return () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
}
