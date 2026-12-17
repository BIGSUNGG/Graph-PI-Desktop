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

type MockState = 'running' | 'idle' | 'waiting' | 'done';
type CardCand = 'wt' | 'session' | 'role';
type PosCand = 'left' | 'right' | 'mixed';

type WtSession = { title: string; state: MockState; meta: string };
type WtCol = { id: string; short: string; repo: string; branch: string; dirty: boolean; sessions: WtSession[] };
type RoleCardData = { id: string; role: string; title: string; state: MockState };
type BoardCol =
  | ({ kind: 'wt' } & WtCol)
  | ({ kind: 'role' } & RoleCardData);

const STATE_FILL: Record<MockState, string> = {
  running: 'var(--good)', idle: 'var(--panel-2)', waiting: 'var(--wait)', done: 'var(--accent)',
};
const STATE_STROKE: Record<MockState, string> = {
  running: 'var(--good)', idle: 'var(--dim)', waiting: 'var(--wait)', done: 'var(--accent)',
};

const ROLE_CARDS: RoleCardData[] = [
  { id: 'role-plan', role: '기획자', title: '온보딩 명세', state: 'idle' },
  { id: 'role-arch', role: '설계자', title: '온보딩 설계', state: 'running' },
];

const WT_COLS: WtCol[] = [
  { id: 'wt-root', short: 'web·main', repo: 'web', branch: 'main', dirty: false,
    sessions: [{ title: '그룹 Audit', state: 'done', meta: 'haiku-5-5 · 09:30 · 92k' }] },
  { id: 'wt-api', short: 'api·feature', repo: 'api', branch: 'feature/onboard-api', dirty: false,
    sessions: [
      { title: '온보딩 API', state: 'running', meta: 'deepseek-v4.1-flash · 09:15 · 211k' },
      { title: '온보딩 API 리뷰', state: 'idle', meta: 'haiku-5-5 · 09:40 · 38k' },
    ] },
  { id: 'wt-web', short: 'web·feature', repo: 'web', branch: 'feature/onboard-web', dirty: true,
    sessions: [{ title: '온보딩 화면', state: 'waiting', meta: 'deepseek-v4.1-flash · 09:22 · 146k' }] },
];

const CARD_CANDS: { id: CardCand; label: string; note: string }[] = [
  { id: 'wt', label: '후보 1 · 워크트리 카드 구조', note: '윗줄 역할(작게) · 굵은 줄 세션 제목 · 오른쪽 ‘그룹 폴더’.' },
  { id: 'session', label: '후보 2 · 세션 카드 구조', note: '상태 점 + 굵은 줄 세션 제목 · 아랫줄 역할 · 그룹 폴더.' },
  { id: 'role', label: '후보 3 · 역할 강조', note: '윗줄 세션 제목(작게) · 굵은 줄 역할 · 오른쪽 ‘그룹 폴더’.' },
];

const POS_CANDS: { id: PosCand; label: string; note: string }[] = [
  { id: 'left', label: '후보 1 · 워크트리 왼쪽 끝', note: '맨 앞에 눈에 띄지만 기존 워크트리 카드 순서가 뒤로 밀립니다.' },
  { id: 'right', label: '후보 2 · 워크트리 오른쪽 끝', note: '워크트리 순서를 유지하고 질의자 열 앞에 둡니다.' },
  { id: 'mixed', label: '후보 3 · 루트 다음·자식 사이에 섞기', note: '루트 워크트리 뒤에서 시작 시각 순으로 역할 카드와 자식 워크트리 카드를 섞습니다.' },
];

function orderedCols(pos: PosCand): BoardCol[] {
  const wts: BoardCol[] = WT_COLS.map((w) => ({ kind: 'wt', ...w }));
  const roles: BoardCol[] = ROLE_CARDS.map((r) => ({ kind: 'role', ...r }));
  if (pos === 'left') return [...roles, ...wts];
  if (pos === 'right') return [...wts, ...roles];
  // 후보 3: 루트(web main, 08:40) 뒤에 기획자 08:44 · 설계자 08:52 · api 09:15 · web 09:22 순.
  return [wts[0], roles[0], roles[1], wts[1], wts[2]];
}

const BW = 1030;
const BPAD = 16;
const BCOL_W = 164;
const BCOL_GAP = 12;
const BHEAD = 46;
const BROW_H = 36;
const BHUB_Y = 16;
const BHUB_H = 52;
const BCOL_TOP = 132;
const BQ_W = 118;
const BQ_GAP = 10;
const BHUB_W = BW - BPAD * 2 - (BQ_W + BQ_GAP);
const BQ_X = BPAD + BHUB_W + BQ_GAP;
const BHUB_BOTTOM = BHUB_Y + BHUB_H;
const BBUS_Y = BHUB_BOTTOM + 16;
const BHUB_CX = BPAD + BHUB_W / 2;

function colHeight(c: BoardCol): number {
  return c.kind === 'role' ? 64 : Math.max(BHEAD + c.sessions.length * BROW_H + 8, 88);
}

function roleCardSvg(c: RoleCardData, x: number, y: number, cand: CardCand) {
  const w = BCOL_W;
  const h = 64;
  return (
    <g key={c.id} data-ar-board-role={c.role}>
      <rect x={x} y={y} width={w} height={h} rx={10} style={{ fill: 'var(--panel)', stroke: 'var(--line-strong)' }} />
      {cand === 'wt' && (
        <>
          <text x={x + 12} y={y + 20} fontSize={10} style={{ fill: 'var(--dim)' }}>{c.role}</text>
          <text x={x + 12} y={y + 38} fontSize={12} fontWeight={600} style={{ fill: 'var(--text)' }}>{c.title}</text>
          <text x={x + w - 12} y={y + 20} fontSize={8.5} textAnchor="end" style={{ fill: 'var(--dim)' }}>그룹 폴더</text>
        </>
      )}
      {cand === 'session' && (
        <>
          <circle cx={x + 17} cy={y + 22} r={4} style={{ fill: STATE_FILL[c.state], stroke: STATE_STROKE[c.state] }} />
          <text x={x + 28} y={y + 26} fontSize={11.5} fontWeight={600} style={{ fill: 'var(--text)' }}>{c.title}</text>
          <text x={x + 12} y={y + 46} fontSize={9.5} style={{ fill: 'var(--dim)' }}>{`${c.role} · 그룹 폴더`}</text>
        </>
      )}
      {cand === 'role' && (
        <>
          <text x={x + 12} y={y + 20} fontSize={10} style={{ fill: 'var(--dim)' }}>{c.title}</text>
          <text x={x + 12} y={y + 38} fontSize={12} fontWeight={600} style={{ fill: 'var(--text)' }}>{c.role}</text>
          <text x={x + w - 12} y={y + 20} fontSize={8.5} textAnchor="end" style={{ fill: 'var(--dim)' }}>그룹 폴더</text>
        </>
      )}
    </g>
  );
}

function BoardSvg({ card, pos }: { card: CardCand; pos: PosCand }) {
  const cols = orderedCols(pos);
  const hubSessions = ['running', 'done', 'idle', 'waiting'] as MockState[];
  return (
    <svg className="ar-board-svg" width={BW} height={BCOL_TOP + 146} viewBox={`0 0 ${BW} ${BCOL_TOP + 146}`} role="img"
      aria-label="무워크트리 기획자·설계자 세션을 워크트리 카드와 같은 모양으로 보여 주는 보드 목업"
      data-ar-board="cards" data-ar-board-cand={card} data-ar-board-pos={pos}>
      <defs>
        <marker id="ar-arr" viewBox="0 0 8 8" refX={7} refY={4} markerWidth={6} markerHeight={6} orient="auto">
          <path d="M0 0 L8 4 L0 8 z" style={{ fill: 'var(--line-strong)' }} />
        </marker>
      </defs>

      {cols.map((c, i) => {
        const x = BPAD + i * (BCOL_W + BCOL_GAP);
        const anchorY = c.kind === 'role' ? BCOL_TOP + 32 : BCOL_TOP + (c.sessions.length ? BHEAD + 18 : 26);
        const laneX = x - 7;
        return (
          <path key={`e-${c.id}`} d={`M ${BHUB_CX} ${BHUB_BOTTOM} L ${BHUB_CX} ${BBUS_Y} L ${laneX} ${BBUS_Y} L ${laneX} ${anchorY} L ${x - 6} ${anchorY}`}
            fill="none" style={{ stroke: 'var(--line-strong)' }} strokeWidth={1.2} markerEnd="url(#ar-arr)" />
        );
      })}

      <g data-ar-board-hub="true">
        <rect x={BPAD} y={BHUB_Y} width={BHUB_W} height={BHUB_H} rx={10} style={{ fill: 'var(--panel)', stroke: 'var(--line-strong)' }} />
        <circle cx={BPAD + 18} cy={BHUB_Y + 20} r={4} style={{ fill: 'var(--wait)', stroke: 'var(--wait)' }} />
        <text x={BPAD + 30} y={BHUB_Y + 24} fontSize={12} fontWeight={600} style={{ fill: 'var(--text)' }}>고객-온보딩/허브</text>
        <text x={BPAD + BHUB_W - 14} y={BHUB_Y + 24} fontSize={9.5} textAnchor="end" style={{ fill: 'var(--dim)' }}>3 레포 관리</text>
        <text x={BPAD + 18} y={BHUB_Y + 42} fontSize={9.5} style={{ fill: 'var(--dim)' }}>claude-sonnet-4.5 · 08:40 · 182k</text>
        {hubSessions.map((s, i) => (
          <circle key={s} cx={BPAD + BHUB_W - 44 + i * 8} cy={BHUB_Y + 39} r={3} style={{ fill: STATE_FILL[s], stroke: STATE_STROKE[s] }} />
        ))}
      </g>

      {cols.map((c, i) => {
        const x = BPAD + i * (BCOL_W + BCOL_GAP);
        if (c.kind === 'role') return roleCardSvg(c, x, BCOL_TOP, card);
        const y = BCOL_TOP;
        return (
          <g key={c.id} data-ar-board-wt={c.id}>
            <rect x={x} y={y} width={BCOL_W} height={colHeight(c)} rx={10} style={{ fill: 'var(--panel)', stroke: 'var(--line-strong)' }} />
            {c.dirty && <circle cx={x + BCOL_W - 9} cy={y + 12} r={2.5} style={{ fill: 'var(--wait)' }} />}
            <text x={x + 12} y={y + 17} fontSize={10} style={{ fill: 'var(--dim)' }}>{c.repo}</text>
            <text x={x + 12} y={y + 33} fontSize={11} fontWeight={600} style={{ fill: 'var(--text)' }}>{c.branch}</text>
            <text x={x + BCOL_W - 12} y={y + 33} fontSize={8.5} textAnchor="end" style={{ fill: 'var(--dim)' }}>
              {`${c.sessions.length} 세션${c.dirty ? ' · 미커밋' : ''}`}
            </text>
            {c.sessions.map((s, j) => {
              const ry = y + BHEAD + j * BROW_H;
              return (
                <g key={s.title}>
                  <rect x={x + 6} y={ry} width={BCOL_W - 12} height={34} rx={7} style={{ fill: 'var(--card)', stroke: 'var(--line)' }} />
                  <circle cx={x + 20} cy={ry + 17} r={4} style={{ fill: STATE_FILL[s.state], stroke: STATE_STROKE[s.state] }} />
                  <text x={x + 31} y={ry + 14.5} fontSize={10.5} style={{ fill: 'var(--text)' }}>{s.title}</text>
                  <text x={x + 31} y={ry + 26.5} fontSize={8.5} style={{ fill: 'var(--dim)' }}>{s.meta}</text>
                </g>
              );
            })}
          </g>
        );
      })}

      <g data-ar-board-querier="true">
        <rect x={BQ_X} y={BPAD} width={BQ_W} height={58} rx={10} style={{ fill: 'var(--panel)', stroke: 'var(--line)' }} />
        <text x={BQ_X + 10} y={BPAD + 15} fontSize={9} style={{ fill: 'var(--dim)' }}>질의 (워크트리 없음)</text>
        <rect x={BQ_X + 6} y={BPAD + 22} width={BQ_W - 12} height={30} rx={7} style={{ fill: 'var(--card)', stroke: 'var(--line)' }} />
        <circle cx={BQ_X + 15} cy={BPAD + 37} r={4} style={{ fill: 'var(--accent)', stroke: 'var(--accent)' }} />
        <text x={BQ_X + 24} y={BPAD + 34} fontSize={8.5} style={{ fill: 'var(--text)' }}>Nimbus 결제 질의</text>
        <text x={BQ_X + 24} y={BPAD + 45} fontSize={8} style={{ fill: 'var(--dim)' }}>완료</text>
      </g>
    </svg>
  );
}

function CardCandPreview({ cand }: { cand: CardCand }) {
  return (
    <div className={`ar-mini-card ar-mini-${cand}`} aria-hidden="true">
      {cand === 'wt' && (
        <>
          <div className="ar-mini-top"><span>기획자</span><em>그룹 폴더</em></div>
          <div className="ar-mini-main">온보딩 명세</div>
        </>
      )}
      {cand === 'session' && (
        <>
          <div className="ar-mini-main"><i className="dot idle" />온보딩 명세</div>
          <div className="ar-mini-sub">기획자 · 그룹 폴더</div>
        </>
      )}
      {cand === 'role' && (
        <>
          <div className="ar-mini-top"><span>온보딩 명세</span><em>그룹 폴더</em></div>
          <div className="ar-mini-main">기획자</div>
        </>
      )}
    </div>
  );
}

function PosPreview({ pos }: { pos: PosCand }) {
  return (
    <div className="ar-pos-cols" aria-hidden="true">
      {orderedCols(pos).map((c) => (
        <span key={c.id} className={`ar-pos-col${c.kind === 'role' ? ' is-role' : ''}`}>
          {c.kind === 'role' ? c.role : c.short}
        </span>
      ))}
    </div>
  );
}

function SidebarMock() {
  return (
    <div className="ar-side" data-ar-sidebar="cards">
      <div className="proj">
        <div className="row"><span className="proj-name">Nimbus</span><span className="meta">그룹 3</span></div>
        <div className="grp">
          <div className="row"><span>고객-온보딩</span></div>
          <div className="sess-row" style={{ paddingLeft: 20 }}><span className="dot running" /><span>허브</span></div>
          <div className="row wt"><span>web · main</span></div>
          <div className="sess-row" style={{ paddingLeft: 34 }}><span className="dot done" /><span>그룹 Audit</span></div>
          <div className="row wt"><span>api · feature/onboard-api</span></div>
          <div className="sess-row" style={{ paddingLeft: 34 }}><span className="dot running" /><span>온보딩 API</span></div>
          <div className="sess-row" style={{ paddingLeft: 48 }}><span className="dot idle" /><span>온보딩 API 리뷰</span></div>
          <div className="row wt"><span>web · feature/onboard-web</span><span className="wt-dirty">미커밋</span></div>
          <div className="sess-row" style={{ paddingLeft: 34 }}><span className="dot waiting" /><span>온보딩 화면</span></div>
          <div className="row wt ar-side-role" data-ar-side-role="기획자"><span className="dot idle" /><span>기획자 · 온보딩 명세</span></div>
          <div className="row wt ar-side-role" data-ar-side-role="설계자"><span className="dot running" /><span>설계자 · 온보딩 설계</span></div>
          <div className="row wt"><span>질의 (워크트리 없음)</span></div>
          <div className="sess-row" style={{ paddingLeft: 34 }}><span className="dot done" /><span>Nimbus 결제 질의</span></div>
        </div>
      </div>
    </div>
  );
}

function BoardPanel() {
  const [card, setCard] = useState<CardCand>('wt');
  const [pos, setPos] = useState<PosCand>('right');
  const cardLabel = CARD_CANDS.find((c) => c.id === card)?.label ?? '';
  const posLabel = POS_CANDS.find((p) => p.id === pos)?.label ?? '';
  return (
    <div className="ar-panel">
      <div className="s2-note">
        사용자 결정: 워크트리 없이 그룹 폴더에서 일하는 기획자·설계자 세션을 허브 아래 칩이 아니라 <b>보드·사이드바 모두 세션마다 별도 카드/줄</b>로 보여 주고
        허브 카드와 선으로 잇습니다. 아래에서 <b>카드 제목·부제</b>와 <b>워크트리 카드 사이의 위치</b> 후보를 나란히 비교합니다 —<b>사용자 확인 필요</b>.
      </div>

      <section>
        <div className="ar-opt-head">새 안 · 보드 <span className="s2-cand">예시 조합</span></div>
        <div className="ar-opt-note">
          예시 조합: {cardLabel} · {posLabel}. 아래 후보를 누르면 이 미리보기만 바뀝니다(확정 전).
        </div>
        <div className="ar-board">
          <BoardSvg card={card} pos={pos} />
        </div>
      </section>

      <section>
        <div className="ar-opt-head">카드 제목·부제 후보 <span className="s2-cand">사용자 확인 필요</span></div>
        <div className="ar-opt-note">기획자 카드는 ‘온보딩 명세’, 설계자 카드는 ‘온보딩 설계’ 예시입니다. 어느 후보를 쓸지는 확인 전입니다.</div>
        <div className="ar-cand-grid" role="group" aria-label="카드 제목·부제 후보">
          {CARD_CANDS.map((c) => (
            <button key={c.id} type="button" className={`ar-cand${card === c.id ? ' is-active' : ''}`}
              aria-pressed={card === c.id} data-ar-card-cand={c.id} onClick={() => setCard(c.id)}>
              <span className="ar-cand-label">{c.label}</span>
              <CardCandPreview cand={c.id} />
              <span className="ar-cand-note">{c.note}</span>
            </button>
          ))}
        </div>
      </section>

      <section>
        <div className="ar-opt-head">카드 위치 후보 <span className="s2-cand">사용자 확인 필요</span></div>
        <div className="ar-opt-note">질의자 열은 지금처럼 오른쪽에 두고, 기획자·설계자 카드를 워크트리 카드들 사이 어디에 둘지 비교합니다.</div>
        <div className="ar-pos-grid" role="group" aria-label="카드 위치 후보">
          {POS_CANDS.map((p) => (
            <button key={p.id} type="button" className={`ar-pos${pos === p.id ? ' is-active' : ''}`}
              aria-pressed={pos === p.id} data-ar-pos-cand={p.id} onClick={() => setPos(p.id)}>
              <span className="ar-pos-label">{p.label}</span>
              <PosPreview pos={p.id} />
              <span className="ar-pos-note">{p.note}</span>
            </button>
          ))}
        </div>
      </section>

      <section>
        <div className="ar-opt-head">새 안 · 사이드바 <span className="s2-cand">예시</span></div>
        <div className="ar-opt-note">
          워크트리 없는 기획자·설계자를 ‘그룹 폴더 (워크트리 없음)’ 묶음 아래가 아니라, 워크트리 항목과 같은 위치에 세션마다 한 줄씩 둡니다(행 문구는 ‘역할 · 세션 제목’ 예시).
        </div>
        <div className="ar-side-wrap">
          <SidebarMock />
        </div>
      </section>

      <section>
        <div className="ar-opt-head">폐기된 이전 안</div>
        <div className="ar-deprecated" data-ar-deprecated="true">
          <div className="ar-dep-row">
            <span className="ar-dep-badge">폐기</span>
            <span><b>안 A · 질의자 열을 ‘작업공간 없음’ 열로 바꿔 함께 담기</b> — 워크트리 없는 세션을 한 열에 모으는 방식.</span>
          </div>
          <div className="ar-dep-row">
            <span className="ar-dep-badge">폐기</span>
            <span><b>안 B · 허브 카드 아래 줄에 칩으로 표시</b> — 현재 구현(A4)이었으나 사용자 결정으로 폐기.</span>
          </div>
        </div>
      </section>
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
  { id: 'board', label: '② 무워크트리 세션 카드', render: () => <BoardPanel /> },
  { id: 'delete', label: '③ 삭제 문구 검토', render: () => <DeletePanel /> },
];

export function AskRole() {
  const [tab, setTab] = useState('header');
  const cur = TABS.find((t) => t.id === tab) ?? TABS[0];
  return (
    <div className="s2-mock">
      <div className="ro-note">
        D8 목업입니다. 탭을 골라 질문 카드 역할 헤더, 보드·사이드바의 무워크트리 세션 카드, 삭제 대화상자 문구를 확인합니다.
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
