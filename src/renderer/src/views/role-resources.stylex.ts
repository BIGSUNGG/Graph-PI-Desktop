import * as stylex from '@stylexjs/stylex';

export const roleResourcesStyles = stylex.create({
  panel: { display: 'flex', flexDirection: 'column', gap: 8 },
  note: { fontSize: 11, lineHeight: 1.5, color: 'var(--color-text-primary)' },
  description: { fontSize: 11, color: 'var(--color-text-disabled)' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 11 },
  cell: {
    padding: '6px 4px',
    borderBottom: '1px solid var(--color-border)',
    verticalAlign: 'top',
    textAlign: 'left',
  },
  roleCell: { fontWeight: 600, whiteSpace: 'nowrap', color: 'var(--color-text-primary)' },
  checkList: { display: 'flex', flexDirection: 'column', gap: 4 },
  check: { display: 'flex', alignItems: 'center', gap: 4, color: 'var(--color-text-primary)', cursor: 'pointer' },
  fixedCheck: { cursor: 'default', color: 'var(--color-text-disabled)' },
  fixedTag: { fontSize: 10, color: 'var(--color-text-disabled)' },
  empty: { fontSize: 10.5, color: 'var(--color-text-disabled)' },
  status: { fontSize: 10.5, lineHeight: 1.5, color: 'var(--color-text-disabled)' },
  error: { fontSize: 10.5, lineHeight: 1.5, color: 'var(--color-error)' },
  actions: { display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 4 },
});
