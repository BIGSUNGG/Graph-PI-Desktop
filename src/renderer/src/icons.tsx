/** Astryx 기본 아이콘에 없는 글리프만 둔다. 크기·색은 `Icon` 이 className 으로 넘긴다. */
import type { ReactElement, SVGProps } from 'react';

type GlyphProps = SVGProps<SVGSVGElement>;

function Glyph({ children, ...props }: GlyphProps & { children: ReactElement | ReactElement[] }): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      {children}
    </svg>
  );
}

export function BackgroundIcon(props: GlyphProps): ReactElement {
  return (
    <Glyph {...props}>
      <rect x={3} y={3} width={18} height={18} rx={2.5} />
      <path d="M4 16.5 8.5 12l3.5 3.5 3-3L20 16.5" />
      <circle cx={15.5} cy={8.5} r={1.5} />
    </Glyph>
  );
}
