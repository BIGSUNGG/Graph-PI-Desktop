import type { Settings, ViewId } from '../../../shared/contract/index.ts'

/**
 * 시작 화면은 항상 `대화` 다. 적재 중 사용자가 이미 화면을 골랐으면(`picked`) 그 선택을 지킨다.
 * 반환: `undefined` = 저장된 화면(`saved`)을 그대로 둔다. `picked` = 적재 중 사용자가 이미 고른 화면(없으면 null).
 */
export function viewAtStartup(projectCount: number, groupCount: number, saved: ViewId, picked: ViewId | null): ViewId | undefined {
  void projectCount
  void groupCount
  void saved
  if (picked !== null) return undefined
  return 'chat'
}

/**
 * 읽어 온 설정을 화면에 쓸 값으로 만든다. 적재 중 사용자가 고른 화면(`picked`)이 있으면 그 화면을 지키고,
 * 읽어 온 설정의 나머지는 그대로 쓴다(사용자의 선택은 `setView` 가 이미 저장했다).
 */
export function settingsAfterLoad(settings: Settings, picked: ViewId | null): Settings {
  return picked === null ? settings : { ...settings, view: picked }
}
