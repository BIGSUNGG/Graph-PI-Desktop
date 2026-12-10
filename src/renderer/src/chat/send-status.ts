import { useSyncExternalStore } from 'react';

/**
 * 전송 상태는 화면이 아니라 보낸 세션·프로젝트에 묶는다(AI-03 리뷰 M-1).
 * 화면을 옮기거나 뷰가 다시 마운트돼도 보낸 곳의 문구와 잠금이 남는다.
 * `QuestionCards.tsx` 의 카드 상태와 같은 모듈 저장소 + `useSyncExternalStore` 패턴이다.
 */
export type SendStatus = {
  text: string;
  kind: '' | 'ok' | 'err';
  locked: boolean;
};

type Store = {
  subscribe: (listener: () => void) => () => void;
  get: (key: string) => SendStatus;
  set: (key: string, status: SendStatus) => void;
};

/** 구독자가 없는 키도 같은 객체를 돌려줘야 `useSyncExternalStore` 가 무한 렌더하지 않는다. */
const EMPTY: SendStatus = { text: '', kind: '', locked: false };

function createStore(): Store {
  const statuses = new Map<string, SendStatus>();
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get(key) {
      return statuses.get(key) ?? EMPTY;
    },
    set(key, status) {
      statuses.set(key, status);
      for (const listener of listeners) listener();
    },
  };
}

/** 대화 세션별 전송 상태. 키는 세션 id. */
export const chatSendStatus = createStore();
/** Bots 방 프로젝트별 전송 상태. 키는 프로젝트 id. */
export const roomSendStatus = createStore();

/** 그 세션·프로젝트의 상태를 구독한다. 아직 보낸 것이 없으면 빈 상태다. */
export function useSendStatus(store: Store, key: string | null): SendStatus {
  return useSyncExternalStore(store.subscribe, () => (key === null ? EMPTY : store.get(key)));
}
