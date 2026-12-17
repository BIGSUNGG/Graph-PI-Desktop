/** 보드(SVG)·슬롯 범례 스타일. 목업의 보드/슬롯 규칙을 토큰으로 옮긴 것. */
import * as stylex from '@stylexjs/stylex';
import { colorVars } from '@astryxdesign/core/theme/tokens.stylex';

const ringOut = stylex.keyframes({
  '0%': { transform: 'scale(1)', opacity: 0.85 },
  '70%': { transform: 'scale(2.2)', opacity: 0 },
  '100%': { transform: 'scale(2.2)', opacity: 0 },
});
const loopTurn = stylex.keyframes({ to: { strokeDashoffset: -22 } });
const edgeDash = stylex.keyframes({ to: { strokeDashoffset: -12 } });
const cardSel = stylex.keyframes({
  '0%, 100%': { stroke: `color-mix(in srgb, ${colorVars['--color-icon-blue']} 36%, transparent)` },
  '50%': { stroke: `color-mix(in srgb, ${colorVars['--color-icon-blue']} 80%, transparent)` },
});
const dirtyBlink = stylex.keyframes({ '0%, 100%': { opacity: 0.45 }, '50%': { opacity: 1 } });

export const boardStyles = stylex.create({
  board: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 318px',
    gap: 10,
    alignContent: 'stretch',
    minHeight: 300,
    height: 'calc(100% - 24px)',
  },
  graphArea: {
    position: 'relative',
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
    cursor: 'grab',
    touchAction: 'none',
    userSelect: 'none',
  },
  graphAreaPanning: { cursor: 'grabbing' },
  graph: { display: 'block', width: '100%', height: '100%', cursor: 'grab', touchAction: 'none', userSelect: 'none' },
  graphPanning: { cursor: 'grabbing' },
  svgText: { fontFamily: 'Geist, system-ui, sans-serif' },
  node: { cursor: 'pointer', ':hover': { filter: 'brightness(1.3)' } },
  nodePanning: { cursor: 'grabbing' },
  nodeCircle: { transitionProperty: 'filter', transitionDuration: '0.15s', transitionTimingFunction: 'ease' },
  nodeRing: {
    transformBox: 'fill-box',
    transformOrigin: 'center',
    animationName: ringOut,
    animationDuration: '2s',
    animationTimingFunction: 'ease-out',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': { display: 'none' },
  },
  loopRing: {
    animationName: loopTurn,
    animationDuration: '1s',
    animationTimingFunction: 'linear',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  edgeFlow: {
    strokeDasharray: '7 5',
    animationName: edgeDash,
    animationDuration: '0.9s',
    animationTimingFunction: 'linear',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none', strokeDasharray: 'none' },
  },
  edgeDash: { strokeDasharray: '6 5' },
  edgeDot: { pointerEvents: 'none' },
  sessEdge: {
    fill: 'none',
    stroke: colorVars['--color-border-purple'],
    strokeWidth: 1.2,
    strokeOpacity: 0.62,
    pointerEvents: 'none',
  },
  sessEdgeHub: { strokeWidth: 1, strokeOpacity: 0.28, strokeDasharray: '2 3' },
  sessEdgeCross: { strokeOpacity: 0.4, strokeDasharray: '4 3' },
  groupBox: { fill: 'none', stroke: colorVars['--color-border'], strokeWidth: 1, strokeDasharray: '4 4' },
  groupTitle: {
    fill: colorVars['--color-text-primary'],
    fontSize: 11.5,
    fontWeight: 600,
    letterSpacing: '-0.01em',
  },
  groupMeta: { fill: colorVars['--color-text-secondary'], fontSize: 9.5 },
  hubChip: {
    fill: `color-mix(in srgb, ${colorVars['--color-icon-blue']} 10%, transparent)`,
    stroke: `color-mix(in srgb, ${colorVars['--color-icon-blue']} 35%, transparent)`,
    strokeWidth: 1,
    pointerEvents: 'none',
  },
  hubChipSel: {
    fill: `color-mix(in srgb, ${colorVars['--color-icon-blue']} 22%, transparent)`,
    stroke: colorVars['--color-icon-blue'],
  },
  hubChipText: {
    fill: colorVars['--color-text-primary'],
    pointerEvents: 'none',
  },
  querierColumn: {
    fill: colorVars['--color-background-surface'],
    stroke: colorVars['--color-border'],
    strokeWidth: 1,
  },
  sessionCard: {
    fill: colorVars['--color-background-surface'],
    stroke: colorVars['--color-border'],
    strokeWidth: 1,
    pointerEvents: 'none',
    ':hover': { stroke: colorVars['--color-text-secondary'] },
  },
  sessionCardSel: {
    fill: `color-mix(in srgb, ${colorVars['--color-text-primary']} 5%, transparent)`,
    stroke: colorVars['--color-text-primary'],
  },
  wtCard: {
    transitionProperty: 'transform, stroke',
    transitionDuration: '0.18s',
    transitionTimingFunction: 'ease',
    ':hover': { transform: 'translateY(-2px)', stroke: colorVars['--color-border-emphasized'] },
    '@media (prefers-reduced-motion: reduce)': { transitionProperty: 'none', ':hover': { transform: 'none' } },
  },
  wtCardSel: {
    animationName: cardSel,
    animationDuration: '2s',
    animationTimingFunction: 'ease-in-out',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  dirtyDot: {
    animationName: dirtyBlink,
    animationDuration: '1.8s',
    animationTimingFunction: 'ease-in-out',
    animationIterationCount: 'infinite',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
  externalText: { opacity: 0.7, letterSpacing: '0.08em', textTransform: 'uppercase' },
  slotBadgeRow: { display: 'inline-flex', gap: 2, marginInlineStart: 'auto', flex: 'none' },
  slot: { width: 5, height: 5, borderRadius: '50%', background: 'rgb(255 255 255 / 0.16)' },
  slotGood: { background: colorVars['--color-success'] },
  slotActive: { background: colorVars['--color-icon-blue'] },
  slotWait: { background: colorVars['--color-warning'] },
  slotBad: { background: colorVars['--color-error'] },
  legend: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    margin: '0 0 6px',
    padding: '0 2px',
    fontSize: 9.5,
    color: colorVars['--color-text-disabled'],
  },
  legendTitle: { fontWeight: 500, color: colorVars['--color-text-secondary'] },
  legendPri: { marginInlineStart: 'auto', color: colorVars['--color-text-secondary'] },
  boardChat: { borderTop: `1px solid ${colorVars['--color-border']}` },
  view: {
    animationName: stylex.keyframes({ from: { opacity: 0, transform: 'translateY(4px)' }, to: { opacity: 1, transform: 'none' } }),
    animationDuration: '0.22s',
    animationTimingFunction: 'ease-out',
    animationFillMode: 'both',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
});
