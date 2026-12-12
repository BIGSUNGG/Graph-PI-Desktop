/**
 * 인스펙터(4탭) 스타일. 목업 mock.css 의 `.inspector`·`.sup-*`·`.goal-row`·`.list-row`·
 * `.loop-card`·`.audit-*`·`.todo-*` 규칙을 옮긴 것이며, 색은 전부 Astryx 토큰이다.
 *
 * 마커 클래스(`insp-tabs`, `insp-head`, `g-obj`, `todo-panel`, `insp-body` 등)는 e2e 셀렉터라
 * 컴포넌트에서 `cx()` 로 유지하고, 실제 모양은 여기 스타일이 담당한다.
 */
import * as stylex from '@stylexjs/stylex';
import {
  colorVars,
  radiusVars,
  shadowVars,
} from '@astryxdesign/core/theme/tokens.stylex';

const text = colorVars['--color-text-primary'];
const muted = colorVars['--color-text-secondary'];
const dim = colorVars['--color-text-disabled'];
const line = colorVars['--color-border'];
const card = colorVars['--color-background-card'];
const success = colorVars['--color-success'];
const error = colorVars['--color-error'];
const warning = colorVars['--color-warning'];
const accent = colorVars['--color-text-accent'];
const purple = colorVars['--color-border-purple'];
const info = colorVars['--color-info'];

/** 반투명 배경은 레이어 알파로 만든다(목업 `rgb(…)` 표기와 같은 방식). */
const tint = (color: string, percent: number): string =>
  `color-mix(in srgb, ${color} ${String(percent)}%, transparent)`;

export const insp = stylex.create({
  /* ── 패널 프레임 ─────────────────────────────────────────────── */
  inspector: {
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: line,
    borderRadius: radiusVars['--radius-container'],
    backgroundColor: card,
    boxShadow: shadowVars['--shadow-low'],
    padding: 14,
    overflow: 'auto',
    maxHeight: 'calc(100vh - 120px)',
  },
  head: { display: 'flex', alignItems: 'flex-start', gap: 8 },
  headTitle: {
    margin: 0,
    fontSize: 13,
    fontWeight: 600,
    lineHeight: 1.35,
    letterSpacing: '-0.01em',
    color: text,
  },
  tabs: {
    display: 'flex',
    gap: 2,
    padding: 2,
    marginBottom: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: line,
    borderRadius: 8,
    backgroundColor: colorVars['--color-background-muted'],
  },
  tab: {
    flex: 1,
    padding: '5px 2px',
    borderWidth: 0,
    borderRadius: 6,
    backgroundColor: 'transparent',
    color: dim,
    fontFamily: 'inherit',
    fontSize: 10,
    cursor: 'pointer',
  },
  tabActive: { backgroundColor: tint(text, 8), color: text },
  cnt: { marginLeft: 2, fontSize: 9, color: dim },
  panel: { display: 'flex', flexDirection: 'column', gap: 7 },

  /* ── 공용 조각 ───────────────────────────────────────────────── */
  supEmpty: {
    padding: '12px 4px',
    fontSize: 10.5,
    lineHeight: 1.55,
    color: dim,
    textAlign: 'center',
  },
  supHead: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    margin: '0 0 8px',
    fontSize: 11,
    fontWeight: 600,
    color: muted,
  },
  supHeadN: { marginLeft: 'auto', fontSize: 10, fontWeight: 400, color: dim },
  /** Goal·List·Loop·Audit 카드 공통 상자. */
  card: {
    padding: '8px 9px',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: line,
    borderRadius: 8,
    backgroundColor: tint(text, 2.5),
  },
  gTop: { display: 'flex', alignItems: 'flex-start', gap: 5, marginBottom: 4 },
  gObj: { flex: 1, fontSize: 11, lineHeight: 1.4, fontWeight: 550 },
  gMeta: { fontSize: 9.5, color: dim, lineHeight: 1.5 },

  /* ── Goal 완료 조건 ──────────────────────────────────────────── */
  accept: {
    margin: '5px 0 0',
    padding: 0,
    listStyle: 'none',
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  acceptItem: {
    fontSize: 9.5,
    lineHeight: 1.4,
    color: muted,
    '::before': { content: '"✓ "', color: success },
  },
  acceptFail: { '::before': { content: '"✕ "', color: error } },
  acceptUnknown: { '::before': { content: '"? "', color: warning } },

  /* ── List ───────────────────────────────────────────────────── */
  filterTabs: {
    display: 'flex',
    gap: 2,
    padding: 2,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: line,
    borderRadius: 9,
    backgroundColor: tint(text, 3),
  },
  filterTab: {
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: muted,
    borderRadius: 7,
    padding: '4px 10px',
    fontSize: 11.5,
    fontFamily: 'inherit',
    cursor: 'pointer',
  },
  filterTabActive: {
    backgroundColor: colorVars['--color-background-surface'],
    color: text,
  },
  listBlocked: { borderColor: tint(error, 35) },
  children: { display: 'flex', flexWrap: 'wrap', gap: 3, marginTop: 4 },
  child: {
    fontSize: 9,
    padding: '1px 4px',
    borderRadius: 4,
    backgroundColor: tint(text, 6),
    color: muted,
  },
  childOk: { color: tint(success, 85), backgroundColor: tint(success, 12) },
  childBad: { color: tint(error, 70), backgroundColor: tint(error, 12) },

  /* ── Loop ───────────────────────────────────────────────────── */
  lpTop: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 },
  lpTarget: { flex: 1, fontSize: 10.5, fontWeight: 550, color: text },
  progress: {
    height: 4,
    margin: '5px 0',
    borderRadius: 2,
    backgroundColor: tint(text, 8),
    overflow: 'hidden',
  },
  progressBar: { display: 'block', height: '100%', borderRadius: 2, backgroundColor: accent },
  lpMeta: { fontSize: 9.5, color: dim, lineHeight: 1.5 },
  loopPaused: { borderColor: tint(warning, 35) },
  loopStopped: { borderColor: tint(error, 30) },

  /* 측정 표(목업에 표 클래스가 없어 컴포넌트가 인라인으로 그리던 것). */
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 9.5, marginBottom: 6 },
  th: {
    padding: '3px 4px',
    textAlign: 'left',
    fontWeight: 500,
    color: dim,
    whiteSpace: 'nowrap',
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: line,
  },
  td: {
    padding: '3px 4px',
    verticalAlign: 'top',
    color: muted,
    borderBottomWidth: 1,
    borderBottomStyle: 'dashed',
    borderBottomColor: line,
  },

  /* ── Audit ──────────────────────────────────────────────────── */
  aTop: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 },
  aVerdict: { flex: 1, fontSize: 10.5, fontWeight: 600, color: text },
  verdict: {
    padding: '1px 5px',
    borderRadius: 4,
    fontSize: 9,
    fontWeight: 600,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: line,
    color: muted,
  },
  verdictApproved: { color: tint(success, 85), borderColor: tint(success, 35), backgroundColor: tint(success, 12) },
  verdictRejected: { color: tint(error, 70), borderColor: tint(error, 35), backgroundColor: tint(error, 12) },
  verdictError: { color: tint(warning, 80), borderColor: tint(warning, 35), backgroundColor: tint(warning, 12) },
  verdictSkipped: { color: purple, borderColor: tint(purple, 35), backgroundColor: tint(purple, 12) },
  cardSkipped: { borderColor: tint(purple, 35) },
  criteria: {
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
    margin: '5px 0 0',
    padding: 0,
    listStyle: 'none',
  },
  criterion: { fontSize: 9.5, lineHeight: 1.4, color: muted },
  cr: { fontWeight: 600, marginRight: 3 },
  crPass: { color: success },
  crFail: { color: error },
  crUnknown: { color: warning },
  hist: {
    marginTop: 5,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopStyle: 'dashed',
    borderTopColor: line,
    fontSize: 9,
    color: dim,
    lineHeight: 1.5,
  },
  ro: {
    margin: '4px 0 6px',
    padding: '4px 6px',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: tint(info, 25),
    borderRadius: 6,
    color: tint(info, 80),
    backgroundColor: tint(info, 6),
    fontSize: 9.5,
  },
  gate: {
    margin: '4px 0 7px',
    padding: '5px 7px',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: line,
    borderRadius: 6,
    fontSize: 9.5,
    color: muted,
    wordBreak: 'keep-all',
    overflowWrap: 'anywhere',
  },
  gateReady: {
    borderColor: tint(success, 35),
    backgroundColor: tint(success, 8),
    color: tint(success, 85),
  },
  gateWait: {
    borderColor: tint(warning, 35),
    backgroundColor: tint(warning, 8),
    color: tint(warning, 80),
  },

  /* ── TODO ───────────────────────────────────────────────────── */
  todoPanel: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: line,
  },
  todoRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '3px 0',
    fontSize: 10,
    color: muted,
  },
  todoDot: { width: 6, height: 6, borderRadius: '50%', backgroundColor: dim, flexShrink: 0 },
  todoDotDone: { backgroundColor: success },
  todoDotDoing: { backgroundColor: accent },
  todoTitle: { flex: 1, lineHeight: 1.35 },
  todoMeta: { fontSize: 8.5, color: dim },
});
