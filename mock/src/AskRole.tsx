// D8 목업: 질문 카드 역할 헤더, 워크트리 없는 세션의 보드 표시, 삭제 대화상자 문구 검토.
import { useState } from 'react';
import { M } from './store';
import { QCard } from './ui';
import type { Question } from './types';

const qHub = M.questions.find((q) => q.id === 'q-hub-1')!;
const qImpl = M.questions.find((q) => q.id === 'q-impl-web')!;
const qRoom = M.questions.find((q) => q.id === 'q-room-1')!;

const qPlanner: Question = {
  id: 'ar-plan', scope: 'group', sessionId: 's-plan-onboard', header: '가입 흐름 범위',
  from: '온보딩 명세', text: '가입 완료 뒤 첫 프로젝트까지 몇 단계로 안내할까요?', options: ['1단계', '3단계'],
};
const qArchitect: Question = {
  id: 'ar-arch', scope: 'group', sessionId: 's-arch-sample', header: '가입 상태 스키마',
  from: '온보딩 설계', text: '가입 상태 저장에 새 스키마를 추가할까요?', options: ['새 스키마', '기존 확장'],
};
const qUnknown: Question = {
  id: 'ar-unknown', scope: 'group', sessionId: 's-missing', header: '알 수 없는 세션의 질문',
  from: '외부 세션', text: '세션 역할을 찾지 못한 질문입니다.', options: ['확인', '보류'],
};

function PreviewCard({ q, askerLabel }: { q: Question; askerLabel?: string | null }) {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <>
      <QCard q={q} askerLabel={askerLabel} onPick={setPicked} />
      {picked && <div className="ar-picked">{`선택: ${picked}`}</div>}
    </>
  );
}

function HeaderPanel() {
  return (
    <div className="ar-panel">
      <div className="s2-note">
        제안 형식(Q2-a): <span className="mono">{'? {역할} 질문 · {질문 제목}'}</span> — 현재 ‘에이전트’ 자리에 질문한 세션의 역할을 넣습니다.
        역할을 찾지 못하면 <span className="mono">에이전트</span>로 남습니다.
      </div>

      <h3 className="s2-h">역할별 카드</h3>
      <div className="ar-role-grid">
        <div><div className="ar-cap">봇</div><PreviewCard q={qRoom} /></div>
        <div><div className="ar-cap">허브</div><PreviewCard q={qHub} /></div>
        <div><div className="ar-cap">기획자</div><PreviewCard q={qPlanner} /></div>
        <div><div className="ar-cap">설계자 <span className="s2-cand">목업 라벨</span></div><PreviewCard q={qArchitect} askerLabel="설계자" /></div>
        <div><div className="ar-cap">구현자</div><PreviewCard q={qImpl} /></div>
        <div><div className="ar-cap">미확인 역할</div><PreviewCard q={qUnknown} /></div>
      </div>
      <div className="s2-hint">설계자 세션은 아직 목업 데이터에 없어 라벨을 직접 지정했습니다. 실제 카드에서는 세션 역할을 찾아 같은 방식으로 표시합니다.</div>

      <h3 className="s2-h">세 화면 적용 미리보기</h3>
      <div className="ar-screens">
        <div className="ar-screen" data-ar-screen="chat">
          <div className="ar-screen-title">채팅 인라인</div>
          <div className="ar-chat-head"><b>온보딩 화면</b><span className="dim">구현자 · 고객-온보딩</span></div>
          <div className="ar-logline">09:55 답변 · 가입 완료 뒤 어디로 보낼지 정해 주세요.</div>
          <PreviewCard q={qImpl} />
        </div>
        <div className="ar-screen" data-ar-screen="inspector">
          <div className="ar-screen-title">인스펙터 패널</div>
          <div className="ar-insp-head"><b>세션 상세</b><span className="dim">기획자 · 온보딩 명세</span></div>
          <PreviewCard q={qPlanner} />
        </div>
        <div className="ar-screen" data-ar-screen="room">
          <div className="ar-screen-title">프로젝트 방</div>
          <div className="ar-room-line"><span className="ar-time">09:40</span><b>Bot</b> : @사용자 결제-개선 그룹도 같은 모델로 만들까요?</div>
          <PreviewCard q={qRoom} />
        </div>
      </div>
    </div>
  );
}

function BoardNode({ title, roleLabel, note }: { title: string; roleLabel: string; note: string }) {
  return (
    <div className="node">
      <b>{title}</b>{' '}<span className="badge">{roleLabel}</span>
      <small>{note}</small>
    </div>
  );
}

function WorktreeCols() {
  return (
    <>
      <div className="col">
        <div className="wtcard"><div className="wt-title">web · main <span className="badge">루트</span></div></div>
        <BoardNode title="그룹 Audit" roleLabel="감사자" note="완료" />
      </div>
      <div className="col">
        <div className="wtcard"><div className="wt-title">api · feature/onboard-api</div></div>
        <BoardNode title="온보딩 API" roleLabel="구현자" note="실행 중" />
        <BoardNode title="온보딩 API 리뷰" roleLabel="리뷰어" note="대기" />
      </div>
      <div className="col">
        <div className="wtcard"><div className="wt-title">web · feature/onboard-web <span className="wt-dirty">미커밋</span></div></div>
        <BoardNode title="온보딩 화면" roleLabel="구현자" note="질문 대기" />
      </div>
    </>
  );
}

function BoardPanel() {
  return (
    <div className="ar-panel">
      <div className="s2-note">
        현재 보드는 워크트리에 속한 세션만 그려서, 워크트리 없이 그룹 폴더에서 일하는 기획자·설계자가 <b>어디에도 보이지 않습니다</b>.
        두 표시 위치를 비교합니다 (Q3 · 결정 필요).
      </div>

      <div className="ar-opts">
        <section>
          <div className="ar-opt-head">안 A · 질의자 열을 ‘작업공간 없음’ 열로 바꿔 함께 담기 <span className="s2-cand">Q3 후보</span></div>
          <div className="ar-opt-note">기존 질의자 열의 이름을 바꾸고, 워크트리가 없는 기획자·설계자·질의자를 한 열에 모읍니다.</div>
          <div className="ar-board" data-ar-board="column">
            <div className="hub"><b>고객-온보딩/허브</b> <span className="badge">허브 · 그룹 폴더</span></div>
            <div className="cols">
              <WorktreeCols />
              <div className="col">
                <div className="wtcard"><div className="wt-title">작업공간 없음</div><div className="ar-cap">기존 “질의자” 열 이름 변경</div></div>
                <BoardNode title="온보딩 명세" roleLabel="기획자" note="그룹 폴더 · 워크트리 없음" />
                <BoardNode title="온보딩 설계" roleLabel="설계자" note="그룹 폴더 · 워크트리 없음" />
                <BoardNode title="Nimbus 결제 질의" roleLabel="질의자" note="그룹 폴더 · 워크트리 없음" />
              </div>
            </div>
          </div>
        </section>

        <section>
          <div className="ar-opt-head">안 B · 허브 카드 아래 줄에 칩으로 표시 <span className="s2-cand">Q3 후보</span></div>
          <div className="ar-opt-note">질의자 열은 그대로 두고, 기획자·설계자를 허브 카드 바로 아래 줄에 칩으로 붙입니다.</div>
          <div className="ar-board" data-ar-board="hub-chips">
            <div className="hub"><b>고객-온보딩/허브</b> <span className="badge">허브 · 그룹 폴더</span></div>
            <div className="ar-hubrow">
              <span className="ar-chip">기획자 · 온보딩 명세</span>
              <span className="ar-chip">설계자 · 온보딩 설계</span>
            </div>
            <div className="cols">
              <WorktreeCols />
              <div className="col">
                <div className="wtcard"><div className="wt-title">질의자</div><div className="ar-cap">현행 열 이름 유지</div></div>
                <BoardNode title="Nimbus 결제 질의" roleLabel="질의자" note="그룹 폴더 · 워크트리 없음" />
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function DeletePanel() {
  return (
    <div className="ar-panel ar-del">
      <div className="s2-note">
        이번 범위에는 새 세션 삭제 확인 대화상자가 없습니다(만들지 않음). 그룹·프로젝트 삭제 대화상자의 기존 문구 중
        무워크트리 기획자·설계자 세션 때문에 달라져야 하는 곳만 검토했습니다.
      </div>
      <div className="ar-unchanged">
        <b>변경 없음</b> — 기획자·설계자 세션은 기존 문구의 “세션”과 “세션 기록”에 그대로 포함되므로 바꿀 곳이 없습니다.
      </div>

      <h3 className="s2-h">그룹 삭제 대화상자 (현행)</h3>
      <div className="ar-dialog">
        <div className="ar-dialog-title">그룹 삭제</div>
        <p><b>고객-온보딩</b> 그룹을 삭제할까요?</p>
        <p>이 그룹의 워크트리 3개가 함께 삭제됩니다. 세션과 질의자 세션 기록은 로컬에 남습니다.</p>
        <div className="ar-pills"><span className="pill">질의자 1개</span></div>
        <div className="s2-hint">무워크트리 기획자·설계자 세션의 기록도 “세션과 질의자 세션 기록”에 포함되어 로컬에 남습니다.</div>
      </div>

      <h3 className="s2-h">프로젝트 삭제 대화상자 (현행)</h3>
      <div className="ar-dialog">
        <div className="ar-dialog-title">프로젝트 삭제</div>
        <p><b>Nimbus</b> 프로젝트를 삭제할까요?</p>
        <p>그룹 2개와 워크트리 4개가 함께 삭제되고 봇·허브·질의자·세션이 끝납니다.</p>
        <div className="ar-pills"><span className="pill">그룹 2개</span><span className="pill">워크트리 4개</span><span className="pill">질의자 1개</span><span className="pill">실행 중 세션 4개</span></div>
        <p className="s2-hint">삭제를 누르면 봇·허브·질의자·세션을 먼저 멈추고 목록을 다시 확인합니다.</p>
        <div className="s2-hint">기획자·설계자는 “세션”에 포함되고, 실행 중이면 “실행 중 세션”에 포함됩니다.</div>
      </div>
    </div>
  );
}

const TABS: { id: string; label: string; render: () => React.ReactElement }[] = [
  { id: 'header', label: '① 질문 카드 헤더', render: () => <HeaderPanel /> },
  { id: 'board', label: '② 작업공간 없음 표시', render: () => <BoardPanel /> },
  { id: 'delete', label: '③ 삭제 문구 검토', render: () => <DeletePanel /> },
];

export function AskRole() {
  const [tab, setTab] = useState('header');
  const cur = TABS.find((t) => t.id === tab) ?? TABS[0];
  return (
    <div className="s2-mock">
      <div className="ro-note">
        D8 목업입니다. 탭을 골라 질문 카드 역할 헤더, 보드의 ‘작업공간 없음’ 표시, 삭제 대화상자 문구를 확인합니다.
        승인 전에는 이 목업의 동작을 실제 코드에 옮기지 않습니다.
      </div>
      <div className="copy-tabs" role="tablist" aria-label="질문 카드 목업 선택">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} data-ask-tab={t.id}
            className={`copy-tab${tab === t.id ? ' is-active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="copy-detail" role="tabpanel" aria-label={cur.label}>
        {cur.render()}
      </div>
    </div>
  );
}
