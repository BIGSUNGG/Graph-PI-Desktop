/**
 * 레일 상단 헤더 + 배너. 목업 골격은 `header.titlebar`(그 안의 `.tb-left`/`.tb-mid`/`.tb-right`) 와
 * 배너(`.main` 안의 `.banner`) 다. 목업이 바뀔 때마다 줄번호가 밀리므로 셀렉터로만 인용한다.
 *
 * 창은 `titleBarStyle: 'hidden'` + `titleBarOverlay`(src/main/index.ts) 라 프레임이 없고 창 버튼은 OS 가
 * 타이틀바 위에 겹쳐 그린다(UX-01). 그래서 헤더는 목업과 같이 전체 폭 `.titlebar` 로 두고 드래그 영역을 주되,
 * 오른쪽은 WCO 환경 변수만큼 CSS 가 비워 창 버튼과 겹치지 않게 한다(mock.css `.titlebar`).
 * 왼쪽 로고 블록이 좌측 레일 위에 놓여 레일 헤더처럼 보이게 한다.
 * 화면 전환 탭은 목업처럼 레일 내비(Sidebar 안 `nav.nav`)로 옮겼다 — 여기에는 두지 않는다.
 */
import type { CSSProperties, ReactElement } from 'react';
import type { AppStatus } from '../../../shared/contract/index.ts';
import { openDialog } from '../dialogs/DialogHost.tsx';
import { useApp, useDispatch, useSelectedGroup } from '../state/hooks.ts';

// SAFETY: -webkit-app-region 은 표준 CSS 속성이 아니라 CSSProperties 에 없다. 값은 문자열 리터럴 하나뿐이다.
const DRAG_REGION = { WebkitAppRegion: 'drag' } as unknown as CSSProperties;

export function RailHeader(): ReactElement {
  const { status, settings } = useApp();
  const actions = useDispatch();
  const group = useSelectedGroup();
  const orca = status === null ? 'unknown' : status.orca;

  return (
    <header className="titlebar" style={DRAG_REGION}>
      <div className="tb-left">
        <span className="mark" />
        <span className="tb-name">Graph PI</span>
        <span className="tb-tag">{group === null ? '그룹 없음' : group.name}</span>
      </div>
      <div className="tb-mid" />
      <div className="tb-right">
        <button
          className="tb-bg"
          type="button"
          aria-pressed={settings.background}
          title="보드 배경 그라디언트"
          onClick={() => {
            actions.setBackground(!settings.background);
          }}
        >
          배경
        </button>
        <button
          className="btn ghost"
          id="settings-open"
          type="button"
          title="앱 설정"
          onClick={() => {
            openDialog('settings');
          }}
        >
          설정
        </button>
        <span className={pillClass(orca)} title={status === null ? undefined : status.orcaBin}>
          <span className="d" />
          {orcaLabel(orca)}
        </span>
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
        <div className="banner">
          <span className="dot" />
          <span>{banner.message}</span>
          {banner.actionLabel === null ? null : (
            <button
              className="btn ghost"
              type="button"
              onClick={() => {
                actions.refreshOrca();
              }}
            >
              {banner.actionLabel}
            </button>
          )}
          <button
            className="btn ghost"
            type="button"
            aria-label="배너 닫기"
            onClick={() => {
              actions.dismissBanner(banner.kind);
            }}
          >
            {banner.kind === 'loose-groups-removed' ? '닫기' : '×'}
          </button>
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

function orcaLabel(orca: AppStatus['orca']): string {
  if (orca === 'ok') return 'Orca 연결됨';
  if (orca === 'offline') return 'Orca 연결 없음';
  return 'Orca 확인 중';
}
