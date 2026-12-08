/**
 * `orca worktree list` 호출 한 곳. 앱이 이 목록으로 저장소 경로·워크트리를 채우므로 잘린 목록을 그대로 쓰면 안 된다.
 * 근거: `docs/90-reference/orca-cli-and-pi-sessions.md` §worktree list 기본 200행 제한.
 */
import { orcaJson, type OrcaRunResult } from './cli.ts'
import { isRecord } from './types.ts'

/** `--limit` 없이 부르면 200행에서 잘린다(실측: totalCount=217 truncated=true). 사용자의 워크트리 수보다 충분히 크게 둔다. */
export const WORKTREE_LIST_LIMIT = 5000

export type WorktreeListDeps = {
  run?: (args: string[]) => Promise<OrcaRunResult<unknown>>
  warn?: (message: string) => void
}

/**
 * 워크트리 목록을 한계 없이(`WORKTREE_LIST_LIMIT`) 읽는다. 결과 형식은 `orcaJson` 그대로다.
 * 그래도 `truncated: true` 면 main 로그에 남긴다. 폴링이 자주 부르므로 잘린 상태가 이어지는 동안은 한 번만 남긴다.
 */
export function createWorktreeLister(deps: WorktreeListDeps = {}): () => Promise<OrcaRunResult<unknown>> {
  const run = deps.run ?? ((args: string[]) => orcaJson<unknown>(args))
  const warn = deps.warn ?? ((message: string) => console.warn(message))
  let warned = false
  return async () => {
    const res = await run(['worktree', 'list', '--limit', String(WORKTREE_LIST_LIMIT)])
    const truncated = res.ok && isRecord(res.result) && res.result['truncated'] === true
    if (truncated && !warned) {
      const total = isRecord(res.result) ? res.result['totalCount'] : undefined
      warn(`[orca] worktree list 가 잘렸습니다(--limit ${WORKTREE_LIST_LIMIT}, totalCount=${String(total)}). 일부 워크트리·저장소 경로가 빠질 수 있습니다.`)
    }
    warned = truncated
    return res
  }
}

export const listWorktreeRows = createWorktreeLister()
