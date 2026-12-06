/**
 * 사이드바: 프로젝트 → 그룹 → 워크트리 → 세션 계보와 `프로젝트 없음` 구역(결정 9). 목업 `renderSidebar` 구조를 따른다.
 * 그룹 목록은 파생값이다(state/hooks.ts 주석 참조). 프로젝트·그룹의 만들기·편집·삭제는 대화상자(DialogHost)가 한다.
 *
 * 수용기준 13: 세션 행·그룹 행에 Goal·List·Loop·Audit 4슬롯 배지를 항상 그리고,
 *               문제가 있는 슬롯은 `data-attention="true"` 로 강조한다.
 * 수용기준 22: pending 질문이 있는 세션 행은 `session-attn` + `?` + `data-question="true"` 로 강조한다.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import type { PiSession, WorktreeView } from '../../../shared/contract/index.ts';
import type { SessionTreeRow, SlotKind } from '../board/layout.ts';
import { clockOf, sessionRows } from '../board/layout.ts';
import {
  sessionSlotKinds,
  useApp,
  useDispatch,
  useGroups,
  useSelectedGroup,
  useSessions,
  useVisibleWorktrees,
} from '../state/hooks.ts';
import {
  attentionRank,
  groupAggregate,
  isExternalSession,
  pendingQuestionsOf,
  sessionSlots,
  type SlotState,
} from '../state/selectors.ts';
import { SESSION_STATE_LABEL } from '../state/session-labels.ts';
import { SlotBadges } from '../state/slot-badges.tsx';
import { DIALOG_EVENT, openDialog, openGroupDialog, openProjectDialog } from '../dialogs/DialogHost.tsx';
import { buildProjectTree, projectFlag, type ProjectTreeNode } from '../state/project-tree.ts';
import { selectedProjectId } from '../state/projects.ts';
import { HISTORY_SEARCH_ID, shouldOpenHistorySearch, type ShortcutTarget } from './shortcuts.ts';
import { ViewSwitch } from './ViewSwitch.tsx';

/** 워크트리 점 색은 소속 세션 상태 집계에서 나온다(mock/index.html:1065-1067). */
function worktreeDot(rows: SessionTreeRow[]): 'running' | 'failed' | 'done' {
  if (rows.some((row) => row.session.state === 'running')) return 'running';
  if (rows.some((row) => row.session.state === 'failed')) return 'failed';
  return 'done';
}

/** keydown 대상을 `shouldOpenHistorySearch` 가 받는 요약으로 바꾼다(DOM 이 필요해 순수 함수 밖에 둔다). */
function summarizeTarget(target: EventTarget | null): ShortcutTarget {
  if (!(target instanceof HTMLElement)) return { tag: '', isContentEditable: false, id: '', inputType: '' };
  return {
    tag: target.tagName.toLowerCase(),
    isContentEditable: target.isContentEditable,
    id: target.id,
    inputType: target instanceof HTMLInputElement ? target.type.toLowerCase() : '',
  };
}

/** 답을 기다리는 질문 수 배지(AI-04). 그룹·프로젝트 머리에 선택과 무관하게 붙는다. 0 이면 그리지 않는다. */
function QuestionBadge({ count }: { count: number }): ReactElement | null {
  if (count <= 0) return null;
  return (
    <span className="grp-q" data-question-count={count} title={`답을 기다리는 질문 ${String(count)}건`}>
      {`질문 ${String(count)}`}
    </span>
  );
}

/** 사이드바에 그리는 그룹 한 줄. 편집(⋯)은 그룹 정의가 있는 그룹만 한다. */
type SidebarGroup = { id: string; name: string; note: string; editable: boolean };

export function Sidebar(): ReactElement {
  const { harness, orca, selection } = useApp();
  const actions = useDispatch();
  const groups = useGroups();
  const activeGroup = useSelectedGroup();
  const worktrees = useVisibleWorktrees();
  const sessions = useSessions(activeGroup === null ? null : activeGroup.id);
  const [closed, setClosed] = useState<Record<string, boolean>>({});

  const pending = new Set(pendingQuestionsOf(harness, null).map((question) => question.sessionId));
  const aggregate = groupAggregate(harness, sessions);
  const hub = sessions.find((session) => session.isHub) ?? null;
  /** 수용기준 11: 그룹 워크트리 경로 목록. 외부 세션 행은 `외부` 라벨을 단다. */

  /** 어떤 워크트리에도 속하지 않는 세션(허브 제외). */
  const looseOf = (list: readonly WorktreeView[]): PiSession[] => {
    const placed = new Set(
      list.flatMap((worktree) => sessionRows(sessions, worktree.path).map((row) => row.session.id)),
    );
    return sessions.filter((session) => !session.isHub && !placed.has(session.id));
  };

  const renderWorktree = (worktree: WorktreeView): ReactElement => {
    const rows = sessionRows(sessions, worktree.path);
    const selected = selection.kind === 'worktree' && selection.worktreeId === worktree.id;
    const dot = worktreeDot(rows);
    return (
      <div className="wt-item" key={worktree.id}>
        {/* UX-08: 행에 실제 펼침·접힘이 없으므로 aria-expanded 를 두지 않는다(선택은 aria-current). */}
        <button
          className={selected ? 'wt-row is-sel' : 'wt-row'}
          type="button"
          aria-current={selected ? 'true' : undefined}
          onClick={() => {
            actions.select({ kind: 'worktree', worktreeId: worktree.id });
          }}
        >
          <span className={`d ${dot}`} />
          {/* 세션이 없는 워크트리는 집계 상태가 없다(worktreeDot 은 'done' 을 돌려준다) — 문구도 붙이지 않는다. */}
          {rows.length === 0 ? null : (
            <span className="visually-hidden">{SESSION_STATE_LABEL[dot]}</span>
          )}
          <span className="wt-name">
            {worktree.repo} · {worktree.branch}
          </span>
          {worktree.dirty ? <span className="wt-dirty">미커밋</span> : null}
          {/* UX-08: 장식 글자는 이름에 넣지 않는다(화면은 그대로). */}
          <span className="wt-chev" aria-hidden="true">
            ▾
          </span>
        </button>
        <button
          className="wt-del"
          type="button"
          title="워크트리 삭제"
          aria-label={`${worktree.repo} · ${worktree.branch} 워크트리 삭제`}
          onClick={() => {
            // 삭제는 반드시 확인 다이얼로그를 거친다(SPEC G2, graph-pi-ade 198).
            window.dispatchEvent(
              new CustomEvent(DIALOG_EVENT, { detail: { kind: 'worktree-delete', worktreeId: worktree.id } }),
            );
          }}
        >
          ×
        </button>
        <div className="wt-sess">
          {rows.length === 0 ? (
            <div className="wt-sess-empty">세션 없음</div>
          ) : (
            rows.map((row) => renderSession(row.session, row.guide, row.cross))
          )}
        </div>
      </div>
    );
  };

  const renderSession = (
    session: PiSession,
    guide: string,
    cross: PiSession | null,
  ): ReactElement => {
    const selected = selection.kind === 'session' && selection.sessionId === session.id;
    const waiting = pending.has(session.id);
    const states: SlotState[] = sessionSlots(harness, session.id);
    const attention = attentionRank(states) > 0;
    const kinds: SlotKind[] | null = sessionSlotKinds(session, harness);
    return (
      <button
        key={session.id}
        className={`wt-sess-row${selected ? ' is-sel' : ''}${attention ? ' session-attn' : ''}`}
        type="button"
        data-session={session.id}
        data-attention={attention ? 'true' : 'false'}
        data-question={waiting ? 'true' : 'false'}
        /* UX-08: 선택된 행만 aria-current 를 갖는다. 이 행에도 펼침·접힘은 없다. */
        aria-current={selected ? 'true' : undefined}
        onClick={() => {
          actions.select({ kind: 'session', sessionId: session.id });
        }}
      >
        {guide === '' ? null : <span className="sess-guide">{guide}</span>}
        <span className={`d ${session.state}`} />
        <span className="visually-hidden">{SESSION_STATE_LABEL[session.state]}</span>
        <span className="wt-sess-name">{session.title}</span>
        {isExternalSession(session, worktrees) ? (
          <span className="badge external muted">외부</span>
        ) : null}
        {session.isAudit ? <span className="audit-badge">AUDIT</span> : null}
        {cross === null ? null : (
          <span className="sess-parent-mark" title={`상위: ${cross.title}`}>
            ↖
          </span>
        )}
        {waiting ? (
          <>
            <span
              className="wt-sess-time"
              style={{ color: 'var(--amber)' }}
              title="질문 대기"
              data-question-mark="true"
              aria-hidden="true"
            >
              ?
            </span>
            {/* UX-08: `?` 기호·툴팁만으로는 상태가 전달되지 않아 숨김 텍스트를 함께 둔다. */}
            <span className="visually-hidden">질문 대기</span>
          </>
        ) : null}
        <span className="wt-sess-time">
          {session.pendingLaunch ? '시작 중' : clockOf(session.lastActivityAt)}
        </span>
        <SlotBadges slots={states} kinds={kinds} />
      </button>
    );
  };

  const status = useApp().status;
  const settings = useApp().settings;
  const projects = status?.projects ?? [];
  const pendingQuestions = status?.pendingQuestions ?? { byGroup: {}, byProject: {} };
  const summaries = status?.groups ?? [];
  const selectedProject = selectedProjectId(projects, settings.lastProjectId);
  const tree = buildProjectTree(projects, summaries);
  // 그룹 정의에 아직 없는(세션·하네스에서만 알게 된) 그룹은 `프로젝트 없음` 에 이름만 그린다. 편집은 정의가 있는 그룹만 한다.
  const derivedOnly = groups.filter((group) => !summaries.some((summary) => summary.id === group.id));
  const looseRows: SidebarGroup[] = [
    ...tree.loose.map((summary) => ({ id: summary.id, name: summary.name, note: summary.note, editable: true })),
    ...derivedOnly.map((group) => ({ id: group.id, name: group.name, note: group.note, editable: false })),
  ];

  const renderGroup = (group: SidebarGroup): ReactElement => {
    const isActive = activeGroup !== null && activeGroup.id === group.id;
    const isClosed = closed[group.id] === true;
    /* UX-08: 사이드바에서 aria-current 는 하나뿐이다. 그룹 자체를 선택했을 때만 이 머리에 준다. */
    const isGroupSelection = selection.kind === 'group' && selection.groupId === group.id;
    const groupWorktrees = isActive ? worktrees : [];
    const groupAttention = isActive && aggregate.problemCount > 0;
    return (
      <div
        key={group.id}
        className={`grp${isClosed ? ' is-closed' : ''}${isActive ? ' is-active' : ''}${group.editable ? ' has-edit' : ''}`}
        data-group={group.id}
        data-attention={groupAttention ? 'true' : 'false'}
      >
        <button
          className="grp-head"
          type="button"
          // UX-08: 이 버튼이 목록 펼침·접힘을 바꾼다. 실제 상태(.grp.is-closed)를 그대로 알린다.
          aria-expanded={isClosed ? 'false' : 'true'}
          aria-current={isGroupSelection ? 'true' : undefined}
          onClick={() => {
            // 세션을 보던 중에 활성 그룹 머리를 누르면 접기가 아니라 그룹(허브) 스코프로 돌아간다(수용기준 33).
            if (isActive && selection.kind !== 'group') {
              actions.select({ kind: 'group', groupId: group.id });
              return;
            }
            if (isActive) {
              setClosed((prev) => ({ ...prev, [group.id]: prev[group.id] !== true }));
              return;
            }
            /* UX-08: 비활성 그룹을 고르면 접혀 있던 목록도 함께 펼친다. 접힌 채로 두면
               aria-expanded 버튼을 눌렀는데 화면이 그대로인 상태가 된다. */
            setClosed((prev) => ({ ...prev, [group.id]: false }));
            actions.select({ kind: 'group', groupId: group.id });
          }}
        >
          {/* UX-08: `▾` 는 장식이다. 이름에 넣지 않는다(화면은 그대로). */}
          <span className="chev" aria-hidden="true">
            ▾
          </span>
          <span className="grp-name">{group.name}</span>
          <em>{group.note}</em>
          {isActive && hub !== null ? (
            <SlotBadges slots={aggregate.slots} kinds={sessionSlotKinds(hub, harness)} />
          ) : (
            <SlotBadges slots={[]} />
          )}
          <QuestionBadge count={pendingQuestions.byGroup[group.id] ?? 0} />
          {/* UX-08: 선택하지 않은 그룹은 워크트리 목록을 읽지 않고, Orca 미연결(reachable=false)
              이면 활성 그룹도 읽지 못한다. 모르는 수(0)는 그리지 않는다. */}
          {isActive && orca.reachable ? <b>{groupWorktrees.length}</b> : null}
        </button>
        {group.editable ? (
          // 머리 버튼 안에 버튼을 넣을 수 없어 형제로 둔다(위치는 CSS 가 머리 오른쪽 끝에 얹는다).
          <button
            className="grp-more grp-edit"
            type="button"
            title="그룹 편집"
            aria-label={`${group.name} 그룹 편집`}
            onClick={() => {
              openGroupDialog('group-edit', group.id);
            }}
          >
            ⋯
          </button>
        ) : null}
        <div className="grp-body">
          {groupWorktrees.length === 0 ? (
            <div className="wt-sess-empty">
              {isActive ? '워크트리 없음' : '그룹을 선택하면 워크트리를 읽습니다'}
            </div>
          ) : (
            <>
              {groupWorktrees.map(renderWorktree)}
              {looseOf(groupWorktrees).length === 0 ? null : (
                <div className="wt-item" key="loose">
                  {/* 수용기준 11: 워크트리에 속하지 않는 세션도 목록에 남는다(외부 라벨). */}
                  <div className="wt-row">
                    <span className="d done" />
                    <span className="wt-name">미분류</span>
                  </div>
                  <div className="wt-sess">
                    {looseOf(groupWorktrees).map((session) => renderSession(session, '', null))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  const renderProject = (node: ProjectTreeNode): ReactElement => {
    const { project } = node;
    const selected = project.id === selectedProject;
    const flag = projectFlag(project);
    return (
      <div className={`proj${selected ? ' is-active' : ''}`} key={project.id} data-proj={project.id}>
        {/* 선택은 aria-pressed: aria-current 는 사이드바에서 선택된 그룹·워크트리·세션 한 곳만 갖는다(UX-08). */}
        <button
          className="proj-head"
          type="button"
          data-proj={project.id}
          aria-pressed={selected}
          onClick={() => {
            actions.selectProject(project.id);
          }}
        >
          <span className="proj-name">{project.name}</span>
          {flag === null ? null : (
            <span className="proj-flag" role="img" title={flag.title} aria-label={flag.title}>
              !
            </span>
          )}
          <QuestionBadge count={pendingQuestions.byProject[project.id] ?? 0} />
          <b>{node.groups.length}</b>
        </button>
        <button
          className="grp-more proj-edit"
          type="button"
          title="프로젝트 편집"
          aria-label={`${project.name} 편집`}
          onClick={() => {
            openProjectDialog('project-edit', project.id);
          }}
        >
          ⋯
        </button>
        <div className="proj-body">
          {project.deleting === null ? null : (
            <button
              className="proj-retry"
              type="button"
              title={project.deleting.lastError ?? '삭제하는 중입니다.'}
              onClick={() => {
                openProjectDialog('project-delete', project.id);
              }}
            >
              삭제 실패 · 다시 시도
            </button>
          )}
          {node.groups.length === 0 ? (
            <div className="wt-sess-empty">그룹 없음</div>
          ) : (
            node.groups.map((summary) =>
              renderGroup({ id: summary.id, name: summary.name, note: summary.note, editable: true }),
            )
          )}
        </div>
      </div>
    );
  };

  /**
   * 히스토리 검색 입력을 연다(UX-07). `검색` 버튼과 `Ctrl K` 가 이 동작 하나를 같이 쓴다.
   * 입력은 히스토리 화면에만 있으므로 화면 전환을 동기 커밋(flushSync)한 뒤 같은 동작 안에서 찾아 포커스하고 내용을 전부 선택한다.
   * 이미 히스토리 화면이면 전환 없이 포커스·선택만 한다.
   */
  const openHistorySearch = (): void => {
    if (settings.view !== 'history') {
      flushSync(() => {
        actions.setView('history');
      });
    }
    const input = document.getElementById(HISTORY_SEARCH_ID);
    if (!(input instanceof HTMLInputElement)) return;
    input.focus();
    input.select();
  };

  const asideRef = useRef<HTMLElement>(null);
  const openHistorySearchRef = useRef(openHistorySearch);
  // 렌더 중에 ref 를 쓰지 않는다. 커밋 직후 최신 동작으로 바꾼다.
  useLayoutEffect(() => {
    openHistorySearchRef.current = openHistorySearch;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // 모달 다이얼로그가 열리면 DialogHost 가 사이드바에 inert 를 준다. 버튼을 누를 수 없을 때는 단축키도 하지 않는다.
      const aside = asideRef.current;
      if (aside === null || aside.closest('[inert]') !== null) return;
      // 글을 쓰는 중이거나 조합 중이면 열지 않는다: 화면이 바뀌면 작성 중인 글이 사라진다.
      if (!shouldOpenHistorySearch(event, summarizeTarget(event.target))) return;
      event.preventDefault();
      openHistorySearchRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return (
    <aside className="sidebar" ref={asideRef}>
      <button className="nav-search" type="button" aria-keyshortcuts="Control+K Meta+K" onClick={openHistorySearch}>
        <svg
          width={16}
          height={16}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinecap="round"
        >
          <title>세션 검색</title>
          <circle cx={11} cy={11} r={7} />
          <path d="m20 20-3.5-3.5" />
        </svg>
        검색
        <span className="kbd">
          <i>Ctrl</i>
          <i>K</i>
        </span>
      </button>

      {/* 목업 순서: 검색 → 내비 5개(개수 배지) → 프로젝트 트리 → 하단(mock/index.html:607-618). */}
      <ViewSwitch />

      <div className="side-sec">
        <div className="side-head">
          프로젝트<span>{projects.length}</span>
          <button
            className="side-add"
            id="project-new"
            type="button"
            title="새 프로젝트"
            aria-label="새 프로젝트"
            onClick={() => {
              openDialog('project-create');
            }}
          >
            +
          </button>
        </div>
        <div>
          {tree.projects.map(renderProject)}
          {looseRows.length === 0 ? null : (
            <div className="proj proj-none">
              <div className="proj-head static">
                <span className="proj-name">프로젝트 없음</span>
                <b>{looseRows.length}</b>
              </div>
              <div className="proj-body">{looseRows.map(renderGroup)}</div>
            </div>
          )}
          {projects.length === 0 && looseRows.length === 0 ? (
            <div className="wt-sess-empty">프로젝트가 없습니다</div>
          ) : null}
        </div>
      </div>

      <div className="side-foot">
        <label className="field">
          워크스페이스
          <select
            value={activeGroup === null ? '' : activeGroup.id}
            onChange={(event) => {
              const next = event.target.value;
              if (next !== '') actions.select({ kind: 'group', groupId: next });
            }}
          >
            {groups.length === 0 ? <option value="">그룹 없음</option> : null}
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </select>
        </label>
        <button
          className="btn ghost"
          type="button"
          onClick={() => {
            actions.refreshOrca();
          }}
        >
          Orca 새로고침
        </button>
        <p className="hint">
          {orca.reachable ? 'Orca 연결됨' : 'Orca 연결 없음'}
          {orca.stale ? ' · 지난 값' : ''}
          <br />
          세션은 로컬 Pi 세션 파일을 읽어 표시합니다.
        </p>
      </div>
    </aside>
  );
}
