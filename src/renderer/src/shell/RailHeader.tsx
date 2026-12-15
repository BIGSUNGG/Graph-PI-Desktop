/**
 * 레일 상단 헤더 + 배너. 목업 골격은 `header.titlebar`(그 안의 `.tb-left`/`.tb-mid`/`.tb-right`) 와
 * 배너(`.main` 안의 `.banner`) 다. 목업이 바뀔 때마다 줄번호가 밀리므로 셀렉터로만 인용한다.
 *
 * 창은 `titleBarStyle: 'hidden'` + `titleBarOverlay`(src/main/index.ts) 라 프레임이 없고 창 버튼은 OS 가
 * 타이틀바 위에 겹쳐 그린다(UX-01). 그래서 헤더는 목업과 같이 전체 폭 `.titlebar` 로 두고 드래그 영역을 주되,
 * 오른쪽은 WCO 환경 변수만큼 CSS 가 비워 창 버튼과 겹치지 않게 한다.
 * 왼쪽 로고 블록이 좌측 레일 위에 놓여 레일 헤더처럼 보이게 한다.
 * 화면 전환 탭은 목업처럼 레일 내비(Sidebar 안 `nav.nav`)로 옮겼다 — 여기에는 두지 않는다.
 */
import { Badge, Button, Icon, IconButton } from '@astryxdesign/core';
import {
  borderVars,
  colorVars,
  fontWeightVars,
  radiusVars,
  spacingVars,
  textSizeVars,
} from '@astryxdesign/core/theme/tokens.stylex';
import * as stylex from '@stylexjs/stylex';
import type { CSSProperties, ReactElement } from 'react';
import type { AppStatus } from '../../../shared/contract/index.ts';
import { openDialog } from '../dialogs/DialogHost.tsx';
import { BackgroundIcon } from '../icons.tsx';
import { useApp, useDispatch, useSelectedGroup } from '../state/hooks.ts';
import { layout } from '../styles/layout.stylex.ts';
import { cx } from '../styles/cx.ts';

// SAFETY: -webkit-app-region 은 표준 CSS 속성도 CSSProperties 키도 아니다. 값은 'drag'/'no-drag' 리터럴뿐이다.
const DRAG_REGION = { WebkitAppRegion: 'drag' } as unknown as CSSProperties;
// SAFETY: 위와 같은 이유로 CSSProperties 에 없는 비표준 키를 문자열 리터럴로만 넣는다.
const NO_DRAG = { WebkitAppRegion: 'no-drag' } as unknown as CSSProperties;

const styles = stylex.create({
  banner: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    paddingBlock: 7,
    paddingInline: 16,
    fontSize: '11.5px',
    backgroundColor: 'rgb(212 163 0 / 0.12)',
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: 'rgb(212 163 0 / 0.3)',
    color: 'color-mix(in srgb, var(--color-warning) 45%, var(--color-text-primary))',
  },
  bannerActions: { marginInlineStart: 'auto' },
  bannerDot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    backgroundColor: 'var(--color-warning)',
    flexShrink: 0,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: layout.floatingInset,
    height: layout.titlebarHeight,
    minHeight: layout.titlebarHeight,
    boxSizing: 'border-box',
    paddingBlock: 0,
    paddingInlineStart: `calc(${layout.floatingInset} + env(titlebar-area-x, 0px))`,
    paddingInlineEnd: `calc(${layout.floatingInset} + 100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw))`,
    backgroundColor: colorVars['--color-background-surface'],
    borderBottomWidth: borderVars['--border-width'],
    borderBottomStyle: 'solid',
    borderBottomColor: colorVars['--color-border'],
    userSelect: 'none',
  },
  left: {
    display: 'flex',
    alignItems: 'center',
    gap: spacingVars['--spacing-2'],
    minWidth: 0,
  },
  mark: {
    width: layout.markSize,
    height: layout.markSize,
    borderRadius: radiusVars['--radius-inner'],
    flexShrink: 0,
    backgroundImage: `linear-gradient(135deg, ${colorVars['--color-accent']}, ${colorVars['--color-icon-purple']})`,
  },
  name: {
    fontSize: textSizeVars['--font-size-sm'],
    fontWeight: fontWeightVars['--font-weight-semibold'],
    letterSpacing: '-0.01em',
  },
  mid: {
    flex: 1,
    minWidth: 0,
  },
  right: {
    display: 'flex',
    alignItems: 'center',
    gap: spacingVars['--spacing-2'],
  },
});

export function RailHeader(): ReactElement {
  const { status, settings } = useApp();
  const actions = useDispatch();
  const group = useSelectedGroup();
  const orca = status === null ? 'unknown' : status.orca;
  const headerSx = stylex.props(styles.header);
  const leftSx = stylex.props(styles.left);
  const markSx = stylex.props(styles.mark);
  const rightSx = stylex.props(styles.right);

  return (
    <header {...headerSx} className={`titlebar ${headerSx.className ?? ''}`} style={DRAG_REGION}>
      <div {...leftSx} className={`tb-left ${leftSx.className ?? ''}`}>
        <span {...markSx} className={`mark ${markSx.className ?? ''}`} />
        <span {...stylex.props(styles.name)}>Graph PI</span>
        <Badge className="tb-tag" label={group === null ? '그룹 없음' : group.name} />
      </div>
      <div className="tb-mid" {...stylex.props(styles.mid)} />
      <div {...rightSx} className={`tb-right ${rightSx.className ?? ''}`} style={NO_DRAG}>
        <IconButton
          className="tb-bg"
          label="보드 배경 그라디언트"
          icon={<Icon icon={BackgroundIcon} />}
          variant={settings.background ? 'secondary' : 'ghost'}
          size="sm"
          tooltip="보드 배경 그라디언트"
          aria-pressed={settings.background}
          onClick={() => {
            actions.setBackground(!settings.background);
          }}
        />
        <IconButton
          id="settings-open"
          label="앱 설정"
          icon={<Icon icon="wrench" />}
          variant="ghost"
          size="sm"
          tooltip="앱 설정"
          onClick={() => {
            openDialog('settings');
          }}
        />
        <Badge
          className={pillClass(orca)}
          variant={badgeVariant(orca)}
          label={orcaLabel(orca)}
          icon={<span className="d" />}
        />
      </div>
    </header>
  );
}

/**
 * 자동 삭제 알림(`loose-groups-removed`)은 목업(`#loose-groups-removed`)대로 닫기 버튼이 `닫기` 글자다. 나머지 배너는 `×` 다.
 * 목업은 배너를 `.main` 안의 `#banner-live` 래퍼에 둔다(mock/index.html). 그래서 헤더와 분리해 내보낸다.
 * 라이브 영역(`role="status"`)은 배너가 없을 때도 DOM 에 있어야 보조기술이 배너가 생길 때 읽는다. 그래서 래퍼는 늘 그리고 그 안에 배너만 넣고 뺀다.
 * 빈 래퍼는 높이가 0 이고 `.main` 에는 `gap` 이 없어 레이아웃에 틈을 만들지 않는다.
 */
export function AppBanner(): ReactElement {
  const { banner } = useApp();
  const actions = useDispatch();
  return (
    <div className="banner-live" role="status">
      {banner === null ? null : (
        <div className={cx('banner', styles.banner)}>
          <span className={cx('dot', styles.bannerDot)} />
          <span>{banner.message}</span>
          {banner.actionLabel === null ? null : (
            <span className={cx('', styles.bannerActions)}>
              <Button
                className="btn ghost"
                variant="ghost"
                size="sm"
                label={banner.actionLabel}
                onClick={() => {
                  actions.refreshOrca();
                }}
              />
            </span>
          )}
          {banner.dismissible === false ? null : banner.kind === 'model-download' ? (
            <span className={cx('', styles.bannerActions)}>
              <Button
                className="btn ghost"
                variant="ghost"
                size="sm"
                label="닫기"
                onClick={() => {
                  actions.dismissBanner(banner.kind);
                }}
              />
            </span>
          ) : (
            <IconButton
              className="btn ghost"
              variant="ghost"
              size="sm"
              label="배너 닫기"
              icon={<span aria-hidden="true">×</span>}
              onClick={() => {
                actions.dismissBanner(banner.kind);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** 목업은 오프라인에 `.err` 를 붙이지만 그 클래스는 CSS 에 없다 — 실제 규칙이 있는 `.failed` 를 쓴다. */
function pillClass(orca: AppStatus['orca']): string {
  if (orca === 'ok') return 'pill';
  if (orca === 'offline') return 'pill failed';
  return 'pill idle';
}

function badgeVariant(orca: AppStatus['orca']): 'success' | 'error' | 'neutral' {
  if (orca === 'ok') return 'success';
  if (orca === 'offline') return 'error';
  return 'neutral';
}

function orcaLabel(orca: AppStatus['orca']): string {
  if (orca === 'ok') return 'Orca 연결됨';
  if (orca === 'offline') return 'Orca 연결 없음';
  return 'Orca 확인 중';
}
