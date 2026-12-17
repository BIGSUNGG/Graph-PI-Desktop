/**
 * 사이드바: 프로젝트 → 그룹 → 워크트리 → 세션 계보(결정 9). 모든 그룹은 프로젝트 아래에 그린다. 목업 `renderSidebar` 구조를 따른다.
 * 그룹 목록은 파생값이다(state/hooks.ts 주석 참조). 프로젝트·그룹의 만들기·편집·삭제는 대화상자(DialogHost)가 한다.
 *
 * 수용기준 13: 세션 행·그룹 행에 Goal·List·Loop·Audit 4슬롯 배지를 항상 그리고,
 *               문제가 있는 슬롯은 `data-attention="true"` 로 강조한다.
 * 수용기준 22: pending 질문이 있는 세션 행은 `session-attn` + `?` + `data-question="true"` 로 강조한다.
 */
import { IconButton, Selector } from '@astryxdesign/core';
import { useEffect, useState, type ReactElement } from 'react';
import type { PiSession, WorktreeView } from '../../../shared/contract/index.ts';
import { SESSION_ROLE_LABELS } from '../../../shared/contract/index.ts';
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
import { cx } from '../styles/cx.ts';
import { sidebarStyles as s } from './sidebar.stylex.ts';
import { ViewSwitch } from './ViewSwitch.tsx';
import { atoms } from '../styles/atoms.stylex.ts';

/** 워크트리 점 색은 소속 세션 상태 집계에서 나온다(mock/index.html:1065-1067). */
function worktreeDot(rows: SessionTreeRow[]): 'running' | 'failed' | 'done' {
  if (rows.some((row) => row.session.state === 'running')) return 'running';
  if (rows.some((row) => row.session.state === 'failed')) return 'failed';
  return 'done';
}

/** 답을 기다리는 질문 수 배지(AI-04). 그룹·프로젝트 머리에 선택과 무관하게 붙는다. 0 이면 그리지 않는다. */
export function QuestionBadge({ count }: { count: number }): ReactElement | null {
  if (count <= 0) return null;
  return (
    <span className="grp-q" data-question-count={count} title={`답을 기다리는 질문 ${String(count)}건`}>
      {`질문 ${String(count)}`}
    </span>
  );
}

/** 사이드바에 그리는 그룹 한 줄. */
type SidebarGroup = { id: string; name: string; note: string };

export function Sidebar(): ReactElement {
  const { harness, selection } = useApp();
  const actions = useDispatch();
  const groups = useGroups();
  const activeGroup = useSelectedGroup();
  const worktrees = useVisibleWorktrees();
  const sessions = useSessions(activeGroup === null ? null : activeGroup.id);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [hoveredWt, setHoveredWt] = useState<string | null>(null);
  const [closedQueriers, setClosedQueriers] = useState<Record<string, boolean>>({});
  const projectSessions = useApp().projectSessions;
  // 봇 세션이 없는 프로젝트는 질의자를 만들 수 없으니 읽지 않는다. id 문자열로 줄여 3초 푸시마다 다시 스캔하지 않게 한다.
  const botProjectKey = (useApp().status?.projects ?? [])
    .filter((project) => project.botSessionId !== null)
    .map((project) => project.id)
    .join(',');
  useEffect(() => {
    for (const id of botProjectKey === '' ? [] : botProjectKey.split(',')) actions.loadProjectSessions(id);
  }, [botProjectKey, actions]);

  const pending = new Set(pendingQuestionsOf(harness, null).map((question) => question.sessionId));
  const aggregate = groupAggregate(harness, sessions);
  const hub = sessions.find((session) => session.isHub) ?? null;
  /** 워크트리가 없는 질의자 세션. 워크트리 행과 따로 '질의 (워크트리 없음)' 묶음으로 보여준다. */
  const queriers = sessions.filter((session) => session.role === 'querier');
  /** 수용기준 11: 그룹 워크트리 경로 목록. 외부 세션 행은 `외부` 라벨을 단다. */

  /** 어떤 워크트리에도 속하지 않는 세션(허브 제외). */
  const looseOf = (list: readonly WorktreeView[]): PiSession[] => {
    const placed = new Set(
      list.flatMap((worktree) => sessionRows(sessions, worktree.path).map((row) => row.session.id)),
    );
    return sessions.filter(
      (session) =>
        !session.isHub &&
        session.role !== 'querier' &&
        session.role !== 'planner' &&
        session.role !== 'architect' &&
        !placed.has(session.id),
    );
  };

  const renderWorktree = (worktree: WorktreeView): ReactElement => {
    const rows = sessionRows(sessions, worktree.path);
    const selected = selection.kind === 'worktree' && selection.worktreeId === worktree.id;
    const dot = worktreeDot(rows);
    return (
      <div
        className={cx('wt-item', s.worktreeItem)}
        key={worktree.id}
        onMouseEnter={() => { setHoveredWt(worktree.id); }}
        onMouseLeave={() => { setHoveredWt((current) => (current === worktree.id ? null : current)); }}
      >
        {/* UX-08: 행에 실제 펼침·접힘이 없으므로 aria-expanded 를 두지 않는다(선택은 aria-current). */}
        <button
          className={cx(selected ? 'wt-row is-sel' : 'wt-row', s.worktreeRow, selected && s.worktreeRowSelected)}
          type="button"
          aria-current={selected ? 'true' : undefined}
          onClick={() => {
            actions.select({ kind: 'worktree', worktreeId: worktree.id });
          }}
        >
          <span className={cx(`d ${dot}`, s.worktreeDot, dot === 'running' && s.dotRunning, dot === 'done' && s.dotDone, dot === 'failed' && s.dotFailed)} />
          {/* 세션이 없는 워크트리는 집계 상태가 없다(worktreeDot 은 'done' 을 돌려준다) — 문구도 붙이지 않는다. */}
          {rows.length === 0 ? null : (
            <span className={cx('visually-hidden', atoms.visuallyHidden)}>{SESSION_STATE_LABEL[dot]}</span>
          )}
          <span className={cx('wt-name', s.worktreeName)}>
            {worktree.repo} · {worktree.branch}
          </span>
          {worktree.dirty ? <span className={cx('wt-dirty', s.worktreeDirty)}>미커밋</span> : null}
          {/* UX-08: 장식 글자는 이름에 넣지 않는다(화면은 그대로). */}
          <span className={cx('wt-chev', s.worktreeChevron)} aria-hidden="true">
            ▾
          </span>
        </button>
        <IconButton
          className="wt-del"
          xstyle={[s.deleteButton, hoveredWt === worktree.id ? s.deleteButtonShown : s.deleteButtonHidden]}
          label={`${worktree.repo} · ${worktree.branch} 워크트리 삭제`}
          icon={<span aria-hidden="true">×</span>}
          variant="ghost"
          size="sm"

          onClick={() => {
            // 삭제는 반드시 확인 다이얼로그를 거친다(SPEC G2, graph-pi-ade 198).
            window.dispatchEvent(
              new CustomEvent(DIALOG_EVENT, { detail: { kind: 'worktree-delete', worktreeId: worktree.id } }),
            );
          }}
        />
        <div className={cx('wt-sess', s.sessions)}>
          {rows.length === 0 ? (
            <div className={cx('wt-sess-empty', s.sessionEmpty)}>세션 없음</div>
          ) : (
            rows.map((row) => renderSession(row.session, row.guide, row.cross))
          )}
        </div>
      </div>
    );
  };

  /** 워크트리 없이 그룹 폴더에서 일하는 기획자·설계자 한 줄. 워크트리 항목 자리에 선다. */
  const renderRoleRow = (session: PiSession): ReactElement => {
    const selected = selection.kind === 'session' && selection.sessionId === session.id;
    const waiting = pending.has(session.id);
    const states: SlotState[] = sessionSlots(harness, session.id);
    const attention = attentionRank(states) > 0;
    const kinds: SlotKind[] | null = sessionSlotKinds(session, harness);
    const roleLabel = SESSION_ROLE_LABELS[session.role === 'architect' ? 'architect' : 'planner'];
    return (
      <div className={cx('wt-item role-item', s.worktreeItem)} key={`role-${session.id}`}>
        <button
          className={cx(
            `wt-row role-row${attention ? ' session-attn' : ''}`,
            s.worktreeRow,
            selected && s.worktreeRowSelected,
            attention && s.sessionAttn,
          )}
          type="button"
          data-session={session.id}
          data-attention={attention ? 'true' : 'false'}
          data-question={waiting ? 'true' : 'false'}
          aria-current={selected ? 'true' : undefined}
          onClick={() => {
            actions.select({ kind: 'session', sessionId: session.id });
          }}
        >
          <span className={cx(`d ${session.state}`, s.worktreeDot, session.state === 'running' && s.dotRunning, session.state === 'done' && s.dotDone, session.state === 'failed' && s.dotFailed)} />
          <span className={cx('visually-hidden', atoms.visuallyHidden)}>{SESSION_STATE_LABEL[session.state]}</span>
          <span className={cx('wt-name', s.worktreeName)}>{`${roleLabel} · ${session.title}`}</span>
          {waiting ? (
            <>
              <span
                className={cx('wt-sess-time', s.sessionTime, s.sessionTimeQuestion)}
                title="질문 대기"
                data-question-mark="true"
                aria-hidden="true"
              >
                ?
              </span>
              <span className={cx('visually-hidden', atoms.visuallyHidden)}>질문 대기</span>
            </>
          ) : null}
          <SlotBadges slots={states} kinds={kinds} />
        </button>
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
        className={cx(
          `wt-sess-row${selected ? ' is-sel' : ''}${attention ? ' session-attn' : ''}`,
          s.sessionRow,
          attention && s.sessionAttn,
          selected && s.sessionRowSelected,
        )}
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
        {guide === '' ? null : <span className={cx('sess-guide', s.sessionGuide)}>{guide}</span>}
        <span className={cx(`d ${session.state}`, s.sessionDot, session.state === 'running' && s.dotRunning, session.state === 'done' && s.dotDone, session.state === 'failed' && s.dotFailed)} />
        <span className={cx('visually-hidden', atoms.visuallyHidden)}>{SESSION_STATE_LABEL[session.state]}</span>
        <span className={cx('wt-sess-name', s.sessionName)}>{session.title}</span>
        {isExternalSession(session, worktrees) ? (
          <span className="badge external muted">외부</span>
        ) : null}
        {session.isAudit ? <span className={cx('audit-badge', s.auditBadge)}>AUDIT</span> : null}
        {session.role === 'querier' ? <span className="badge querier">질의자</span> : null}
        {cross === null ? null : (
          <span className={cx('sess-parent-mark', s.parentMark)} title={`상위: ${cross.title}`}>
            ↖
          </span>
        )}
        {waiting ? (
          <>
            <span
              className={cx('wt-sess-time', s.sessionTime, s.sessionTimeQuestion)}
              title="질문 대기"
              data-question-mark="true"
              aria-hidden="true"
            >
              ?
            </span>
            {/* UX-08: `?` 기호·툴팁만으로는 상태가 전달되지 않아 숨김 텍스트를 함께 둔다. */}
            <span className={cx('visually-hidden', atoms.visuallyHidden)}>질문 대기</span>
          </>
        ) : null}
        <span className={cx('wt-sess-time', s.sessionTime)}>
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
  // 그룹 정의(`groups.json`)가 없이 세션·하네스 기록으로만 아는 그룹은 그리지 않는다(SPEC-bots `시작 시 자동 삭제`).

  const renderGroup = (group: SidebarGroup): ReactElement => {
    const isActive = activeGroup !== null && activeGroup.id === group.id;
    const isClosed = closed[group.id] === true;
    /* UX-08: 사이드바에서 aria-current 는 하나뿐이다. 그룹 자체를 선택했을 때만 이 머리에 준다. */
    const isGroupSelection = selection.kind === 'group' && selection.groupId === group.id;
    const groupWorktrees = isActive ? worktrees : [];
    const groupAttention = isActive && aggregate.problemCount > 0;
    /** 워크트리 없이 그룹 폴더에서 일하는 기획자·설계자. 보드의 역할 카드와 같은 세션이다. */
    const placedInWorktrees = new Set(
      groupWorktrees.flatMap((worktree) => sessionRows(sessions, worktree.path).map((row) => row.session.id)),
    );
    const groupRoleSessions = sessions.filter(
      (session) =>
        (session.role === 'planner' || session.role === 'architect') && !placedInWorktrees.has(session.id),
    );
    return (
      <div
        key={group.id}
        className={cx(`grp${isClosed ? ' is-closed' : ''}${isActive ? ' is-active' : ''} has-edit`, s.group)}
        data-group={group.id}
        data-attention={groupAttention ? 'true' : 'false'}
      >
        <button
          className={cx('grp-head', s.groupHead, isActive && s.groupHeadActive)}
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
          <span className={cx('chev', s.chevron, isClosed && s.chevronClosed)} aria-hidden="true">
            ▾
          </span>
          <span className={cx('grp-name', s.groupName)}>{group.name}</span>
          <em className={cx('', s.groupNote)}>{group.note}</em>
          {isActive && hub !== null ? (
            <SlotBadges slots={aggregate.slots} kinds={sessionSlotKinds(hub, harness)} />
          ) : (
            <SlotBadges slots={[]} />
          )}
          <QuestionBadge count={pendingQuestions.byGroup[group.id] ?? 0} />
          {/* UX-08: 선택하지 않은 그룹은 워크트리 목록을 읽지 않는다. 모르는 수(0)는 그리지 않는다. */}
          {isActive ? <b className={cx('', s.groupCount)}>{groupWorktrees.length}</b> : null}
        </button>
        {/* 머리 버튼 안에 버튼을 넣을 수 없어 형제로 둔다(위치는 CSS 가 머리 오른쪽 끝에 얹는다). */}
        <IconButton
          className="grp-more grp-edit"
          xstyle={s.editButton}
          label={`${group.name} 그룹 편집`}
          icon={<span aria-hidden="true">⋯</span>}
          variant="ghost"
          size="sm"

          onClick={() => {
            openGroupDialog('group-edit', group.id);
          }}
        />
        <div className={cx('grp-body', s.groupBody, isClosed && s.hidden)}>
          {groupWorktrees.length === 0 ? (
            groupRoleSessions.length === 0 ? (
              <div className={cx('wt-sess-empty', s.sessionEmpty)}>
                {isActive ? '워크트리 없음' : '그룹을 선택하면 워크트리를 읽습니다'}
              </div>
            ) : null
          ) : (
            <>
              {groupWorktrees.map(renderWorktree)}
              {looseOf(groupWorktrees).length === 0 ? null : (
                <div className={cx('wt-item', s.worktreeItem)} key="loose">
                  {/* 수용기준 11: 워크트리에 속하지 않는 세션도 목록에 남는다(외부 라벨). */}
                  <div className={cx('wt-row', s.worktreeRow)}>
                    <span className={cx('d done', s.worktreeDot, s.dotDone)} />
                    <span className={cx('wt-name', s.worktreeName)}>미분류</span>
                  </div>
                  <div className={cx('wt-sess', s.sessions)}>
                    {looseOf(groupWorktrees).map((session) => renderSession(session, '', null))}
                  </div>
                </div>
              )}
            </>
          )}
          {groupRoleSessions.map(renderRoleRow)}
          {queriers.length === 0 ? null : (
            <div className={cx('wt-item q-bundle', s.worktreeItem)} key="queriers">
              <button
                className={cx('wt-row', s.worktreeRow)}
                type="button"
                aria-expanded={closedQueriers[group.id] !== true}
                onClick={() => {
                  setClosedQueriers((current) => ({ ...current, [group.id]: current[group.id] !== true }));
                }}
              >
                <span className={cx('wt-chev', s.worktreeChevron)} aria-hidden="true">
                  {closedQueriers[group.id] === true ? '▸' : '▾'}
                </span>
                <span className={cx('wt-name', s.worktreeName)}>질의 (워크트리 없음)</span>
                <b className={cx('', s.groupCount)}>{queriers.length}</b>
              </button>
              {closedQueriers[group.id] === true ? null : (
                <div className={cx('wt-sess', s.sessions)}>
                  {queriers.map((session) => renderSession(session, '', null))}
                </div>
              )}
            </div>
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
      <div className={cx('proj', s.project)} key={project.id} data-proj={project.id}>
        {/* 선택은 aria-pressed: aria-current 는 사이드바에서 선택된 그룹·워크트리·세션 한 곳만 갖는다(UX-08). */}
        <button
          className={cx('proj-head', s.projectHead, selected && s.projectHeadActive)}
          type="button"
          data-proj={project.id}
          aria-pressed={selected}
          onClick={() => {
            actions.selectProject(project.id);
          }}
        >
          <span className={cx('proj-name', s.projectName)}>{project.name}</span>
          {flag === null ? null : (
            <span className={cx('proj-flag', s.projectFlag)} role="img" title={flag.title} aria-label={flag.title}>
              !
            </span>
          )}
          <QuestionBadge count={pendingQuestions.byProject[project.id] ?? 0} />
          <b className={cx('', s.projectCount)}>{node.groups.length}</b>
        </button>
        <IconButton
          className="grp-more proj-edit"
          xstyle={s.editButton}
          label={`${project.name} 편집`}
          icon={<span aria-hidden="true">⋯</span>}
          variant="ghost"
          size="sm"

          onClick={() => {
            openProjectDialog('project-edit', project.id);
          }}
        />
        <div className={cx('proj-body', s.projectBody)}>
          {project.deleting === null ? null : (
            <button
              className={cx('proj-retry', s.projectRetry)}
              type="button"
              title={project.deleting.lastError ?? '삭제하는 중입니다.'}
              onClick={() => {
                openProjectDialog('project-delete', project.id);
              }}
            >
              삭제 실패 · 다시 시도
            </button>
          )}
          {(projectSessions[project.id] ?? []).length === 0 ? null : (
            <div className={cx('wt-item q-bundle', s.worktreeItem)} key="queriers" data-project-queriers={project.id}>
              <button
                className={cx('wt-row', s.worktreeRow)}
                type="button"
                aria-expanded={closedQueriers[project.id] !== true}
                onClick={() => {
                  setClosedQueriers((current) => ({ ...current, [project.id]: current[project.id] !== true }));
                }}
              >
                <span className={cx('wt-chev', s.worktreeChevron)} aria-hidden="true">
                  {closedQueriers[project.id] === true ? '▸' : '▾'}
                </span>
                <span className={cx('wt-name', s.worktreeName)}>질의</span>
                <b className={cx('', s.groupCount)}>{(projectSessions[project.id] ?? []).length}</b>
              </button>
              {closedQueriers[project.id] === true ? null : (
                <div className={cx('wt-sess', s.sessions)}>
                  {(projectSessions[project.id] ?? []).map((session) => renderSession(session, '', null))}
                </div>
              )}
            </div>
          )}
          {node.groups.length === 0 ? (
            <div className={cx('wt-sess-empty', s.sessionEmpty)}>그룹 없음</div>
          ) : (
            node.groups.map((summary) => renderGroup({ id: summary.id, name: summary.name, note: summary.note }))
          )}
        </div>
      </div>
    );
  };

  return (
    <aside className={cx('sidebar', s.sidebar)}>
      {/* 목업 순서: 내비(개수 배지) → 프로젝트 트리 → 하단(mock/index.html:607-618). */}
      <ViewSwitch />

      <div className={cx('side-sec', s.sideSec)}>
        <div className={cx('side-head', s.sideHead)}>
          프로젝트<span className={cx('', s.sideHeadCount)}>{projects.length}</span>
          <IconButton
            className="side-add"
            id="project-new"
            label="새 프로젝트"
            icon={<span aria-hidden="true">+</span>}
            variant="ghost"
            size="sm"

            onClick={() => {
              openDialog('project-create');
            }}
          />
        </div>
        <div>
          {tree.projects.map(renderProject)}
          {projects.length === 0 ? <div className="wt-sess-empty">프로젝트가 없습니다</div> : null}
        </div>
      </div>

      <div className={cx('side-foot', s.sideFoot)}>
        <div className={cx('field', atoms.field)}>
          <Selector
            label="워크스페이스"
            size="sm"
            width="100%"
            value={activeGroup === null ? '' : activeGroup.id}
            onChange={(next) => {
              if (next !== null && next !== '') actions.select({ kind: 'group', groupId: next });
            }}
            options={
              groups.length === 0
                ? [{ value: '', label: '그룹 없음' }]
                : groups.map((group) => ({ value: group.id, label: group.name }))
            }
          />
        </div>
        <p className={cx('hint', atoms.hint)}>
          세션은 로컬 Pi 세션 파일을 읽어 표시합니다.
        </p>
      </div>
    </aside>
  );
}
