/**
 * 앱 셸. 목업 골격(mock/index.html:599-697)과 같은 순서:
 * 레일 상단 헤더(`.titlebar`) → `.workspace`(좌측 레일 + main) → 보드(그래프 + 오른쪽 인스펙터).
 *
 * - 화면 전환은 목업처럼 좌측 레일 내비로 옮겼다(Sidebar 안 `ViewSwitch`).
 * - 인스펙터는 목업처럼 보드 그리드의 오른쪽 고정 폭 열이다(`.board` 2열).
 *   예전 하단 리사이즈 패널과 `settings.inspectorHeight` 는 더 이상 쓰지 않는다(계약 필드는 유지).
 * 채팅·오케스트레이션·히스토리 본문은 각 view 파일이 맡는다.
 */
import * as stylex from '@stylexjs/stylex';
import { Button, Heading, Text } from '@astryxdesign/core';
import {
  colorVars,
  radiusVars,
  shadowVars,
  spacingVars,
  textSizeVars,
} from '@astryxdesign/core/theme/tokens.stylex';
import type { ReactElement } from 'react';
import type { ViewId } from '../../shared/contract/index.ts';
import { AppProvider } from './state/app-store.tsx';
import { useApp, useSelectedGroup, useSessions, useVisibleWorktrees } from './state/hooks.ts';
import { AppBanner, RailHeader } from './shell/RailHeader.tsx';
import { Sidebar } from './shell/Sidebar.tsx';
import { GraphCanvas } from './board/GraphCanvas.tsx';
import { InlineChat } from './chat/InlineChat.tsx';
import { DialogHost, openDialog } from './dialogs/DialogHost.tsx';
import { ChatView } from './views/ChatView.tsx';
import { HistoryView } from './views/HistoryView.tsx';
import { InspectorView } from './views/InspectorView.tsx';
import { OrchestrationView } from './views/OrchestrationView.tsx';
import { cx } from './styles/cx.ts';
import { layout } from './styles/layout.stylex.ts';
import { boardStyles } from './board/board.stylex.ts';

const styles = stylex.create({
  app: {
    display: 'grid',
    gridTemplateRows: `${layout.titlebarHeight} minmax(0, 1fr)`,
    height: '100vh',
    overflow: 'hidden',
    backgroundColor: colorVars['--color-background-body'],
    color: colorVars['--color-text-primary'],
  },
  workspace: {
    display: 'grid',
    gridTemplateColumns: `${layout.sidebarWidth} minmax(0, 1fr)`,
    minHeight: 0,
    overflow: 'hidden',
  },
  main: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    overflow: 'hidden',
    backgroundColor: colorVars['--color-background-body'],
  },
  /** 보드 그래프 상자. 배경 토글이 켜지면 `graphWrapBg` 를 더한다(ADR-0010). */
  graphWrap: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    overflow: 'hidden',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colorVars['--color-border'],
    borderRadius: radiusVars['--radius-container'],
    backgroundColor: colorVars['--color-background-card'],
    boxShadow: shadowVars['--shadow-low'],
  },
  /** 딤은 레이어 알파로 넣어 오버레이 DOM 없이 처리한다(목업과 같은 방식). */
  graphWrapBg: {
    backgroundImage: `radial-gradient(1100px 520px at 8% -14%, color-mix(in srgb, ${colorVars['--color-info']} 20%, transparent), transparent 62%), radial-gradient(820px 460px at 94% 114%, color-mix(in srgb, ${colorVars['--color-icon-purple']} 14%, transparent), transparent 64%), linear-gradient(180deg, color-mix(in srgb, ${colorVars['--color-background-surface']} 96%, ${colorVars['--color-info']}), ${colorVars['--color-background-body']} 72%)`,
  },
  topbar: {
    display: 'flex',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: spacingVars['--spacing-4'],
    padding: spacingVars['--spacing-4'],
    paddingBottom: layout.floatingInset,
  },
  title: {
    margin: 0,
    fontSize: textSizeVars['--font-size-base'],
    letterSpacing: '-0.01em',
  },
  sub: {
    marginTop: spacingVars['--spacing-0-5'],
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    gap: spacingVars['--spacing-1-5'],
  },
  views: {
    flex: 1,
    minHeight: 0,
    paddingInline: spacingVars['--spacing-4'],
    paddingBottom: spacingVars['--spacing-4'],
    overflow: 'auto',
  },
  view: {
    height: '100%',
  },
});

const VIEW_META: Record<ViewId, { title: string; sub: string }> = {
  board: { title: '상태 보드', sub: '그룹 안 레포·워크트리와 관리 세션, 머지·루프 관계' },
  chat: { title: '대화', sub: '세션 메시지 열람과 프롬프트 전송' },
  orchestration: { title: '오케스트레이션', sub: 'run · task · worker 조회 (읽기 전용)' },
  history: { title: '히스토리', sub: '로컬 세션 본문 검색 · 인덱싱 진행' },
};

export default function App(): ReactElement {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}

function Shell(): ReactElement {
  const { settings, status, startupLoaded } = useApp();
  const meta = VIEW_META[settings.view];
  const appSx = stylex.props(styles.app);
  const workspaceSx = stylex.props(styles.workspace);
  const mainSx = stylex.props(styles.main);
  const topbarSx = stylex.props(styles.topbar);
  const actionsSx = stylex.props(styles.actions);
  const viewsSx = stylex.props(styles.views);
  const viewSx = stylex.props(styles.view);
  // Orca 연결이 없으면 세션·워크트리 생성은 막는다(수용기준 2). 로딩 중(status null)에는 막지 않는다.
  const canLaunch = status === null || status.orca === 'ok';
  const launchHint = canLaunch ? undefined : 'Orca CLI 응답이 없어 실행할 수 없습니다';
  // 다이얼로그는 DialogHost 하나만 열고 닫는다. 레일·상단 액션은 이벤트만 던진다.

  return (
    <div {...appSx} className={`app ${appSx.className ?? ''}`}>
      <RailHeader />
      <div {...workspaceSx} className={`workspace ${workspaceSx.className ?? ''}`}>
        <Sidebar />
        {/* 화면 전환 탭(`ViewSwitch`)의 `aria-controls` 대상. 랜드마크 role(=main)을 덮어쓰지 않고 id 만 준다. */}
        <main {...mainSx} className={`main ${mainSx.className ?? ''}`} id="view-panel">
          <AppBanner />
          {/* 목업 `header.topbar`(mock/index.html:633-636): 제목 + 설명 + 오른쪽 액션.
              상태·설정을 읽기 전에는 아무것도 그리지 않는다(적재 전 보드 깜박임). 빈 상자로 두어 레이아웃이 흔들리지 않는다. */}
          <header {...topbarSx} className={`topbar ${topbarSx.className ?? ''}`}>
            {startupLoaded ? (
              <>
                <div>
                  <Heading level={1} weight="semibold" xstyle={styles.title}>
                    {meta.title}
                  </Heading>
                  <Text as="p" type="supporting" xstyle={styles.sub}>
                    {meta.sub}
                  </Text>
                </div>
                <div {...actionsSx} className={`actions ${actionsSx.className ?? ''}`}>
                  {settings.view === 'board' ? (
                    <>
                      <Button
                        label="워크트리"
                        size="sm"
                        isDisabled={!canLaunch}
                        tooltip={launchHint}
                        onClick={() => {
                          openDialog('worktree');
                        }}
                      />
                      <Button
                        label="새 세션"
                        variant="primary"
                        size="sm"
                        isDisabled={!canLaunch}
                        tooltip={launchHint}
                        onClick={() => {
                          openDialog('session');
                        }}
                      />
                    </>
                  ) : null}
                </div>
              </>
            ) : null}
          </header>
          {/* 적재 전에는 본문 섹션도 그리지 않는다 — 기본 화면(보드)이 잠깐 보였다 바뀌지 않게 한다. 탭 선택만 바꾸면 이 상자는 빈 채로 남는다. */}
          <div {...viewsSx} className={`views ${viewsSx.className ?? ''}`}>
            {startupLoaded ? (
              <>
                {settings.view === 'board' ? (
                  <section className={cx(`view ${viewSx.className ?? ''}`, boardStyles.view)} id="view-board" aria-label="상태 보드">
                    <BoardView />
                  </section>
                ) : null}
                {settings.view === 'chat' ? (
                  <section className={cx(`view ${viewSx.className ?? ''}`, boardStyles.view)} id="view-chat" aria-label="대화">
                    <ChatView />
                  </section>
                ) : null}
                {settings.view === 'orchestration' ? (
                  <section className={cx(`view ${viewSx.className ?? ''}`, boardStyles.view)} id="view-orch" aria-label="오케스트레이션">
                    <OrchestrationView />
                  </section>
                ) : null}
                {settings.view === 'history' ? (
                  <section className={cx(`view ${viewSx.className ?? ''}`, boardStyles.view)} id="view-history" aria-label="히스토리">
                    <HistoryView />
                  </section>
                ) : null}
              </>
            ) : null}
          </div>
        </main>
      </div>
      <DialogHost />
    </div>
  );
}

/**
 * 보드 인라인 대화(수용기준 9). 보드에서 세션을 고른 뒤 화면을 옮기지 않고 그 세션에 보낸다.
 * 인스펙터와 같은 `InlineChat` 을 쓰고, 선택이 세션이 아니면 그리지 않는다.
 */
function BoardChat(): ReactElement | null {
  const { selection } = useApp();
  const group = useSelectedGroup();
  const sessions = useSessions(group?.id ?? null);
  const worktrees = useVisibleWorktrees();
  if (selection.kind !== 'session') return null;

  const session = sessions.find((item) => item.id === selection.sessionId);
  if (session === undefined) return null;
  return (
    <div className={cx('board-chat', boardStyles.boardChat)}>
      <InlineChat session={session} worktrees={worktrees} variant="board" />
    </div>
  );
}

/** 목업 보드: 배지 범례 → `.board`(그래프 + 오른쪽 인스펙터) 2열(mock/index.html:633-641). */
function BoardView(): ReactElement {
  const { settings } = useApp();
  return (
    <>
      <div className={cx('slot-legend', boardStyles.legend)}>
        <b className={cx('', boardStyles.legendTitle)}>배지</b>
        <span>
          <i className={cx('slot good', boardStyles.slot, boardStyles.slotGood)} /> Goal
        </span>
        <span>
          <i className={cx('slot active', boardStyles.slot, boardStyles.slotActive)} /> List
        </span>
        <span>
          <i className={cx('slot wait', boardStyles.slot, boardStyles.slotWait)} /> Loop
        </span>
        <span>
          <i className={cx('slot bad', boardStyles.slot, boardStyles.slotBad)} /> Audit
        </span>
        <span className={cx('', boardStyles.legendPri)}>강조: 감사 문제 &gt; 차단·정지 &gt; 질문 &gt; 진행 &gt; 완료</span>
      </div>
      <div className={cx('board', boardStyles.board)}>
        <div className={cx(settings.background ? 'graph-wrap has-bg' : 'graph-wrap', styles.graphWrap, settings.background && styles.graphWrapBg)}>
          <GraphCanvas />
          <BoardChat />
        </div>
        <InspectorView />
      </div>
    </>
  );
}
