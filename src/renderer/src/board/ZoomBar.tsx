/** 보드 배율 막대(UX-04): 정수 %, 처음 보기 버튼, 스크린리더 상태. 목업 마크업과 같은 구조. */
import { VisuallyHidden } from '@astryxdesign/core';
import {
  borderVars,
  colorVars,
  radiusVars,
  spacingVars,
  textSizeVars,
} from '@astryxdesign/core/theme/tokens.stylex';
import * as stylex from '@stylexjs/stylex';
import type { ReactElement } from 'react';
import { layout } from '../styles/layout.stylex.ts';

const styles = stylex.create({
  reset: {
    paddingBlock: 2,
    paddingInline: 6,
    borderWidth: 0,
    borderRadius: radiusVars['--radius-element'],
    backgroundColor: 'transparent',
    color: 'inherit',
    font: 'inherit',
    cursor: 'pointer',
    opacity: { default: 1, ':disabled': 0.45 },
  },
  bar: {
    position: 'absolute',
    insetInlineEnd: layout.floatingInset,
    insetBlockEnd: layout.floatingInset,
    zIndex: 2,
    display: 'flex',
    alignItems: 'center',
    gap: spacingVars['--spacing-1-5'],
    margin: 0,
    minInlineSize: 0,
    paddingBlock: spacingVars['--spacing-0-5'],
    paddingInlineStart: spacingVars['--spacing-3'],
    paddingInlineEnd: spacingVars['--spacing-1'],
    borderWidth: borderVars['--border-width'],
    borderStyle: 'solid',
    borderColor: colorVars['--color-border'],
    borderRadius: radiusVars['--radius-element'],
    backgroundColor: colorVars['--color-background-popover'],
    color: colorVars['--color-text-secondary'],
    fontSize: textSizeVars['--font-size-xs'],
    fontVariantNumeric: 'tabular-nums',
  },
});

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
      <fieldset {...stylex.props(styles.bar)} className="board-zoom" aria-label="보드 배율">
        <span className="board-zoom-pct">{pct}%</span>
        <span aria-hidden="true">·</span>
        <button
          type="button"
          className="btn ghost"
          {...stylex.props(styles.reset)}
          aria-label="원래 크기"
          disabled={!canReset}
          onClick={onReset}
        >
          원래 크기
        </button>
      </fieldset>
      <VisuallyHidden role="status">{announcement}</VisuallyHidden>
    </>
  );
}
