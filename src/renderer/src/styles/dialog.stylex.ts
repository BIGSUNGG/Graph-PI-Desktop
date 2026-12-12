import * as stylex from '@stylexjs/stylex';

/**
 * 대화상자 틀(`DialogHost`)과 검색형 선택(`ComboSelect`) 스타일. 목업의
 * `.backdrop`·`.dialog`·`.combo*` 규칙을 Astryx 토큰으로 옮긴 것이다.
 * #dialog·.dialog·aria 속성 같은 e2e 계약은 컴포넌트가 클래스로 계속 붙인다.
 */

/**
 * 목업 알파(`rgb(255 255 255 / .03)`)를 토큰에서 다시 만든다.
 * 너비·z-index 는 `layout.stylex.ts` 의 `defineConsts` 값을 이 버전의 stylex 타입이 받지 못해
 * 여기 리터럴로 둔다(값이 바뀌면 이 파일 한 곳만 고친다).
 */
const tint = (color: string, percent: number): string => `color-mix(in srgb, ${color} ${percent}%, transparent)`;

/** P8 이 이전 전역 CSS 파일에 남긴 `.backdrop` 페이드인. */
const fadeIn = stylex.keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });

export const dlg = stylex.create({
  backdrop: {
    position: 'fixed',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 20,
    backgroundColor: 'var(--color-overlay)',
    backdropFilter: 'blur(2px)',
    animationName: fadeIn,
    animationDuration: '0.18s',
    animationTimingFunction: 'ease-out',
    animationFillMode: 'both',
  },
  dialog: {
    width: 'min(420px, 92vw)',
    padding: 18,
    border: '1px solid var(--color-border)',
    borderRadius: 'var(--radius-container)',
    backgroundColor: 'var(--color-background-card)',
    boxShadow: 'var(--shadow-high)',
  },
  dialogWide: {
    width: 'min(560px, 94vw)',
    maxHeight: '82vh',
    overflow: 'auto',
  },
  dialogXl: {
    width: 'min(980px, 96vw)',
    maxHeight: '90vh',
    overflow: 'auto',
  },
  title: {
    margin: '0 0 10px',
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--color-text-primary)',
  },
  /** 저장소 경로처럼 입력과 버튼을 한 줄에 두는 행(목업 `#dialog .addrow`). */
  addRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  addRowInput: {
    flex: 1,
    minWidth: 0,
  },
  /** 칸 아래 오류 문구(목업 `#dialog .move-err`). 내용이 없으면 컴포넌트가 그리지 않는다. */
  moveErr: {
    margin: '8px 0 0',
    fontSize: 10.5,
    color: 'var(--color-text-error)',
  },
  /** 삭제 목록의 소제목(목업 `#dialog .del-sub`). */
  delSub: {
    margin: '8px 0 0',
    fontSize: 10.5,
    color: 'var(--color-text-disabled)',
  },
  /** 역할별 모델 표(목업 `#dialog .role-grid`). */
  roleGrid: {
    display: 'grid',
    gridTemplateColumns: '64px minmax(0, 1fr) 120px',
    alignItems: 'center',
    gap: 8,
    fontSize: 11.5,
  },
  roleHead: {
    fontSize: 10,
    color: 'var(--color-text-disabled)',
  },
  text: { margin: '0 0 12px', fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.6 },
  body: { display: 'flex', flexDirection: 'column', gap: 9, marginBottom: 16 },
  actions: { display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 14 },
  form: { display: 'flex', flexDirection: 'column', gap: 10 },
  errTxt: { fontSize: 10, color: 'var(--color-text-error)' },
  cardTitle: {
    margin: '0 0 8px',
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--color-text-secondary)',
    textTransform: 'uppercase',
    letterSpacing: '0.06em',
  },
  wizard: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 160px',
    gap: 10,
    alignItems: 'start',
    '@media (max-width: 760px)': { gridTemplateColumns: '1fr' },
  },
  card: { padding: 0 },
  panel: {
    padding: 12,
    border: '1px solid var(--color-border)',
    borderRadius: 12,
    backgroundColor: 'var(--color-background-card)',
    boxShadow: 'var(--shadow-low)',
    overflow: 'auto',
  },
  panelTitle: {
    margin: '0 0 8px',
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--color-text-disabled)',
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
  },
  kv: {
    display: 'grid',
    gridTemplateColumns: '78px minmax(0, 1fr)',
    gap: '6px 10px',
    margin: '14px 0 0',
    fontSize: 11.5,
  },
  kvDt: { color: 'var(--color-text-disabled)' },
  kvDd: { margin: 0, color: 'var(--color-text-primary)' },
  hintx: { margin: '8px 0 0', fontSize: 10.5, color: 'var(--color-text-disabled)', lineHeight: 1.55 },
  warn: {
    padding: '8px 10px',
    border: `1px solid ${tint('var(--color-warning)', 30)}`,
    borderRadius: 8,
    backgroundColor: tint('var(--color-warning)', 12),
    color: `color-mix(in srgb, var(--color-warning) 45%, var(--color-text-primary))`,
    fontSize: 11.5,
  },
  delList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 5,
    padding: '9px 10px',
    border: `1px solid ${tint('var(--color-border)', 100)}`,
    borderRadius: 9,
    backgroundColor: tint('var(--color-text-primary)', 3),
  },
  delItem: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, flexWrap: 'wrap' },
  stats: { display: 'flex', gap: 6, flexWrap: 'wrap', margin: '10px 0' },
  grid2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, '@media (max-width: 760px)': { gridTemplateColumns: '1fr' } },
  dlgList: { display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 180, overflow: 'auto' },
  dlgRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 8px',
    border: '1px solid var(--color-border)',
    borderRadius: 8,
    fontSize: 11,
  },
  grow: { flex: 1, minWidth: 0 },
  delDot: { width: 6, height: 6, borderRadius: '50%', flexShrink: 0, backgroundColor: 'var(--color-text-disabled)' },
  delDotDirty: { backgroundColor: 'var(--color-warning)' },
  dialogActions: { display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 14 },
  label: { fontSize: 10.5, color: 'var(--color-text-disabled)' },
  combo: {
    position: 'relative',
    minWidth: 0,
  },
  comboButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    width: '100%',
    minWidth: 0,
    padding: '6px 9px',
    border: `1px solid ${'var(--color-border-control)'}`,
    borderRadius: 8,
    backgroundColor: tint('var(--color-text-primary)', 3),
    color: 'var(--color-text-primary)',
    font: 'inherit',
    fontSize: 12,
    textAlign: 'left',
    cursor: 'pointer',
    ':hover': { borderColor: 'var(--color-info)' },
  },
  comboButtonOpen: {
    borderColor: 'var(--color-info)',
  },
  comboValue: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  comboCaret: {
    flexShrink: 0,
    fontSize: 9,
    color: 'var(--color-text-disabled)',
  },
  comboPopover: {
    position: 'absolute',
    zIndex: 40,
    top: 'calc(100% + 4px)',
    left: 0,
    right: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: 8,
    border: '1px solid var(--color-border)',
    borderRadius: 10,
    backgroundColor: 'var(--color-background-popover)',
    boxShadow: 'var(--shadow-high)',
  },
  comboInput: {
    width: '100%',
    padding: '5px 8px',
    border: '1px solid var(--color-border-control)',
    borderRadius: 7,
    backgroundColor: tint('var(--color-background-body)', 25),
    color: 'var(--color-text-primary)',
    font: 'inherit',
    fontSize: 12,
    outline: 'none',
    ':focus': { borderColor: 'var(--color-info)' },
  },
  comboList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    maxHeight: 210,
    overflow: 'auto',
  },
  comboItem: {
    padding: '5px 8px',
    border: 0,
    borderRadius: 7,
    backgroundColor: 'transparent',
    color: 'var(--color-text-primary)',
    font: 'inherit',
    fontSize: 12,
    textAlign: 'left',
    cursor: 'pointer',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  comboItemActive: {
    backgroundColor: tint('var(--color-info)', 16),
    color: 'var(--color-text-primary)',
  },
  comboItemSelected: {
    color: 'var(--color-text-info)',
  },
  comboEmpty: {
    padding: '5px 8px',
    fontSize: 11,
    color: 'var(--color-text-disabled)',
  },
});
