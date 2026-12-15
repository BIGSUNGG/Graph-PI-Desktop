// M14: 외부 도구 정리 문구를 뺀 삭제·세션 대화상자 문구 표. 탭으로 전환하고 대화상자를 연다.
import { useState } from 'react';
import { Btn } from './ui';
import { M, groupsOf, openDialog, useStore, wtsOf } from './store';
import { LAUNCH_ERR } from './LaunchError';

type Row = { id: string; dialog: string; prev: string; next: string; open: () => void };

function rows(): Row[] {
  const gs = groupsOf('p-nimbus');
  const g = gs[0];
  const wts = M.worktrees.filter((w) => gs.some((x) => x.id === w.groupId));
  const gw = wtsOf(g.id).filter((w) => !w.root);
  const wt = gw[0] ?? wts[0];
  return [
    {
      id: 'project-delete', dialog: '프로젝트 삭제',
      prev: `그룹 ${gs.length}개와 워크트리 ${wts.length}개가 외부 도구에서 함께 삭제되고 봇·허브·질의자·세션이 끝납니다.`,
      next: `그룹 ${gs.length}개와 워크트리 ${wts.length}개가 함께 삭제되고 봇·허브·질의자·세션이 끝납니다.`,
      open: () => openDialog({ kind: 'project-delete', id: 'p-nimbus' }),
    },
    {
      id: 'group-delete', dialog: '그룹 삭제',
      prev: `이 그룹의 워크트리 ${gw.length}개가 외부 도구에서 함께 삭제됩니다. 세션과 질의자 세션 기록은 로컬에 남습니다.`,
      next: `이 그룹의 워크트리 ${gw.length}개가 함께 삭제됩니다. 세션과 질의자 세션 기록은 로컬에 남습니다.`,
      open: () => openDialog({ kind: 'group-delete', id: g.id }),
    },
    {
      id: 'worktree-delete', dialog: '워크트리 삭제',
      prev: '외부 도구 목록에서도 삭제됩니다. 세션 기록은 로컬에 남습니다.',
      next: '세션 기록은 로컬에 남습니다.',
      open: () => openDialog({ kind: 'worktree-delete', id: wt?.id ?? wts[0]?.id ?? '' }),
    },
    {
      id: 'session', dialog: '세션 시작',
      prev: '외부 도구 연결 없음 · 세션을 시작할 수 없습니다.',
      next: LAUNCH_ERR,
      open: () => openDialog({ kind: 'session' }),
    },
  ];
}

export function CopyTable() {
  useStore();
  const [tab, setTab] = useState('project-delete');
  const list = rows();
  const cur = list.find((r) => r.id === tab) ?? list[0];
  return (
    <div className="copy-table">
      <div className="copy-tabs" role="tablist" aria-label="변경 문구 대화상자">
        {list.map((r) => (
          <button key={r.id} type="button" role="tab" aria-selected={tab === r.id} data-copy-tab={r.id}
            className={`copy-tab${tab === r.id ? ' is-active' : ''}`} onClick={() => setTab(r.id)}>
            {r.dialog}
          </button>
        ))}
      </div>
      <div className="copy-detail" role="tabpanel" aria-label={cur.dialog}>
        <h3 style={{ margin: '0 0 8px', fontSize: 13.5 }}>{cur.dialog}</h3>
        <div className="copy-row">
          <div className="copy-label">이전 문구</div>
          <div className="copy-old" data-copy-old>{cur.prev}</div>
        </div>
        <div className="copy-row">
          <div className="copy-label">새 문구</div>
          <div className="copy-new" data-copy-new>{cur.next}</div>
        </div>
        <Btn label="대화상자 열기" variant="primary" onClick={cur.open} />
      </div>
      <table className="copy-list">
        <thead><tr><th>대화상자</th><th>이전 문구</th><th>새 문구</th></tr></thead>
        <tbody>
          {list.map((r) => (
            <tr key={r.id} data-copy-row={r.id}>
              <td>{r.dialog}</td>
              <td>{r.prev}</td>
              <td>{r.next}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="dim" style={{ fontSize: 11 }}>이전 문구의 "외부 도구"는 앱 밖에서 함께 쓰던 외부 도구를 이름 없이 적은 것이다.</div>
    </div>
  );
}
