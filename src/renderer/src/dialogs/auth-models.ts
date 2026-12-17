import type { AuthProvider } from '../../../shared/contract/auth.ts';

/** 모델 id(`provider/model`)에서 제공자 id 를 뽑는다. 구분자가 없으면 빈 문자열. */
export function providerOfModel(modelId: string): string {
  const slash = modelId.indexOf('/');
  return slash <= 0 ? '' : modelId.slice(0, slash);
}

/**
 * 로그인되지 않은 제공자의 모델인가. 제공자 목록을 아직 못 읽었거나 모르는 제공자면 false 다
 * (잘못 경고하지 않는 쪽이 낫다 — 서버가 로그인 상태를 알려줄 때만 경고한다).
 */
export function isUnloggedModel(modelId: string, providers: readonly AuthProvider[]): boolean {
  const providerId = providerOfModel(modelId);
  if (providerId === '') return false;
  const provider = providers.find((entry) => entry.id === providerId);
  return provider !== undefined && !provider.loggedIn;
}

/** 선택지 라벨. 미로그인 제공자 모델에만 `⚠ ` 를 붙인다(M9). */
export function modelOptionLabel(modelId: string, providers: readonly AuthProvider[]): string {
  return isUnloggedModel(modelId, providers) ? `⚠ ${modelId}` : modelId;
}

export function hasUnloggedModels(modelIds: readonly string[], providers: readonly AuthProvider[]): boolean {
  return modelIds.some((id) => isUnloggedModel(id, providers));
}
