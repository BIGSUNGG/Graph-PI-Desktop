/**
 * 가짜 Orca CLI (e2e 전용, 작업 04g).
 *
 * 앱은 Orca CLI 를 `execFile(orcaBin(), args)` 로 부른다(셸 없음). Windows 에서 `.cmd` 는 셸 없이 실행되지 않고,
 * Electron 은 `NODE_OPTIONS` 를 지워서 `--require` 로 끼워 넣을 수도 없다(실측). 그래서 `GP_ORCA_BIN` 을 node 실행 파일로 두고,
 * 앱의 작업 폴더(cwd)에 `repo.js`·`terminal.js` 같은 스텁을 둔다: `node repo add --path … --json` 은 cwd 의 `repo.js` 를 실행하고,
 * 스텁이 이 파일을 읽어 JSON 봉투를 찍고 끝난다(`installFakeOrca` 가 만든다: e2e/project-fixture.ts).
 *
 * 호출한 인자는 `GP_FAKE_ORCA_LOG` 파일에 한 줄(JSON 배열)씩 남긴다. 아는 명령만 응답한다:
 * `repo add` → 저장소 id, `terminal create` → 터미널 핸들, 나머지(`repo hide`·`terminal close`·`agent launch`…) → 빈 성공.
 * `agent launch` 는 프로젝트 없음 그룹의 허브를 띄울 때 부른다: 호출만 남기고 터미널은 만들지 않는다.
 * `worktree create` 는 실제로 있는 폴더를 만들고 `{ worktree: { id, path, branch, displayName } }` 를 돌려주며, 같은 행을
 * `GP_ORCA_FIXTURE` 스냅샷(`worktrees`)에 덧붙여 앱의 3초 폴링이 새 워크트리를 목록에 싣게 한다.
 *
 * 삭제 실패 주입(그룹 삭제 부분 실패 e2e): `GP_FAKE_ORCA_FAIL_RM=<워크트리 id>` 이거나 `GP_FAKE_ORCA_FAIL_RM_FILE` 이 가리키는
 * 파일의 내용이 그 id 면 `worktree rm --worktree <id>` 가 거부 봉투를 찍고 0 이 아닌 코드로 끝난다.
 * 파일은 호출마다 다시 읽으므로 테스트가 앱을 끄지 않고 주입을 풀 수 있다(빈 파일 = 주입 없음).
 * 시작 실패 주입(첫 프롬프트로 pi 시작 실패 e2e): `GP_FAKE_ORCA_FAIL_LAUNCH=1` 이면 `agent launch` 가 거부 봉투를 찍고 0 이 아닌 코드로 끝난다.
 * 터미널 영수증 주입(같은 워크트리 두 세션의 전송 분리 e2e): `GP_FAKE_ORCA_LAUNCH_TERMINAL=1` 이면 `agent launch` 가
 * `{ receipt: { terminalId: 'fake-agent-<stamp>' } }` 를 돌려준다. 기본은 지금처럼 빈 성공이다(다른 e2e 가 기대하는 모양).
 *
 * 화면 읽기 주입(끝난 세션 확인 e2e): `GP_FAKE_ORCA_READ_FILE` 이 가리키는 JSON 파일은 `{ "<터미널 id>": ["화면 줄", …] }` 이고,
 * `terminal read` 가 그 줄들을 `tail` 로 돌려준다(그 터미널 = 실행 중인 pi). 키 `*` 는 모든 터미널의 기본값이고,
 * 키가 없으면 빈 `tail` 이다(= 화면에 pi 가 없음 → 앱은 '세션이 실행 중이 아닙니다' 로 본다). 파일은 호출마다 다시 읽는다.
 * 닫힌·사라진 터미널 주입(낡은 터미널 기록 e2e): `GP_FAKE_ORCA_CLOSED_FILE` 은 닫힌 터미널 핸들 JSON 배열이다.
 * 그 터미널의 `terminal read` 는 빈 `tail`·`exited` 로 답하고, `terminal send` 는 `terminal_not_writable` 로 거부한다.
 * `GP_FAKE_ORCA_STALE_FILE` 의 핸들은 읽기·전송 모두 `terminal_handle_stale` 로 거부한다(Orca 가 모르는 핸들).
 * 두 파일 모두 호출마다 다시 읽으므로 테스트가 앱을 끄지 않고 주입할 수 있다(빈 파일 = 주입 없음).
 * 재개 실패 주입: `GP_FAKE_ORCA_FAIL_CREATE=1` 이면 `terminal create` 가 거부 봉투를 찍고 0 이 아닌 코드로 끝난다.
 */
'use strict'

const { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { basename, dirname, join } = require('node:path')
const { execFileSync } = require('node:child_process')

// argv = [node, '<cwd>/repo.js', 'add', '--path', …]  →  ['repo', 'add', '--path', …]
const args = [basename(process.argv[1] ?? '', '.js'), ...process.argv.slice(2)]
const log = process.env['GP_FAKE_ORCA_LOG']
if (log) appendFileSync(log, `${JSON.stringify(args)}\n`)
const value = (flag) => {
  const at = args.indexOf(flag)
  return at < 0 ? '' : String(args[at + 1] ?? '')
}
const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const failRmFile = process.env['GP_FAKE_ORCA_FAIL_RM_FILE']
const failRm = process.env['GP_FAKE_ORCA_FAIL_RM'] || (failRmFile && existsSync(failRmFile) ? readFileSync(failRmFile, 'utf8').trim() : '')
if (args[0] === 'worktree' && args[1] === 'rm' && failRm !== '' && value('--worktree') === failRm) {
  console.log(JSON.stringify({ ok: false, error: { code: 'fake_refused', message: `가짜 Orca 가 ${failRm} 삭제를 거부했습니다` } }))
  process.exit(1)
}
if (args[0] === 'agent' && args[1] === 'launch' && process.env['GP_FAKE_ORCA_FAIL_LAUNCH'] === '1') {
  console.log(JSON.stringify({ ok: false, error: { code: 'fake_launch_refused', message: '가짜 Orca 가 agent launch 를 거부했습니다' } }))
  process.exit(1)
}
// 재개 실패 주입(끝난 세션 재개 실패 e2e): `GP_FAKE_ORCA_FAIL_CREATE=1` 이면 `terminal create` 가 거부 봉투를 찍고 끝난다.
if (args[0] === 'terminal' && args[1] === 'create' && process.env['GP_FAKE_ORCA_FAIL_CREATE'] === '1') {
  console.log(JSON.stringify({ ok: false, error: { code: 'fake_create_refused', message: '가짜 Orca 가 terminal create 를 거부했습니다' } }))
  process.exit(1)
}
const screenFile = process.env['GP_FAKE_ORCA_READ_FILE']
const screens = screenFile && existsSync(screenFile) ? JSON.parse(readFileSync(screenFile, 'utf8')) : {}
/** 핸들 목록을 가리키는 JSON 파일. 없거나 깨졌으면 주입 없음이다. */
const idList = (name) => {
  const file = process.env[name]
  if (!file || !existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}
const closedHandles = idList('GP_FAKE_ORCA_CLOSED_FILE')
const staleHandles = idList('GP_FAKE_ORCA_STALE_FILE')
/** 실제 CLI 처럼 오류 코드를 담은 거부 봉투를 찍고 0 이 아닌 코드로 끝난다(앱은 오류 코드로 닫힘을 판정한다). */
const refuse = (code, message) => {
  console.log(JSON.stringify({ ok: false, error: { code, message } }))
  process.exit(1)
}
let result = {}
if (args[0] === 'repo' && args[1] === 'add') result = { repo: { id: `fake-repo-${stamp}`, path: value('--path'), kind: 'folder' } }
else if (args[0] === 'project' && args[1] === 'list') {
  const fixture = process.env['GP_ORCA_FIXTURE'] ?? ''
  const snapshot = fixture !== '' && existsSync(fixture) ? JSON.parse(readFileSync(fixture, 'utf8')) : {}
  result = { projects: (snapshot.projects ?? []).map((project) => ({ id: project.id, displayName: project.displayName, path: project.path, sourceRepoIds: project.repoIds ?? [] })) }
}
else if (args[0] === 'repo' && args[1] === 'list') {
  const fixture = process.env['GP_ORCA_FIXTURE'] ?? ''
  const snapshot = fixture !== '' && existsSync(fixture) ? JSON.parse(readFileSync(fixture, 'utf8')) : {}
  result = { repos: (snapshot.projects ?? []).flatMap((project) => (project.repoIds ?? []).map((id) => ({ id, hiddenAt: null }))) }
}
else if (args[0] === 'terminal' && args[1] === 'create') result = { terminal: { handle: `fake-term-${stamp}` } }
else if (args[0] === 'terminal' && (args[1] === 'read' || args[1] === 'send')) {
  const handle = value('--terminal')
  if (staleHandles.includes(handle)) refuse('terminal_handle_stale', `terminal_handle_stale: ${handle} 를 찾을 수 없습니다`)
  if (closedHandles.includes(handle) && args[1] === 'send') refuse('terminal_not_writable', `terminal_not_writable: ${handle} 는 닫혔습니다`)
  if (args[1] === 'send') result = { sent: true }
  else {
    // 닫힌 터미널에는 화면이 없다 — 종료(exited)·빈 tail 로 답한다.
    const tail = closedHandles.includes(handle) ? [] : (screens[handle] ?? screens['*'] ?? [])
    result = { terminal: { handle, status: tail.length === 0 ? 'exited' : 'running', tail, truncated: false, source: 'screen' } }
  }
}
else if (args[0] === 'agent' && args[1] === 'launch' && process.env['GP_FAKE_ORCA_LAUNCH_TERMINAL'] === '1') result = { receipt: { terminalId: `fake-agent-${stamp}` } }
else if (args[0] === 'worktree' && args[1] === 'create') {
  const name = value('--name')
  const fixture = process.env['GP_ORCA_FIXTURE'] ?? ''
  // 워크트리 폴더는 픽스처 옆에 만들어 실제로 존재하게 한다(pi 시작 cwd 가 된다).
  const root = fixture === '' ? process.cwd() : join(dirname(fixture), 'fake-worktrees')
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  const worktree = { id: `fake-wt-${stamp}`, path, branch: value('--branch') || `feature/${name}`, displayName: name, repoId: 'rA' }
  // 앱은 Orca 스냅샷을 3초마다 다시 읽는다 — 새 워크트리가 목록·선택 표시에 나타나려면 픽스처에 있어야 한다.
  if (fixture !== '' && existsSync(fixture)) {
    try {
      const snapshot = JSON.parse(readFileSync(fixture, 'utf8'))
      snapshot.worktrees = [...(snapshot.worktrees ?? []), worktree]
      writeFileSync(fixture, JSON.stringify(snapshot))
    } catch {
      // 픽스처를 못 고쳐도 create 응답은 준다.
    }
  }
  result = { worktree }
}
else if (args[0] === 'repo' && args[1] === 'set') {
  const selector = value('--repo').replace(/^id:/, '')
  result = { repo: { id: selector, externalWorktreeVisibility: value('--external-worktree-visibility') } }
}
else if (args[0] === 'worktree' && args[1] === 'list') {
  const fixture = process.env['GP_ORCA_FIXTURE'] ?? ''
  const selector = value('--repo').replace(/^id:/, '')
  const matches = (row) => selector === '' || row.repoId === selector || row.repoId === `id:${selector}`
  let rows = []
  if (fixture !== '' && existsSync(fixture)) {
    const snapshot = JSON.parse(readFileSync(fixture, 'utf8'))
    rows = Array.isArray(snapshot.worktrees) ? snapshot.worktrees : []
    // 실제 git worktree add 로 만든 외부 워크트리도 Orca 가 목록에 싣도록 흉내 낸다.
    for (const project of snapshot.projects ?? []) {
      if (selector !== '' && !matches({ repoId: project.id }) && !(project.repoIds ?? []).includes(selector)) continue
      const repoId = selector === '' ? (project.repoIds ?? [])[0] ?? project.id : selector
      if (!project.path || !existsSync(project.path)) continue
      let porcelain = ''
      try { porcelain = execFileSync('git', ['-C', project.path, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }) } catch { continue }
      let current = null
      for (const line of porcelain.split(/\r?\n/)) {
        if (line.startsWith('worktree ')) { current = { path: line.slice('worktree '.length).trim() } }
        else if (line.startsWith('branch ') && current) { current.branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '') }
        else if (line === '' && current) {
          if (!rows.some((row) => join(row.path).toLowerCase() === join(current.path).toLowerCase())) {
            rows.push({ id: `fake-wt-${basename(current.path)}`, displayName: basename(current.path), branch: current.branch ?? 'main', path: current.path, repoId, parentWorktreeId: null, isMainWorktree: join(current.path).toLowerCase() === join(project.path).toLowerCase() })
          }
          current = null
        }
      }
    }
    snapshot.worktrees = rows
    writeFileSync(fixture, JSON.stringify(snapshot))
  }
  const filtered = rows.filter(matches)
  result = { worktrees: filtered, totalCount: filtered.length, truncated: false }
}
else if (args[0] === 'worktree' && args[1] === 'set') {
  const fixture = process.env['GP_ORCA_FIXTURE'] ?? ''
  const selector = value('--worktree')
  if (fixture !== '' && existsSync(fixture)) {
    const snapshot = JSON.parse(readFileSync(fixture, 'utf8'))
    const rows = Array.isArray(snapshot.worktrees) ? snapshot.worktrees : []
    const row = rows.find((item) => item.id === selector)
    if (row) {
      row.parentWorktreeId = value('--parent-worktree')
      snapshot.worktrees = rows
      writeFileSync(fixture, JSON.stringify(snapshot))
      result = { worktree: row }
    }
  }
}
process.stdout.write(`${JSON.stringify({ ok: true, result })}\n`)
process.exit(0)
