/** 보드 배율 막대(UX-04): 정수 %, 처음 보기 버튼, 스크린리더 상태. 목업 마크업과 같은 구조. */
import type { ReactElement } from 'react';

export function ZoomBar({
  pct,
  canReset,
  onReset,
  announcement,
}: {
  pct: number;
  canReset: boolean;
  onReset: () => void;
  announcement: string;
}): ReactElement {
  return (
    <>
      <div className="board-zoom" role="group" aria-label="보드 배율">
        <span className="board-zoom-pct">{pct}%</span>
        <span aria-hidden="true">·</span>
        <button type="button" className="btn ghost" aria-label="원래 크기" disabled={!canReset} onClick={onReset}>
          원래 크기
        </button>
      </div>
      <span className="visually-hidden" role="status">
        {announcement}
      </span>
    </>
  );
}
