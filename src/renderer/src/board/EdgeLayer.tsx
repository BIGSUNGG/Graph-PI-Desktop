/**
 * 엣지 5종 SVG. 목업의 path 문자열·marker 정의(mock/index.html:1325-1354,1376-1415)를 그대로 쓴다.
 * 색·점선은 종류별로 여기서 고른다(좌표는 layout.ts 가 계산).
 */
import type { ReactElement } from 'react';
import { colorVars } from '@astryxdesign/core/theme/tokens.stylex';
import type { BoardEdge, BoardEdgeKind } from './layout.ts';
import { cx } from '../styles/cx.ts';
import { boardStyles } from './board.stylex.ts';

/** 세션 계보선은 `.sess-edge` 클래스가 색·굵기를 정한다(mock.css:183-185). */
const SESS_CLASS: Partial<Record<BoardEdgeKind, string>> = {
  'group-worktree': 'sess-edge is-hub',
  'parent-session': 'sess-edge',
  audit: 'sess-edge',
  cross: 'sess-edge is-cross',
};

export function EdgeLayer(props: { edges: BoardEdge[] }): ReactElement {
  return (
    <g>
      <defs>
        <marker
          id="arw"
          viewBox="0 0 10 10"
          refX={9}
          refY={5}
          markerWidth={6}
          markerHeight={6}
          orient="auto-start-reverse"
        >
          <path d="M0 0 L10 5 L0 10 z" style={{ fill: colorVars['--color-info'] }} />
        </marker>
        <marker
          id="arwl"
          viewBox="0 0 10 10"
          refX={9}
          refY={5}
          markerWidth={5}
          markerHeight={5}
          orient="auto-start-reverse"
        >
          <path d="M0 0 L10 5 L0 10 z" style={{ fill: colorVars['--color-warning'] }} />
        </marker>
        <marker
          id="sess-arw"
          viewBox="0 0 10 10"
          refX={9}
          refY={5}
          markerWidth={5}
          markerHeight={5}
          orient="auto"
        >
          <path d="M0 0 L10 5 L0 10 z" style={{ fill: colorVars['--color-border-purple'] }} fillOpacity={0.7} />
        </marker>
      </defs>
      {props.edges.map((edge) => (
        <EdgePath key={edge.id} edge={edge} />
      ))}
    </g>
  );
}

function EdgePath(props: { edge: BoardEdge }): ReactElement {
  const edge = props.edge;
  if (edge.kind === 'worktree-parent') {
    // 워크트리 계층·merge 버스는 호박색 고정폭 선(mock/index.html:1398-1415).
    return (
      <path
        id={edge.id}
        d={edge.path}
        fill="none"
        style={{ stroke: colorVars['--color-warning'] }}
        strokeWidth={1.6}
        className={cx(edge.active ? 'edge-flow' : 'edge-dash', edge.active ? boardStyles.edgeFlow : boardStyles.edgeDash)}
        markerEnd="url(#arwl)"
      />
    );
  }
  const className = SESS_CLASS[edge.kind] ?? 'sess-edge';
  const sessStyle =
    edge.kind === 'group-worktree' ? boardStyles.sessEdgeHub : edge.kind === 'cross' ? boardStyles.sessEdgeCross : null;
  return (
    <path
      id={edge.id}
      d={edge.path}
      className={cx(className, boardStyles.sessEdge, sessStyle)}
      markerEnd="url(#sess-arw)"
      style={edge.active && edge.kind !== 'group-worktree' ? { strokeOpacity: 0.92 } : undefined}
    />
  );
}
