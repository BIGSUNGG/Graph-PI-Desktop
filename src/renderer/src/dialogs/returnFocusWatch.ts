/**
 * 닫힌 **뒤에** 복귀 대상이 사라지는 경우의 포커스 재선택(UX-06).
 *
 * 삭제 성공 경로에서는 다이얼로그가 먼저 닫히고, 사이드바 행(`.wt-del`)은 Orca 스냅샷이
 * 렌더러에 도착한 뒤에야 목록에서 빠진다. 그래서 닫힐 때는 행이 아직 살아 있어 그리로 포커스가
 * 갔다가, 행이 사라지면서 포커스가 body 로 떨어진다. 여기서는 그 짧은 구간만 관찰해
 * (a) 대상이 DOM 에서 빠지고 (b) 포커스가 body 로 떨어졌을 때만 기록해 둔 조상 사슬로 다시 고른다.
 *
 * 관찰 수명은 `watchDetachedTarget` 이 소유한다: 재선택·타임아웃·취소 중 **먼저 온 하나**에서
 * 옵저버를 끊고 타이머를 지운다. 그래서 정리 누수가 없고, 한 번 재선택한 뒤 또 다른 DOM 변경에
 * 반응해 포커스를 옮기는 일이 없다.
 *
 * MutationObserver·타이머·document 는 호출부(`DialogHost`)가 의존성으로 넣는다 —
 * 이 파일은 DOM 전역을 쓰지 않으므로 `node --test` 로 그대로 로드된다(`returnFocusWatch.test.ts`).
 */
import { pickReclaimFocus, type FocusNode } from './focus.ts';

/** 재선택을 기다리는 최대 시간. 목록 갱신은 한두 프레임이면 끝나므로 2초면 충분하다. */
export const RECLAIM_WINDOW_MS = 2000;

/** MutationObserver 표면(테스트는 가짜를 넣는다). 관찰 대상(document.body)은 구현이 정한다. */
export interface ObserverLike {
  observe(options: { childList: true; subtree: true }): void;
  disconnect(): void;
}

export interface ReclaimDeps {
  /** MutationObserver 대체. 넘긴 콜백은 DOM 변경마다 불린다. */
  createObserver: (onChange: () => void) => ObserverLike;
  /** window.setTimeout 과 같은 핸들(number)을 돌려준다. */
  setTimer: (onTimeout: () => void, ms: number) => number;
  clearTimer: (handle: number) => void;
  /** 지금 포커스가 '없는' 상태인가(body·null). */
  focusLost: () => boolean;
  focus: (node: FocusNode) => void;
}

/**
 * 복귀 대상이 `windowMs` 안에 DOM 에서 빠지면 사슬에서 다시 고른다. 돌려주는 함수는 정리(취소)다.
 * 호출부는 새 다이얼로그가 열리거나 호스트가 사라질 때 그 함수를 부른다(옵저버·타이머 누수 방지).
 */
export function watchDetachedTarget(
  chain: readonly FocusNode[],
  target: FocusNode,
  deps: ReclaimDeps,
  windowMs: number = RECLAIM_WINDOW_MS,
): () => void {
  let stopped = false;
  let timer: number | null = null;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
  };
  const observer = deps.createObserver(() => {
    if (stopped) return;
    if (target.isConnected) return;
    // 판단은 먼저 하고, 포커스를 옮기기 전에 관찰을 끊는다(재선택이 만든 DOM 변경에 다시 반응하지 않게).
    const next = pickReclaimFocus(chain, target, deps.focusLost());
    stop();
    if (next !== null) deps.focus(next);
  });
  observer.observe({ childList: true, subtree: true });
  // 타임아웃은 이미 지나간 타이머를 다시 지우지 않는다(핸들을 먼저 버리고 정리한다).
  timer = deps.setTimer(() => {
    timer = null;
    stop();
  }, windowMs);
  return stop;
}
