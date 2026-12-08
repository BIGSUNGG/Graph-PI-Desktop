/**
 * `orca worktree list` 를 부르는 앱 경로(`listProjects`·`listWorktrees`·`createWorktree` 의 저장소 선택자 해석)가 모두
 * `--limit <WORKTREE_LIST_LIMIT>` 를 붙이는지 본다. `worktree-list.test.ts` 는 목록 읽기 함수만 보므로 호출하는 쪽 연결은 여기서 본다.
 *
 * 가짜 Orca: `GP_ORCA_BIN` 을 node 실행 파일로 두고 `NODE_OPTIONS=--require <미리 읽는 파일>` 로 끼운다. 앱은 `execFile(orcaBin(), [...args, '--json'])` 로 부르므로
 * node 는 `worktree list --limit … --json` 을 받고, 미리 읽는 파일이 인자를 기록하고 응답을 찍은 뒤 끝낸다(스크립트 해석 전에 끝나 파일이 필요 없다).
 * 이 테스트 프로세스 자신의 `NODE_OPTIONS` 는 호출 동안만 바꾸고 되돌린다.
 */
import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { listProjects, listWorktrees } from './projects.ts'
import { WORKTREE_LIST_LIMIT } from './worktree-list.ts'
import { createWorktree } from './worktrees.ts'

const FAKE_ORCA = `
const { appendFileSync } = require('node:fs')
const { basename } = require('node:path')
const args = [basename(process.argv[1] ?? ''), ...process.argv.slice(2)]
appendFileSync(process.env.GP_FAKE_ORCA_LOG, JSON.stringify(args) + '\\n')
const key = args.slice(0, 2).join(' ')
const results = {
  // 경로가 없는 프로젝트라 listProjects 가 worktree list 로 경로를 채우려 든다.
  'project list': { projects: [{ id: 'p1', displayName: 'P1' }] },
  'worktree list': { worktrees: [{ id: 'w1', path: 'C:/x/p1', repoId: 'r1', projectId: 'p1', isMainWorktree: true }], totalCount: 1, truncated: false },
}
process.stdout.write(JSON.stringify({ ok: true, result: results[key] ?? {} }) + '\\n')
process.exit(0)
`

/** 가짜 Orca 를 끼운 채 `work` 를 실행하고, 그동안 앱이 부른 Orca 명령 인자 목록을 돌려준다. */
async function recordOrcaCalls(work: () => Promise<unknown>): Promise<string[][]> {
  const dir = mkdtempSync(join(tmpdir(), 'gpd-fake-orca-'))
  const preload = join(dir, 'fake-orca.cjs').replaceAll('\\', '/')
  const log = join(dir, 'calls.jsonl')
  writeFileSync(preload, FAKE_ORCA)
  appendFileSync(log, '')
  const saved = { bin: process.env['GP_ORCA_BIN'], options: process.env['NODE_OPTIONS'], log: process.env['GP_FAKE_ORCA_LOG'] }
  process.env['GP_ORCA_BIN'] = process.execPath
  process.env['NODE_OPTIONS'] = `${saved.options ?? ''} --require "${preload}"`.trim()
  process.env['GP_FAKE_ORCA_LOG'] = log
  try {
    await work()
    return readFileSync(log, 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as string[])
  } finally {
    for (const [name, value] of [['GP_ORCA_BIN', saved.bin], ['NODE_OPTIONS', saved.options], ['GP_FAKE_ORCA_LOG', saved.log]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    rmSync(dir, { recursive: true, force: true })
  }
}

/** 기록에서 `worktree list` 호출을 모아, 하나 이상이고 모두 `--limit <상한>` 을 붙였는지 본다. */
function assertLimitedWorktreeLists(calls: string[][], what: string): void {
  const lists = calls.filter((args) => args[0] === 'worktree' && args[1] === 'list')
  assert.ok(lists.length >= 1, `${what}: worktree list 를 부르지 않았습니다(기록 ${JSON.stringify(calls)})`)
  for (const args of lists) {
    const at = args.indexOf('--limit')
    assert.ok(at >= 0 && args[at + 1] === String(WORKTREE_LIST_LIMIT), `${what}: --limit ${WORKTREE_LIST_LIMIT} 이 없습니다 ${JSON.stringify(args)}`)
  }
}

test('listProjects 는 경로를 채우려고 worktree list 를 --limit 으로 부른다', async () => {
  const calls = await recordOrcaCalls(async () => {
    const res = await listProjects()
    assert.deepEqual(res, { ok: true, result: [{ id: 'p1', displayName: 'P1', path: 'C:/x/p1', repoIds: undefined }] })
  })
  assertLimitedWorktreeLists(calls, 'listProjects')
})

test('listWorktrees 는 worktree list 를 --limit 으로 부른다', async () => {
  const calls = await recordOrcaCalls(async () => {
    const res = await listWorktrees()
    assert.equal(res.ok && res.result.length, 1)
  })
  assertLimitedWorktreeLists(calls, 'listWorktrees')
})

test('createWorktree 의 저장소 선택자 해석(resolveRepoSelector)은 worktree list 를 --limit 으로 부른다', async () => {
  // project list 에 없는 선택자라 worktree list 로 넘어간다.
  const calls = await recordOrcaCalls(async () => {
    await createWorktree({ repo: 'not-a-project', name: 'wt', branch: 'wt', base: 'main' })
  })
  assertLimitedWorktreeLists(calls, 'createWorktree')
  assert.ok(calls.some((args) => args[0] === 'worktree' && args[1] === 'create'), 'worktree create 까지 불러야 합니다')
})
