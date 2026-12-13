/**
 * 화면·세션·방마다 입력 초안을 들고 있는 저장소(후속-입력초안, 결정 D1~D4).
 *
 * 화면이 바뀌어도 초안이 남도록 컴포넌트 밖에 둔다. 메모리에만 있고 앱을 끄면 사라진다(결정 D1).
 * 같은 세션이면 채팅 입력창과 보드 인라인 대화가 같은 초안을 본다(결정 D2).
 * 쓰지 않는 항목을 미리 지우지 않고, 빈 문자열을 쓰면 그 항목만 지운다(결정 D7).
 * `send-status.ts` 와 같은 모양으로 `useSyncExternalStore` 로 구독한다.
 */
import { useSyncExternalStore } from 'react';

type Store = {
  subscribe: (listener: () => void) => () => void;
  get: (key: string) => string;
  set: (key: string, text: string) => void;
  /** 보낸 원문과 지금 초안이 같을 때만 지운다 — 보내는 중에 더 쓴 글은 남긴다(결정 D4). */
  clearIf: (key: string, sent: string) => void;
};

const EMPTY = '';

function createStore(): Store {
  const drafts = new Map<string, string>();
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get(key) {
      return drafts.get(key) ?? EMPTY;
    },
    set(key, text) {
      if (text === '') drafts.delete(key);
      else drafts.set(key, text);
      notify();
    },
    clearIf(key, sent) {
      if (!drafts.has(key) || drafts.get(key) !== sent) return;
      drafts.delete(key);
      notify();
    },
  };
}

/** 세션 대화의 초안 — 채팅 입력창과 보드 인라인 대화가 함께 쓴다. */
export const chatDrafts = createStore();

/** 프로젝트 방(`전체`)의 초안. */
export const roomDrafts = createStore();

/**
 * 그 키의 초안과 쓰기 함수. 키가 없으면(`null`) 빈 문자열이고 쓰기는 아무것도 하지 않는다.
 * 서버 렌더가 없어도 `useSyncExternalStore` 가 읽을 수 있게 세 번째 인자에 같은 읽기를 준다.
 */
export function useDraft(store: Store, key: string | null): [string, (text: string) => void] {
  const read = (): string => (key === null ? EMPTY : store.get(key));
  const text = useSyncExternalStore(store.subscribe, read, read);
  const set = (next: string): void => {
    if (key !== null) store.set(key, next);
  };
  return [text, set];
}
