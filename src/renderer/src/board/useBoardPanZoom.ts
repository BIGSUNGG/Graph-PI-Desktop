/**
 * 보드 팬·줌 입력(UX-04). 드래그·휠·키보드는 DOM 이벤트라 여기서 붙이고,
 * 배율 계산은 `viewport.ts` 순수 함수에 맡긴다. 그룹별 보기는 `useBoardViewport` 가 기억한다.
 */
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { summarizeTarget } from '../shell/shortcuts.ts';
import { boardZoomCommand } from '../shell/shortcuts.ts';
import {
  INITIAL_VIEWPORT,
  ZOOM_STEP,
  isInitial,
  clampViewport,
  panBy,
  toTransform,
  useBoardViewport,
  wheelFactor,
  zoomAt,
  setBoardViewport,
  type Point,
  type Size,
  type Viewport,
} from './viewport.ts';

export type BoardPanZoom = {
  areaRef: RefObject<HTMLDivElement | null>;
  vp: Viewport;
  transform: { tx: number; ty: number; s: number };
  pct: number;
  canReset: boolean;
  panning: boolean;
  announcement: string;
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
  onClickCapture: (event: MouseEvent<HTMLDivElement>) => void;
  reset: () => void;
};

type Latest = { groupId: string | null; vp: Viewport; area: Size; content: Size; nodes: readonly Point[] };

type Drag = { pointerId: number; startX: number; startY: number; startVp: Viewport; moved: boolean };

const EMPTY: Size = { width: 0, height: 0 };

export function useBoardPanZoom(groupId: string | null, content: Size, nodes: readonly Point[]): BoardPanZoom {
  const areaRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<Size>(EMPTY);
  const vp = useBoardViewport(groupId);
  const [panning, setPanning] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  const latest = useRef<Latest>({ groupId, vp, area, content, nodes });
  const drag = useRef<Drag | null>(null);
  const endDrag = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);
  const announceTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    latest.current = { groupId, vp, area, content, nodes };
  });

  useEffect(() => {
    const el = areaRef.current;
    if (el === null) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect === undefined) return;
      setArea((previous) =>
        previous.width === rect.width && previous.height === rect.height
          ? previous
          : { width: rect.width, height: rect.height },
      );
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(
    () => () => {
      window.clearTimeout(announceTimer.current);
      endDrag.current?.();
    },
    [],
  );

  useEffect(() => {
    endDrag.current?.();
    drag.current = null;
    suppressClick.current = false;
    setPanning(false);
    // 그룹 전환은 배율 알림이 아니다. 이전 그룹에서 예약된 알림도 새 그룹에서 울리지 않게 지운다.
    window.clearTimeout(announceTimer.current);
    setAnnouncement('');
  }, [groupId]);

  // 영역 크기나 내용이 바뀌면 저장된 보기를 한계에 다시 맞춘다.
  useEffect(() => {
    const current = latest.current;
    if (current.groupId === null || current.area.width === 0) return;
    const next = clampViewport(current.vp, current.area, current.content, current.nodes);
    if (next !== current.vp) setBoardViewport(current.groupId, next);
  }, [area.width, area.height, content.width, content.height, nodes]);

  const announce = (pct: number, immediate: boolean): void => {
    window.clearTimeout(announceTimer.current);
    const text = `보드 배율 ${pct}%`;
    if (immediate) {
      setAnnouncement(text);
      return;
    }
    announceTimer.current = window.setTimeout(() => setAnnouncement(text), 500);
  };

  const commit = (next: Viewport): void => {
    const current = latest.current;
    if (next === current.vp) return;
    if (current.groupId !== null) setBoardViewport(current.groupId, next);
  };

  const zoomFromCenter = (factor: number, immediate: boolean): void => {
    const current = latest.current;
    if (current.area.width === 0 || current.area.height === 0) return;
    const next = zoomAt(
      current.vp,
      factor,
      { x: current.area.width / 2, y: current.area.height / 2 },
      current.area,
      current.content,
      current.nodes,
    );
    commit(next);
    announce(Math.round(next.zoom * 100), immediate);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const el = areaRef.current;
      if (el === null || el.closest('[inert]') !== null) return;
      const command = boardZoomCommand(event, summarizeTarget(event.target));
      if (command === null) return;
      event.preventDefault();
      if (command === 'reset') {
        commit(INITIAL_VIEWPORT);
        announce(100, true);
        return;
      }
      zoomFromCenter(command === 'in' ? ZOOM_STEP : 1 / ZOOM_STEP, true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const el = areaRef.current;
    if (el === null) return;
    const onWheel = (event: WheelEvent): void => {
      const current = latest.current;
      if (current.area.width === 0 || current.area.height === 0) return;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const rect = el.getBoundingClientRect();
        const next = zoomAt(
          current.vp,
          wheelFactor(event.deltaY),
          { x: event.clientX - rect.left, y: event.clientY - rect.top },
          current.area,
          current.content,
          current.nodes,
        );
        commit(next);
        announce(Math.round(next.zoom * 100), false);
        return;
      }
      const dx = event.shiftKey ? event.deltaX || event.deltaY : 0;
      const dy = event.shiftKey ? 0 : event.deltaY;
      commit(panBy(current.vp, -dx, -dy, current.area, current.content, current.nodes));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || drag.current !== null) return;
    // 드래그 뒤 클릭이 오지 않았어도 다음 누름에서 억제를 푼다(버튼 클릭이 막히지 않게).
    suppressClick.current = false;
    const target = event.target;
    if (!(target instanceof Element) || target.closest('[data-session],[data-wt],.board-zoom') !== null) return;
    const el = areaRef.current;
    if (el === null || latest.current.area.width === 0) return;
    event.preventDefault();
    el.setPointerCapture(event.pointerId);
    const start: Drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startVp: latest.current.vp,
      moved: false,
    };
    drag.current = start;
    setPanning(true);

    const onMove = (moveEvent: globalThis.PointerEvent): void => {
      if (moveEvent.pointerId !== start.pointerId) return;
      const dx = moveEvent.clientX - start.startX;
      const dy = moveEvent.clientY - start.startY;
      if (!start.moved && Math.hypot(dx, dy) < 3) return;
      start.moved = true;
      const current = latest.current;
      commit(panBy(start.startVp, dx, dy, current.area, current.content, current.nodes));
    };
    const finish = (): void => {
      if (start.moved) suppressClick.current = true;
      drag.current = null;
      endDrag.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', finish);
      if (el.hasPointerCapture(start.pointerId)) el.releasePointerCapture(start.pointerId);
      setPanning(false);
    };
    endDrag.current = finish;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', finish);
  };

  const onClickCapture = (event: MouseEvent<HTMLDivElement>): void => {
    if (!suppressClick.current) return;
    suppressClick.current = false;
    event.stopPropagation();
    event.preventDefault();
  };

  return {
    areaRef,
    vp,
    transform: toTransform(vp, area, content),
    pct: Math.round(vp.zoom * 100),
    canReset: !isInitial(vp),
    panning,
    announcement,
    onPointerDown,
    onClickCapture,
    reset: () => {
      commit(INITIAL_VIEWPORT);
      announce(100, true);
    },
  };
}
