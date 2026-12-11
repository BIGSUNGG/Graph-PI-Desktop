/**
 * 보드 그래프의 배율·이동 계산과 그룹별 기억(UX-04).
 *
 * 배율 1 의 크기는 내용 폭을 영역 폭에 맞춘 값이다(확대하지 않는다). 내용이 영역보다
 * 좁으면 가로 가운데, 짧으면 위에 붙는다. 그래서 vx/vy 는 내용이 영역보다 큰 축에서만
 * 의미가 있고, 맞는 축에서는 0 으로 둔다. 이 규칙이 `isInitial` 과 변환을 단순하게 만든다.
 */
import { useSyncExternalStore } from 'react';

export type Viewport = { zoom: number; vx: number; vy: number };
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 3;
export const ZOOM_STEP = 1.2;
export const INITIAL_VIEWPORT: Viewport = { zoom: 1, vx: 0, vy: 0 };

/** 배율 1 에서 내용 폭을 영역 폭에 맞춘다. 내용이 좁아도 늘리지 않는다. */
export function fitScale(area: Size, content: Size): number {
  if (!content.width || !area.width) return 0;
  return Math.min(1, area.width / content.width);
}

/** 내용 좌표를 영역 좌표로 옮기는 변환. 좁은 축은 가운데, 짧은 세로는 위에 붙인다. */
export function toTransform(vp: Viewport, area: Size, content: Size): { tx: number; ty: number; s: number } {
  const s = fitScale(area, content) * vp.zoom;
  const scaledWidth = content.width * s;
  const scaledHeight = content.height * s;
  return {
    tx: scaledWidth > area.width ? -vp.vx * s : (area.width - scaledWidth) / 2,
    ty: scaledHeight > area.height ? -vp.vy * s : 0,
    s,
  };
}

/** 지금 보이는 내용 좌표 범위. 좁은 축은 내용 밖까지 보이는 것으로 친다. */
function visibleRect(vp: Viewport, area: Size, content: Size): { x0: number; y0: number; w: number; h: number } {
  const s = fitScale(area, content) * vp.zoom;
  if (!s) return { x0: 0, y0: 0, w: content.width, h: content.height };
  const w = area.width / s;
  const h = area.height / s;
  return {
    x0: content.width * s > area.width ? vp.vx : (content.width - w) / 2,
    y0: content.height * s > area.height ? vp.vy : 0,
    w,
    h,
  };
}

function clampZoom(zoom: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
}

/** 가장 가까운 세션 노드가 보이게 맞춘 뒤, 내용 밖으로 나가지 않게 다시 자른다. */
function keepNodeVisible(
  vp: Viewport,
  area: Size,
  content: Size,
  nodes: readonly Point[],
): { vx: number; vy: number } {
  const s = fitScale(area, content) * vp.zoom;
  const wide = content.width * s > area.width;
  const tall = content.height * s > area.height;
  if (!nodes.length || (!wide && !tall)) return { vx: vp.vx, vy: vp.vy };

  const rect = visibleRect(vp, area, content);
  const x1 = rect.x0 + rect.w;
  const y1 = rect.y0 + rect.h;
  if (nodes.some((node) => node.x >= rect.x0 && node.x <= x1 && node.y >= rect.y0 && node.y <= y1)) {
    return { vx: vp.vx, vy: vp.vy };
  }

  let best = nodes[0]!;
  let bestDistance = Infinity;
  for (const node of nodes) {
    const cx = Math.min(Math.max(node.x, rect.x0), x1);
    const cy = Math.min(Math.max(node.y, rect.y0), y1);
    const distance = Math.abs(node.x - cx) + Math.abs(node.y - cy);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = node;
    }
  }

  let { vx, vy } = vp;
  if (wide) {
    if (best.x < rect.x0) vx = best.x - 8;
    else if (best.x > x1) vx = best.x - rect.w + 8;
    vx = Math.min(Math.max(vx, 0), content.width - rect.w);
  }
  if (tall) {
    if (best.y < rect.y0) vy = best.y - 8;
    else if (best.y > y1) vy = best.y - rect.h + 8;
    vy = Math.min(Math.max(vy, 0), content.height - rect.h);
  }
  return { vx, vy };
}

/** 내용 밖으로 나가지 않게, 그리고 세션 노드가 하나 이상 보이게 맞춘다. */
export function clampViewport(
  vp: Viewport,
  area: Size,
  content: Size,
  nodes: readonly Point[],
): Viewport {
  const zoom = clampZoom(vp.zoom);
  const s = fitScale(area, content) * zoom;
  const wide = content.width * s > area.width;
  const tall = content.height * s > area.height;
  let vx = wide ? Math.min(Math.max(vp.vx, 0), Math.max(0, content.width - area.width / s)) : 0;
  let vy = tall ? Math.min(Math.max(vp.vy, 0), Math.max(0, content.height - area.height / s)) : 0;

  const kept = keepNodeVisible({ zoom, vx, vy }, area, content, nodes);
  vx = kept.vx;
  vy = kept.vy;

  if (zoom === vp.zoom && vx === vp.vx && vy === vp.vy) return vp;
  return { zoom, vx, vy };
}

/** 앵커(영역 좌표) 아래의 내용 점을 유지한 채 배율을 바꾼다. */
export function zoomAt(
  vp: Viewport,
  factor: number,
  anchor: Point,
  area: Size,
  content: Size,
  nodes: readonly Point[],
): Viewport {
  const zoom = clampZoom(vp.zoom * factor);
  if (Math.abs(zoom - vp.zoom) < 0.001) return vp;

  const before = toTransform(vp, area, content);
  if (!before.s) return vp;
  const bx = (anchor.x - before.tx) / before.s;
  const by = (anchor.y - before.ty) / before.s;

  const s = fitScale(area, content) * zoom;
  if (!s) return vp;
  const tx = anchor.x - bx * s;
  const ty = anchor.y - by * s;
  const next: Viewport = {
    zoom,
    vx: content.width * s > area.width ? -tx / s : 0,
    vy: content.height * s > area.height ? -ty / s : 0,
  };
  return clampViewport(next, area, content, nodes);
}

/** dx·dy 는 화면 픽셀 기준으로 내용이 움직이는 양이다. 드래그는 그대로, 휠은 부호를 뒤집는다. */
export function panBy(
  vp: Viewport,
  dx: number,
  dy: number,
  area: Size,
  content: Size,
  nodes: readonly Point[],
): Viewport {
  const { s } = toTransform(vp, area, content);
  if (!s) return vp;
  return clampViewport({ zoom: vp.zoom, vx: vp.vx - dx / s, vy: vp.vy - dy / s }, area, content, nodes);
}

/** 트랙패드 두 손가락 확대처럼 작은 deltaY 도 ×1.2 걸음에 맞춘다. */
export function wheelFactor(deltaY: number): number {
  return ZOOM_STEP ** (-deltaY / 100);
}

/** 처음 보기: 배율 1, 이동 0. */
export function isInitial(vp: Viewport): boolean {
  return Math.abs(vp.zoom - 1) < 0.001 && Math.abs(vp.vx) < 0.5 && Math.abs(vp.vy) < 0.5;
}

const views = new Map<string, Viewport>();
const listeners = new Set<() => void>();

/** 그룹별 마지막 보기를 앱이 켜져 있는 동안만 기억한다. 디스크에 쓰지 않는다. */
export function setBoardViewport(groupId: string, vp: Viewport): void {
  const previous = views.get(groupId);
  if (previous === vp) return;
  if (previous && previous.zoom === vp.zoom && previous.vx === vp.vx && previous.vy === vp.vy) return;
  views.set(groupId, vp);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useBoardViewport(groupId: string | null): Viewport {
  return useSyncExternalStore(subscribe, () => (groupId ? views.get(groupId) : undefined) ?? INITIAL_VIEWPORT);
}
