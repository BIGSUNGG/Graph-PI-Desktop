/** 목업의 공용 유틸 클래스(색/모노/여백)를 StyleX 로 옮긴 것. 표식 클래스는 마커로 남긴다. */
import * as stylex from '@stylexjs/stylex';
import { colorVars, textSizeVars } from '@astryxdesign/core/theme/tokens.stylex';

export const atoms = stylex.create({
  muted: { color: colorVars['--color-text-secondary'] },
  mono: { fontFamily: "'SF Mono', SFMono-Regular, ui-monospace, 'Cascadia Code', Menlo, Consolas, monospace" },
  empty: {
    paddingBlock: 26,
    paddingInline: 6,
    color: colorVars['--color-text-disabled'],
    fontSize: textSizeVars['--font-size-sm'],
    textAlign: 'center',
    lineHeight: 1.7,
  },
  hint: {
    margin: 0,
    paddingInline: 4,
    fontSize: '10px',
    color: 'rgb(240 240 240 / 0.35)',
    lineHeight: 1.45,
  },
  sub: { marginTop: 3, marginBottom: 0, fontSize: '11px', color: colorVars['--color-text-disabled'] },
  field: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: '10px', paddingInline: 4 },
  fieldLabel: { fontSize: '10.5px', color: colorVars['--color-text-disabled'] },
  status: { marginInlineStart: 'auto', fontSize: '11px', color: colorVars['--color-text-disabled'] },
  statusOk: { color: colorVars['--color-success'] },
  statusErr: { color: colorVars['--color-error'] },
  visuallyHidden: {
    position: 'absolute',
    width: 1,
    height: 1,
    margin: -1,
    padding: 0,
    borderWidth: 0,
    overflow: 'hidden',
    clip: 'rect(0 0 0 0)',
    clipPath: 'inset(50%)',
    whiteSpace: 'nowrap',
  },
  agentMsg: {
    marginBlock: 5,
    padding: 6,
    paddingInline: 8,
    borderLeftWidth: 2,
    borderLeftStyle: 'solid',
    borderLeftColor: colorVars['--color-icon-purple'],
    backgroundColor: 'rgb(192 132 252 / 0.08)',
    borderRadius: '0 6px 6px 0',
    fontSize: '10.5px',
    lineHeight: 1.45,
  },
  agentMsgHead: { fontSize: '9px', color: colorVars['--color-text-purple'], marginBottom: 2 },
  agentMsgFailed: {
    borderLeftColor: colorVars['--color-error'],
    backgroundColor: 'rgb(255 101 104 / 0.08)',
  },
  agentMsgErr: { marginTop: 3, color: colorVars['--color-text-red'], fontSize: '9.5px' },
});
