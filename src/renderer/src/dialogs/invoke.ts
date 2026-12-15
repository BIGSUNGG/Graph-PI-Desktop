/**
 * 대화상자가 `window.api.invoke` 를 부르는 얇은 도우미. preload 없이 렌더되는 단위 환경에서는 null 을 돌려준다.
 * IPC 실패(throw)도 null 로 바꿔, 대화상자가 "요청을 보내지 못했습니다" 문구로 알리게 한다.
 */
import type { GraphPiApi, IpcChannel, IpcRequest, IpcResult, PushEvent } from '../../../shared/contract/index.ts';

export const REQUEST_FAILED_MESSAGE = '요청을 보내지 못했습니다. 앱 연결을 확인하세요.';

function readApi(): GraphPiApi | null {
  if (typeof window === 'undefined') return null;
  // SAFETY: Window.api 는 필수 필드로 선언돼 있어 부재를 타입으로 표현할 수 없다. 런타임에만 확인한다.
  const candidate: unknown = (window as unknown as { api?: GraphPiApi }).api;
  if (typeof candidate !== 'object' || candidate === null) return null;
  return candidate as GraphPiApi;
}

export async function invokeApi<K extends IpcChannel>(channel: K, request: IpcRequest<K>): Promise<IpcResult<K> | null> {
  const client = readApi();
  if (client === null) return null;
  try {
    return await client.invoke(channel, request);
  } catch {
    return null;
  }
}

/** 진행 이벤트 구독. preload 가 없으면 아무것도 하지 않는 해제 함수를 돌려준다. */
export function subscribePush(listener: (event: PushEvent) => void): () => void {
  const client = readApi();
  if (client === null) return () => undefined;
  try {
    return client.subscribe(listener);
  } catch {
    return () => undefined;
  }
}

/** 경로의 마지막 조각(Windows·POSIX 구분자 모두). 비면 경로 전체. */
export function baseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, '');
  const last = trimmed.split(/[\\/]/u).pop();
  return last === undefined || last === '' ? path : last;
}
