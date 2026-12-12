/** 목업 `.pill`(상태 알약) 공용 스타일. 표식 클래스 `pill <tone>` 은 e2e 계약이라 유지한다. */
import * as stylex from '@stylexjs/stylex';
import { borderVars, colorVars, radiusVars, textSizeVars } from '@astryxdesign/core/theme/tokens.stylex';
import { cx } from './cx.ts';

const pillStyles = stylex.create({
  pill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    fontSize: textSizeVars['--font-size-xs'],
    fontWeight: 500,
    lineHeight: '16px',
    paddingInline: 7,
    borderWidth: borderVars['--border-width'],
    borderStyle: 'solid',
    borderColor: colorVars['--color-border'],
    borderRadius: radiusVars['--radius-full'],
    color: colorVars['--color-text-secondary'],
    backgroundColor: 'rgb(255 255 255 / 0.04)',
    whiteSpace: 'nowrap',
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    backgroundColor: 'currentColor',
    opacity: 0.8,
  },
  running: {
    color: `color-mix(in srgb, ${colorVars['--color-warning']} 45%, ${colorVars['--color-text-primary']})`,
    borderColor: `color-mix(in srgb, ${colorVars['--color-warning']} 35%, transparent)`,
    backgroundColor: `color-mix(in srgb, ${colorVars['--color-warning']} 12%, transparent)`,
  },
  done: {
    color: `color-mix(in srgb, ${colorVars['--color-success']} 55%, ${colorVars['--color-text-primary']})`,
    borderColor: `color-mix(in srgb, ${colorVars['--color-success']} 35%, transparent)`,
    backgroundColor: `color-mix(in srgb, ${colorVars['--color-success']} 12%, transparent)`,
  },
  idle: {},
  failed: {
    color: colorVars['--color-text-red'],
    borderColor: `color-mix(in srgb, ${colorVars['--color-error']} 35%, transparent)`,
    backgroundColor: `color-mix(in srgb, ${colorVars['--color-error']} 12%, transparent)`,
  },
});

/** 알약 클래스 문자열: 표식 클래스 + StyleX. tone 이 모르는 값이면 기본 모양만 준다. */
export function pillClassName(tone = ''): string {
  const key = tone === 'readonly' ? 'done' : tone === 'attention' ? 'failed' : tone;
  const known = key === 'running' || key === 'done' || key === 'failed';
  return cx(`pill${tone === '' ? '' : ` ${tone}`}`, pillStyles.pill, known && pillStyles[key]);
}

/** 알약 안의 점. 색은 알약 글자색(currentColor)을 따른다. */
export const pillDotClassName = (): string => cx('d', pillStyles.dot);
