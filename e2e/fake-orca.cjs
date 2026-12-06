/**
 * 가짜 Orca CLI (e2e 전용, 작업 04g).
 *
 * 앱은 Orca CLI 를 `execFile(orcaBin(), args)` 로 부른다(셸 없음). Windows 에서 `.cmd` 는 셸 없이 실행되지 않고,
 * Electron 은 `NODE_OPTIONS` 를 지워서 `--require` 로 끼워 넣을 수도 없다(실측). 그래서 `GP_ORCA_BIN` 을 node 실행 파일로 두고,
 * 앱의 작업 폴더(cwd)에 `repo.js`·`terminal.js` 같은 스텁을 둔다: `node repo add --path … --json` 은 cwd 의 `repo.js` 를 실행하고,
 * 스텁이 이 파일을 읽어 JSON 봉투를 찍고 끝난다(`installFakeOrca` 가 만든다: e2e/project-fixture.ts).
 *
 * 호출한 인자는 `GP_FAKE_ORCA_LOG` 파일에 한 줄(JSON 배열)씩 남긴다. 아는 명령만 응답한다:
 * `repo add` → 저장소 id, `terminal create` → 터미널 핸들, 나머지(`repo hide`·`terminal close`…) → 빈 성공.
 */
'use strict'

const { appendFileSync } = require('node:fs')
const { basename } = require('node:path')

// argv = [node, '<cwd>/repo.js', 'add', '--path', …]  →  ['repo', 'add', '--path', …]
const args = [basename(process.argv[1] ?? '', '.js'), ...process.argv.slice(2)]
const log = process.env['GP_FAKE_ORCA_LOG']
if (log) appendFileSync(log, `${JSON.stringify(args)}\n`)
const value = (flag) => {
  const at = args.indexOf(flag)
  return at < 0 ? '' : String(args[at + 1] ?? '')
}
const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
let result = {}
if (args[0] === 'repo' && args[1] === 'add') result = { repo: { id: `fake-repo-${stamp}`, path: value('--path'), kind: 'folder' } }
else if (args[0] === 'terminal' && args[1] === 'create') result = { terminal: { handle: `fake-term-${stamp}` } }
process.stdout.write(`${JSON.stringify({ ok: true, result })}\n`)
process.exit(0)
