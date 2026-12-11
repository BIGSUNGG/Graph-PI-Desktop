import type { Settings, ViewId } from '../../../shared/contract/index.ts'

/**
 * 시작할 때(`app-store.tsx` load) 옮길 화면(UX-13). 규칙은 [[30-specs/SPEC-bots]] 상태·오류 처리 표의 `프로젝트·그룹이 하나도 없는 채로 앱을 시작함` 행이다.
 * 옮겨 가는 화면은 `대화` 다 — 예전 Bots 화면은 그 화면 첫 줄 `전체` 로 옮겨졌다(결정 1).
 * 반환: `undefined` = 저장된 화면(`saved`)을 그대로 둔다. `picked` = 적재 중 사용자가 이미 고른 화면(없으면 null)이면 규칙을 적용하지 않는다.
 */
export function viewAtStartup(projectCount: number, groupCount: number, saved: ViewId, picked: ViewId | null): ViewId | undefined {
  if (picked !== null || projectCount > 0 || groupCount > 0) return undefined
  return saved === 'chat' ? undefined : 'chat'
}

/**
 * 읽어 온 설정을 화면에 쓸 값으로 만든다. 적재 중 사용자가 고른 화면(`picked`)이 있으면 그 화면을 지키고,
 * 읽어 온 설정의 나머지는 그대로 쓴다(사용자의 선택은 `setView` 가 이미 저장했다).
 */
export function settingsAfterLoad(settings: Settings, picked: ViewId | null): Settings {
  return picked === null ? settings : { ...settings, view: picked }
}
