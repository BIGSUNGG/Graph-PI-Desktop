// llm-wiki-v2 목업: 모델 다운로드 배너, 미반영 삭제 경고, Merge 흐름, 역할별 모델 병합자 행.
import { useState } from 'react';
import { Btn } from './ui';

type Tab = 'banner' | 'delete' | 'merge' | 'roles';

const TABS: [Tab, string][] = [
  ['banner', '검색 모델 배너'],
  ['delete', '그룹 삭제'],
  ['merge', 'Merge 흐름'],
  ['roles', '역할별 모델'],
];

const ROLES = ['봇', '허브', '기획자', '설계자', '구현자', '시니어 구현자', '리뷰어', '지식 관리자', '병합자', '질의자', '감사자'];

function Banner() {
  const row = (label: string, text: string, tone: string, close: boolean) => (
    <div className="card" style={{ marginBottom: 10 }}>
      <div className="muted">{label}</div>
      <div className={`banner ${tone}`} style={{ marginTop: 6, border: '1px solid var(--line)', borderRadius: 8 }} role="status">
        <span>{text}</span>
        {close && <button type="button" className="btn sm ghost sp">닫기</button>}
      </div>
    </div>
  );
  return (
    <div>
      <p className="ro-note">다운로드 시작 때 한 번 알리고, 같은 배너에서 진행률을 보여 준다. 성공하면 배너를 닫는다.</p>
      {row('첫 알림 (한 번)', '검색 모델을 내려받습니다: Snowflake/snowflake-arctic-embed-m-v2.0 · 약 120MB · Apache-2.0 · 출처 Hugging Face(huggingface.co)', 'warn', false)}
      {row('진행 중', '검색 모델 내려받는 중 45/120 MB', 'warn', false)}
      {row('실패 / 오프라인', '검색 모델을 받지 못했습니다. 키워드 검색만 씁니다. 다음에 다시 시도합니다.', 'err', true)}
      {row('성공', '배너를 닫는다. 다음부터는 ready.json 이 있어 알림을 다시 보이지 않는다.', '', false)}
      <div className="muted">크기·라이선스 값은 <code>MODEL_SPEC</code> 에서 오며 목업 값은 예시다. 오프라인은 같은 실패 문구로 키워드 검색만 쓴다. [문구 미정] 없음.</div>
    </div>
  );
}

function Delete() {
  return (
    <div>
      <div className="card" style={{ marginBottom: 10 }}>
        <div className="muted">미반영 그룹 삭제 확인 (기존 그룹 삭제 대화상자에 경고만 추가)</div>
        <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, marginTop: 8 }}>
          <b>그룹 삭제</b>
          <p style={{ margin: '8px 0' }}>그룹 <b>로그인</b>을 지울까요? 워크트리 2개와 세션 3개가 닫힙니다.</p>
          <div className="banner warn" role="alert" style={{ borderRadius: 8 }}>
            <span>이 그룹의 위키는 아직 Root 위키에 반영되지 않았습니다. 삭제하면 그룹 위키도 함께 지워집니다.</span>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <Btn label="취소" size="sm" />
            <Btn label="삭제" size="sm" variant="destructive" />
          </div>
        </div>
        <div className="muted" style={{ marginTop: 6 }}>경고 문구는 설계 §4.5.5 제안값이다. [문구 미정] — 목업 검토로 확정.</div>
      </div>
      <div className="card">
        <div className="muted">반영 완료 뒤 삭제 질문 (Merge 허브가 <code>ask</code> 로 묻는다)</div>
        <div style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, marginTop: 8 }}>
          <b>Merge 허브 · 질문</b>
          <p style={{ margin: '8px 0' }}>[문구 미정] <b>로그인</b> 그룹과 <b>병합-로그인</b> 그룹을 지울까요? 반영된 그룹 위키도 함께 지워집니다.</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <Btn label="지우기" size="sm" />
            <Btn label="나중에" size="sm" />
          </div>
        </div>
        <div className="muted" style={{ marginTop: 6 }}>승인하면 Merge 허브가 봇에게 <code>삭제 승인됨: 로그인, 병합-로그인</code> 을 보내고 봇이 <code>remove-group</code> 을 대상 → Merge 순서로 부른다. 거절하면 아무것도 하지 않는다.</div>
      </div>
    </div>
  );
}

const MERGE_STEPS = [
  '사용자가 봇에게 병합 요청',
  'Merge 그룹·허브 생성',
  '병합자 만들어 병합·충돌 해결',
  '검증·메인 반영·Root 반영',
  '삭제 질문·승인·remove-group',
];

function Merge() {
  const [step, setStep] = useState(0);
  const hasMerge = step >= 1;
  const hasMerger = step >= 2;
  const merged = step >= 3;
  const reflected = step >= 4;
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
        <span className="muted">{`단계 ${step + 1}/5 · ${MERGE_STEPS[step]}`}</span>
        <Btn label="이전" size="sm" disabled={step === 0} onClick={() => setStep(step - 1)} />
        <Btn label="다음 단계" size="sm" variant="primary" disabled={step === 4} onClick={() => setStep(step + 1)} />
      </div>
      <div className="split" style={{ minHeight: 300 }}>
        <div className="panel">
          <div className="muted" style={{ marginBottom: 6 }}>사이드바</div>
          {!reflected && (
            <>
              <div className="sess-row"><b>로그인</b></div>
              <div className="sess-row" style={{ paddingLeft: 14 }}>허브</div>
              <div className="sess-row" style={{ paddingLeft: 28 }}>구현자</div>
              <div className="sess-row" style={{ paddingLeft: 28 }}>리뷰어</div>
              <div className="sess-row" style={{ paddingLeft: 28 }}>지식 관리자</div>
            </>
          )}
          {hasMerge && !reflected && (
            <>
              <div className="sess-row" style={{ marginTop: 8 }}><b>병합-로그인</b></div>
              <div className="sess-row" style={{ paddingLeft: 14 }}>허브</div>
              {hasMerger && <div className="sess-row" style={{ paddingLeft: 14 }}>병합자 · backend</div>}
              {hasMerger && <div className="sess-row" style={{ paddingLeft: 14 }}>병합자 · frontend</div>}
            </>
          )}
          {reflected && <div className="empty-note">두 그룹이 삭제되었습니다.</div>}
        </div>
        <div className="panel">
          <div className="muted" style={{ marginBottom: 6 }}>전체 방</div>
          <div className="card" style={{ marginBottom: 6 }}>사용자 : @Bot 로그인 기능을 main 에 병합해</div>
          {step >= 1 && <div className="card" style={{ marginBottom: 6 }}>Bot : @사용자 병합-로그인 그룹을 만들었습니다. (create-group --preset merge --target 로그인)</div>}
          {step >= 2 && <div className="card" style={{ marginBottom: 6 }}>병합-로그인/허브 : @병합자 main 을 병합하고 충돌을 해결한 뒤 검증하고 보고해.</div>}
          {step >= 3 && <div className="card" style={{ marginBottom: 6 }}>병합자 · backend : @병합-로그인/허브 충돌 2건 해결, npm test 통과, 병합 커밋 9f2c1ab</div>}
          {step >= 4 && <div className="card" style={{ marginBottom: 6 }}>Bot/지식관리자 : @병합-로그인/허브 반영 완료: 로그인</div>}
          {step >= 4 && <div className="card" style={{ marginBottom: 6 }}>병합-로그인/허브 : @사용자 [문구 미정] 로그인 그룹과 병합-로그인 그룹을 지울까요? 반영된 그룹 위키도 함께 지워집니다. → 승인</div>}
          {step >= 4 && <div className="card" style={{ marginBottom: 6 }}>병합-로그인/허브 : @Bot 삭제 승인됨: 로그인, 병합-로그인</div>}
          {step >= 4 && <div className="card">Bot : @사용자 remove-group 으로 로그인, 병합-로그인 그룹을 지웠습니다.</div>}
        </div>
      </div>
      <div className="card" style={{ marginTop: 10 }}>
        <div className="muted">CLI 출력 (제안 문구)</div>
        <pre className="mono" style={{ margin: '6px 0', whiteSpace: 'pre-wrap' }}>{step === 0
          ? '$ graph-pi-harness command --project p-nimbus --action create-group --value 로그인 --preset feature ...'
          : `$ graph-pi-harness command --project p-nimbus --action create-group --value 병합-로그인 --preset merge --target 로그인
created: 병합-로그인 (preset merge, target 로그인)

$ graph-pi-harness command --group <병합-로그인> --action create-session --role merger --repo backend
${hasMerger ? 'created: 병합자 · backend' : '(병합자 생성 전)'}

$ graph-pi-harness wiki status --pending
${reflected ? '없음' : '로그인  merged 2026-12-15 10:02'}

${merged ? 'STATUS.md: | 로그인 | ' + (reflected ? '반영됨 | 2026-12-15 10:04' : '병합됨·반영 대기 | —') + ' |' : ''}`}</pre>
      </div>
      <div className="muted" style={{ marginTop: 6 }}>[문구 미정] — Merge 프리셋 desc·placeholder, 삭제 질문 문구, CLI·STATUS.md 표기. 설계 §4.5.5 대로 삭제 질문은 Merge 허브가 <code>ask</code> 로 하고 승인 뒤 봇에게 알린다.</div>
    </div>
  );
}

function Roles() {
  return (
    <div>
      <p className="ro-note">앱 설정 역할별 모델 표. <code>병합자</code> 행이 <code>지식 관리자</code> 다음에 생긴다.</p>
      <div className="card">
        {ROLES.map((r) => (
          <div key={r} className="muted" style={{ display: 'flex', gap: 10, padding: '4px 0', fontWeight: r === '병합자' ? 700 : 400 }}>
            <span style={{ width: 110 }}>{r}</span>
            <span style={{ flex: 1, border: '1px solid var(--line)', borderRadius: 6, padding: '2px 8px' }}>pi 기본값</span>
            <span style={{ flex: 1, border: '1px solid var(--line)', borderRadius: 6, padding: '2px 8px' }}>—</span>
          </div>
        ))}
      </div>
      <div className="muted" style={{ marginTop: 6 }}>저장은 기존 설정 대화상자 그대로. 병합자 슬롯이 비면 pi 기본 모델을 쓴다.</div>
    </div>
  );
}

export function WikiV2() {
  const [tab, setTab] = useState<Tab>('banner');
  return (
    <div id="wiki-v2">
      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        {TABS.map(([id, label]) => (
          <button type="button" key={id} className={`btn sm${tab === id ? ' primary' : ' ghost'}`} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {tab === 'banner' && <Banner />}
      {tab === 'delete' && <Delete />}
      {tab === 'merge' && <Merge />}
      {tab === 'roles' && <Roles />}
    </div>
  );
}
