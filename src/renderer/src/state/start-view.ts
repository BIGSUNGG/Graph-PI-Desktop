import type { ViewId } from '../../../shared/contract/index.ts'

/**
 * 시작할 때(`app-store.tsx` load) 보여 줄 화면(UX-13). 규칙은 [[30-specs/SPEC-bots]] 빈 상태 표에 있다.
 * 프로젝트도 그룹도 하나도 없으면 저장된 화면(`saved`)이 무엇이든 Bots 다 — 아무것도 없을 때 다음 할 일(`새 프로젝트`)을 주는 곳은 Bots 빈 상태뿐이다.
 * 반환: `undefined` = 저장된 화면을 그대로 둔다, 그 밖 = 그 화면으로 옮긴다.
 * 그룹 수는 `status.groups` 전체다(`프로젝트 없음` 그룹도 그룹이다).
 */
export function viewAtStartup(projectCount: number, groupCount: number, saved: ViewId): ViewId | undefined {
  if (projectCount > 0 || groupCount > 0) return undefined
  return saved === 'bots' ? undefined : 'bots'
}
