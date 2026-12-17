/**
 * 보드 캔버스. `layoutBoard` 결과를 절대좌표 SVG 로 그리고, 클릭은 위임으로 선택만 바꾼다.
 * 배율·이동은 `useBoardPanZoom` 이 만들고, 내용은 `.board-viewport` 그룹 하나만 변환한다.
 */
import { useMemo, type MouseEvent, type ReactElement } from 'react';
import type { BoardNode } from './layout.ts';
import { BOARD_METRICS, layoutBoard } from './layout.ts';
import { ZoomBar } from './ZoomBar.tsx';
import { EdgeLayer } from './EdgeLayer.tsx';
import { MarkerLayer } from './MarkerLayer.tsx';
import { NodeCard } from './NodeCard.tsx';
import { useBoardPanZoom } from './useBoardPanZoom.ts';
import { useDispatch, useSelectedGroup, useSessions, useVisibleWorktrees } from '../state/hooks.ts';
import { colorVars } from '@astryxdesign/core/theme/tokens.stylex';
import { cx } from '../styles/cx.ts';
import { boardStyles } from './board.stylex.ts';

/** 접힘 상태는 사이드바 로컬 UI 라 보드 레이아웃에는 넘기지 않는다. */
const NO_COLLAPSED: Record<string, boolean> = {};

export function GraphCanvas(): ReactElement {
  const group = useSelectedGroup();
  const worktrees = useVisibleWorktrees();
  const sessions = useSessions(group === null ? null : group.id);
  const dispatch = useDispatch();

  const layout = useMemo(
    () =>
      layoutBoard({
        groups: group === null ? [] : [group],
        worktrees,
        sessions,
        collapsed: NO_COLLAPSED,
      }),
    [group, worktrees, sessions],
  );

  const sessionNodes = useMemo(
    () =>
      layout.nodes.flatMap((node) => {
        if (node.kind === 'session') return [{ x: node.x, y: node.y }];
        if (node.kind === 'role') return [{ x: node.x + node.width / 2, y: node.y + node.height / 2 }];
        return [];
      }),
    [layout],
  );
  const panZoom = useBoardPanZoom(group === null ? null : group.id, { width: layout.width, height: layout.height }, sessionNodes);

  const hasWorktree = layout.nodes.some((node) => node.kind === 'worktree');
  const hintY = layout.nodes.length === 0 ? 48 : BOARD_METRICS.pad + BOARD_METRICS.hubH + 32;

  const handleClick = (event: MouseEvent<SVGSVGElement>): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const sessionEl = target.closest('[data-session]');
    const sessionId = sessionEl === null ? null : sessionEl.getAttribute('data-session');
    if (sessionId !== null) {
      dispatch.select({ kind: 'session', sessionId });
      return;
    }
    const worktreeEl = target.closest('[data-wt]');
    const worktreeId = worktreeEl === null ? null : worktreeEl.getAttribute('data-wt');
    if (worktreeId !== null) dispatch.select({ kind: 'worktree', worktreeId });
  };

  return (
    <div
      className={cx('graph-area', boardStyles.graphArea, panZoom.panning && boardStyles.graphAreaPanning)}
      ref={panZoom.areaRef}
      onPointerDown={panZoom.onPointerDown}
      onClickCapture={panZoom.onClickCapture}
    >
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events -- 보드 선택은 마우스 편의이고 같은 선택을 사이드바 목록에서 키보드로 할 수 있다. */}
      <svg id="graph" className={cx('', boardStyles.graph, boardStyles.svgText, panZoom.panning && boardStyles.graphPanning)} role="img" aria-label="세션 그래프" onClick={handleClick}>
        <g
          className="board-viewport"
          transform={`translate(${panZoom.transform.tx} ${panZoom.transform.ty}) scale(${panZoom.transform.s})`}
        >
          {layout.nodes.map((node) => (
            <NodeCard key={keyOf(node)} node={node} />
          ))}
          <EdgeLayer edges={layout.edges} />
          <MarkerLayer markers={layout.markers} />
          {hasWorktree ? null : (
            <text x={24} y={hintY} style={{ fill: colorVars['--color-text-secondary'] }} fontSize={12}>
              빈 그룹 — 워크트리를 추가하세요.
            </text>
          )}
        </g>
      </svg>
      <ZoomBar
        pct={panZoom.pct}
        canReset={panZoom.canReset}
        onReset={panZoom.reset}
        announcement={panZoom.announcement}
      />
    </div>
  );
}

function keyOf(node: BoardNode): string {
  if (node.kind === 'group') return 'group-box';
  if (node.kind === 'hub') return `hub-${node.session.id}`;
  if (node.kind === 'role') return `role-${node.session.id}`;
  if (node.kind === 'querier') return 'querier-column';
  if (node.kind === 'worktree') return `wt-${node.worktree.id}`;
  return `s-${node.session.id}`;
}
