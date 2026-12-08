// scenario-hub·loop 가 쓰는 Orca 준비·뒤처리. 임시 저장소를 Orca 에 등록하고(실제 앱의 그룹은 늘 Orca 저장소에서 시작한다),
// 끝나면 시나리오가 만든 워크트리·터미널·저장소 등록·pi 세션 폴더·임시 폴더만 치운다.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, rmSync, rmdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { WORKTREE_LIST_LIMIT } from '../src/main/orca/worktree-list.ts'

const ORCA = process.env['SCENARIO_ORCA_BIN'] ?? join(process.env['LOCALAPPDATA'] ?? '', 'Programs/Orca/resources/bin/orca.exe')
const norm = (path) => String(path ?? '').replace(/\\/gu, '/').replace(/\/+$/u, '').toLowerCase()

const orcaJson = (args) => {
  try {
    const raw = execFileSync(ORCA, [...args, '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    return JSON.parse(raw).result ?? null
  } catch {
    return null
  }
}

/** Orca 의 워크트리 행 전부(`worktree list --limit`). 목록을 못 읽으면 null — 빈 목록과 구분해야 하는 판정용이다. */
export const listWorktreeRows = () => orcaJson(['worktree', 'list', '--limit', String(WORKTREE_LIST_LIMIT)])?.worktrees ?? null

export const worktreeRows = () => listWorktreeRows() ?? []

/** 임시 git 저장소를 Orca 에 등록하고 저장소 id 를 돌려준다(못 하면 null). */
function registerRepo(repoPath) {
  if (orcaJson(['repo', 'add', '--path', repoPath]) === null) return null
  const repos = orcaJson(['repo', 'list'])?.repos ?? []
  const id = repos.find((repo) => norm(repo.path) === norm(repoPath))?.id
  return typeof id === 'string' && id !== '' ? id : null
}

// pi 는 세션 파일을 cwd 를 이름으로 한 폴더(`--C--Users-…--`)에 둔다. 시나리오가 만든 cwd 의 폴더만 지운다.
const sessionDirOf = (cwd) => `--${String(cwd).replace(/\\/gu, '/').replace(/^\//u, '').replace(/[/:]/gu, '-')}--`

/**
 * before(시작 전 워크트리 id 집합) 이후 생긴 워크트리·터미널과 repoId 등록, 세션 폴더, 임시 폴더를 치운다. 지운 것을 돌려준다.
 * 지우는 조건은 항상 이 실행의 임시 저장소(`row.repoId === repoId`)이면서 경로가 임시 폴더 안이거나 `<작업공간>/<임시 저장소 폴더 이름>/` 아래일 때다.
 * `repoId` 는 등록에 성공한 문자열이어야 한다(`useOrcaRepo` 가 못 구하면 시작하지 않는다).
 */
function cleanup({ before, repoId, repoPath, tempRoots, keepTemp }) {
  const removed = []
  const attempted = []
  const sessionsRoot = process.env['PI_CODING_AGENT_SESSION_DIR'] ?? join(homedir(), '.pi', 'agent', 'sessions')
  const cwds = [repoPath]
  const mine = (row) =>
    row.repoId === repoId && (basename(dirname(String(row.path ?? ''))) === basename(repoPath) || tempRoots.some((root) => norm(row.path).startsWith(`${norm(root)}/`)))
  for (const row of worktreeRows()) {
    const id = String(row.id ?? '')
    if (before.has(id) || row.isMainWorktree === true || id === '') continue
    if (!mine(row)) continue
    cwds.push(row.path)
    orcaJson(['terminal', 'close', '--worktree', `id:${id}`, '--all'])
    // 강제 삭제(--force)는 쓰지 않는다: 시나리오가 만든 워크트리가 아니면 못 지우고, 지우지 못한 것은 아래에서 로그로 남긴다.
    orcaJson(['worktree', 'rm', '--worktree', `id:${id}`, '--delete-branch'])
    attempted.push({ id, path: row.path })
    // Orca 는 워크트리를 `<작업공간>/<저장소 폴더 이름>/<이름>` 에 만든다. 비어 버린 그 상위 폴더도 치운다.
    const parent = dirname(row.path)
    if (basename(parent) === basename(repoPath) && existsSync(parent) && readdirSync(parent).length === 0) rmdirSync(parent)
  }
  const remainingIds = new Set(worktreeRows().map((row) => String(row.id ?? '')))
  for (const { id, path } of attempted) {
    if (remainingIds.has(id)) console.log(`scenario cleanup 남김 worktree ${path}`)
    else removed.push(`worktree ${path}`)
  }
  orcaJson(['repo', 'hide', '--repo', `id:${repoId}`])
  removed.push(`repo ${repoId}`)
  if (existsSync(sessionsRoot)) {
    const names = new Set(readdirSync(sessionsRoot))
    for (const cwd of cwds) {
      const name = sessionDirOf(cwd)
      if (!names.has(name)) continue
      rmSync(join(sessionsRoot, name), { recursive: true, force: true })
      removed.push(`sessions ${name}`)
    }
  }
  // 방금 닫은 터미널의 pi 가 폴더를 잠깐 잡고 있을 수 있어(EPERM) 다시 시도하고, 끝내 못 지워도 종료 코드를 바꾸지 않는다.
  if (!keepTemp) {
    for (const root of tempRoots) {
      try {
        rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })
      } catch (error) {
        removed.push(`임시 폴더를 못 지움 ${root}: ${error.code ?? error.message}`)
      }
    }
  }
  return removed
}

/**
 * 임시 저장소를 Orca 에 등록하고, 프로세스가 끝날 때(통과·실패·예외 모두) 시나리오가 만든 것만 치운다.
 * 실패하면 임시 폴더는 남기고 경로를 출력한다. 호출은 시나리오가 `worktreeIds()` 로 시작 전 집합을 잡은 뒤에 한다.
 * 등록에 실패하면(Orca 가 없거나 저장소를 못 찾음) 아무것도 지우지 않고 경고한 뒤 시나리오를 실패로 끝낸다 —
 * 어느 저장소의 것인지 알 수 없으면 사용자의 워크트리와 구분할 수 없다.
 */
export function useOrcaRepo({ repoPath, tempRoots }) {
  const before = new Set(worktreeRows().map((row) => String(row.id ?? '')))
  const repoId = registerRepo(repoPath)
  if (repoId === null) {
    console.error(`scenario 경고: 임시 저장소 ${repoPath} 를 Orca 에 등록하지 못했습니다. 아무것도 지우지 않고 끝냅니다(임시 폴더 유지: ${tempRoots.join(', ')}).`)
    process.exit(1)
  }
  process.on('exit', (code) => {
    const removed = cleanup({ before, repoId, repoPath, tempRoots, keepTemp: code !== 0 })
    console.log(`scenario cleanup: ${removed.length} items${code === 0 ? '' : ` (임시 폴더 유지: ${tempRoots.join(', ')})`}`)
  })
  return repoId
}
