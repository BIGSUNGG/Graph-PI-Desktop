/**
 * 표식 클래스(e2e 선택자)와 StyleX 클래스를 함께 적용한다.
 *
 * 같은 엘리먼트에 `className` 과 `{...stylex.props(...)}` 를 나란히 두면 나중 것이 앞의
 * `className` 을 덮어써 한쪽이 사라진다. 둘 다 필요할 때 이 함수로 합친다.
 */
import * as stylex from '@stylexjs/stylex';
import type { StyleXStyles } from '@stylexjs/stylex';

export function cx(className: string, ...styles: (StyleXStyles | false | null)[]): string {
  const sx = stylex.props(...styles);
  return `${className} ${sx.className ?? ''}`.trim();
}
