// S2·S3 목업 M7~M13: 로그인, 검증 명령, 로그인 경고, 역할별 리소스, 터미널 탭, 닫기·트레이, 자동 이어하기.
import { useState } from 'react';
import { M, ui, useStore, openDialog, setCloseAction } from './store';
import { Btn } from './ui';
import type { CloseAction } from './store';

// ---------- 공용: 로그인 ----------
type LoginMethod = 'api_key' | 'oauth';
export type Provider = { id: string; name: string; methods: LoginMethod[]; loggedIn: boolean; account?: string; method?: string };

const INITIAL_PROVIDERS: Provider[] = [
  { id: 'anthropic', name: 'Anthropic', methods: ['api_key', 'oauth'], loggedIn: true, account: '••••9f2c', method: 'API 키' },
  { id: 'openai', name: 'OpenAI', methods: ['api_key', 'oauth'], loggedIn: true, account: '••••4a1b', method: 'OAuth' },
  { id: 'opencode-go', name: 'OpenCode Go', methods: ['api_key'], loggedIn: false },
  { id: 'openai-codex', name: 'OpenAI Codex', methods: ['oauth'], loggedIn: false },
];

type LoginModal =
  | { kind: 'api'; pid: string }
  | { kind: 'oauth'; pid: string; mode: 'browser' | 'device' }
  | { kind: 'logout'; pid: string }
  | null;

export function LoginPanel() {
  const [providers, setProviders] = useState<Provider[]>(() => INITIAL_PROVIDERS.map((p) => ({ ...p })));
  const [query, setQuery] = useState('');
  const [modal, setModal] = useState<LoginModal>(null);
  const [key, setKey] = useState('');
  const [oauthOpened, setOauthOpened] = useState(false);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState('');

  const pid = (id: string) => providers.find((p) => p.id === id);
  const patch = (id: string, up: Partial<Provider>) => setProviders((ps) => ps.map((p) => (p.id === id ? { ...p, ...up } : p)));
  const close = () => { setModal(null); setKey(''); setOauthOpened(false); setCopied(false); };
  const finishOAuth = (id: string) => { patch(id, { loggedIn: true, account: '••••oauth', method: 'OAuth' }); setNote(`${pid(id)?.name}에 로그인했습니다.`); close(); };
  const saveKey = (id: string) => {
    if (!key.trim()) { setNote('API 키를 입력하세요.'); return; }
    patch(id, { loggedIn: true, account: '••••' + key.trim().slice(-4), method: 'API 키' });
    setNote(`${pid(id)?.name}에 로그인했습니다.`);
    close();
  };
  const logout = (id: string) => {
    patch(id, { loggedIn: false, account: undefined, method: undefined });
    setNote(`${pid(id)?.name}에서 로그아웃했습니다.`);
    close();
  };
  const addable = INITIAL_PROVIDERS.filter((p) => !providers.some((x) => x.id === p.id) && p.name.toLowerCase().includes(query.trim().toLowerCase()));
  const loggedIn = providers.filter((p) => p.loggedIn).length;
  const mprov = modal ? providers.find((p) => p.id === modal.pid) : undefined;

  return (
    <div className="s2-panel" data-mock="m7-login">
      <div className="s2-stack">
        <div className="s2-row">
          <div>
            <h3 className="s2-h">로그인된 제공자</h3>
            <div className="dim" style={{ fontSize: 11 }}>로그인한 제공자 {loggedIn}개 · 로그인 목록에는 로그인된 제공자만 표시됩니다.</div>
          </div>
          <div className="s2-add">
            <input className="s2-input" type="search" aria-label="다른 제공자 추가 검색" placeholder="다른 제공자 추가 검색" value={query} onChange={(e) => setQuery(e.target.value)} />
            {query.trim() !== '' && (
              <div className="s2-suggest" role="listbox" aria-label="제공자 검색 결과">
                {addable.length === 0 && <div className="dim" style={{ fontSize: 11, padding: 6 }}>추가할 제공자가 없습니다.</div>}
                {addable.map((p) => (
                  <button key={p.id} type="button" className="s2-suggest-item" data-add-provider={p.id} onClick={() => {
                    setProviders((ps) => [...ps, { ...p, loggedIn: false }]);
                    setQuery('');
                    setNote(`${p.name}을(를) 목록에 추가했습니다. 로그인 버튼을 눌러 로그인하세요.`);
                  }}>+ {p.name}</button>
                ))}
              </div>
            )}
          </div>
        </div>

        <table className="s2-table">
          <thead><tr><th>제공자</th><th>로그인 방식</th><th>상태</th><th>계정</th><th /></tr></thead>
          <tbody>
            {providers.map((p) => (
              <tr key={p.id} data-provider={p.id} data-logged-in={p.loggedIn}>
                <td>{p.name}</td>
                <td className="dim">{[p.methods.includes('api_key') ? 'API 키' : '', p.methods.includes('oauth') ? 'OAuth' : ''].filter(Boolean).join(' · ')}</td>
                <td><span className={'s2-badge' + (p.loggedIn ? ' is-on' : '')}>{p.loggedIn ? '로그인됨' : '미로그인'}</span></td>
                <td className="mono dim">{p.account ?? '—'}{p.method ? ` (${p.method})` : ''}</td>
                <td>
                  <div className="s2-actions">
                    {p.loggedIn ? (
                      <Btn label="로그아웃" size="sm" onClick={() => setModal({ kind: 'logout', pid: p.id })} />
                    ) : (
                      <>
                        {p.methods.includes('api_key') && <Btn label="API 키로 로그인" size="sm" variant="primary" onClick={() => setModal({ kind: 'api', pid: p.id })} />}
                        {p.methods.includes('oauth') && <Btn label="OAuth로 로그인" size="sm" variant="primary" onClick={() => setModal({ kind: 'oauth', pid: p.id, mode: 'browser' })} />}
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="dim" style={{ fontSize: 11 }}>로그인하면 실행 화면과 시작 대화상자에서 해당 제공자의 모델을 경고 없이 고를 수 있습니다. 마지막 로그인 이후에는 이 화면에서 상태를 다시 확인하세요.</div>
        {note && <div className="s2-note" role="status">{note}</div>}
      </div>

      {modal && mprov && (
        <div className="mock-modal-backdrop" role="presentation">
          <div className="mock-modal-box" role="dialog" aria-modal="true" aria-label={
            modal.kind === 'api' ? `${mprov.name} API 키 로그인` : modal.kind === 'oauth' ? `${mprov.name} OAuth 로그인` : `${mprov.name} 로그아웃 확인`
          }>
            {modal.kind === 'api' && (
              <>
                <h4 className="s2-modal-title">{mprov.name} API 키 로그인</h4>
                <label className="s2-field">API 키
                  <input className="s2-input" type="password" aria-label="API 키" placeholder="API 키를 붙여넣으세요" value={key} onChange={(e) => setKey(e.target.value)} />
                </label>
                <div className="dim" style={{ fontSize: 11 }}>키는 이 컴퓨터에만 저장됩니다. 화면에는 마지막 4자리만 남습니다.</div>
                <div className="s2-modal-foot">
                  <Btn label="취소" onClick={close} />
                  <Btn label="저장" variant="primary" onClick={() => saveKey(mprov.id)} />
                </div>
              </>
            )}
            {modal.kind === 'oauth' && (
              <>
                <h4 className="s2-modal-title">{mprov.name} OAuth 로그인</h4>
                <div className="s2-tabs-sm">
                  <button type="button" className={'copy-tab' + (modal.mode === 'browser' ? ' is-active' : '')} data-oauth-mode="browser" onClick={() => { setModal({ ...modal, mode: 'browser' }); setOauthOpened(false); }}>브라우저 열기</button>
                  <button type="button" className={'copy-tab' + (modal.mode === 'device' ? ' is-active' : '')} data-oauth-mode="device" onClick={() => { setModal({ ...modal, mode: 'device' }); setCopied(false); }}>장치 코드</button>
                </div>
                {modal.mode === 'browser' ? (
                  <>
                    <div className="dim" style={{ fontSize: 12 }}>브라우저에서 로그인을 마치면 자동으로 완료됩니다.</div>
                    <div className="s2-oauth-url mono">https://provider.example/oauth/authorize?state=demo-8f2a</div>
                    <div className="s2-actions">
                      <Btn label="브라우저 열기" onClick={() => setOauthOpened(true)} />
                      {oauthOpened && <span className="dim" style={{ fontSize: 11 }}>브라우저를 열었습니다. 로그인을 마친 뒤 아래 버튼을 누르세요.</span>}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="dim" style={{ fontSize: 12 }}>브라우저에서 아래 주소를 열고 코드를 입력하세요.</div>
                    <div className="s2-oauth-url mono">https://provider.example/device</div>
                    <div className="s2-device-code mono" data-device-code="ABCD-1234">ABCD-1234
                      <Btn label={copied ? '복사됨' : '복사'} size="sm" onClick={() => setCopied(true)} />
                    </div>
                  </>
                )}
                <div className="s2-modal-foot">
                  <Btn label="취소" onClick={close} />
                  <Btn label="로그인 완료" variant="primary" onClick={() => finishOAuth(mprov.id)} />
                </div>
              </>
            )}
            {modal.kind === 'logout' && (
              <>
                <h4 className="s2-modal-title">{mprov.name}에서 로그아웃할까요?</h4>
                <div className="dim" style={{ fontSize: 12 }}>저장된 자격 증명이 삭제됩니다. 이 제공자의 모델은 로그인 없이 고를 수 없습니다.</div>
                <div className="s2-modal-foot">
                  <Btn label="취소" onClick={close} />
                  <Btn label="로그아웃" variant="destructive" onClick={() => logout(mprov.id)} />
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- M8: 검증 명령 ----------
type VerifyEntry = { command: string; kind: 'exact' | 'prefix'; addedBy: 'bot' | 'user'; reason: string };
const INITIAL_VERIFY: VerifyEntry[] = [
  { command: 'npm test', kind: 'exact', addedBy: 'bot', reason: '리뷰어 요청: 테스트 실행' },
  { command: 'npm run build', kind: 'exact', addedBy: 'bot', reason: '감사자 요청: 빌드 확인' },
  { command: 'pnpm lint', kind: 'prefix', addedBy: 'user', reason: '사용자 직접 추가' },
];

function VerifyMock() {
  const [entries, setEntries] = useState<VerifyEntry[]>(() => INITIAL_VERIFY.map((e) => ({ ...e })));
  const [cmd, setCmd] = useState('');
  const [kind, setKind] = useState<'exact' | 'prefix'>('exact');
  const add = () => {
    const c = cmd.trim();
    if (!c) return;
    setEntries((es) => [...es, { command: c, kind, addedBy: 'user', reason: '사용자 직접 추가' }]);
    setCmd('');
  };
  return (
    <div className="s2-panel" data-mock="m8-verify">
      <div className="s2-grid2">
        <div className="s2-stack">
          <h3 className="s2-h">프로젝트 설정 · 검증 명령 <span className="dim" style={{ fontWeight: 400 }}>— Nimbus</span></h3>
          <table className="s2-table">
            <thead><tr><th>명령</th><th>종류</th><th>추가한 주체</th><th>사유</th><th /></tr></thead>
            <tbody>
              {entries.map((e, i) => (
                <tr key={e.command + i} data-verify-command={e.command}>
                  <td className="mono">{e.command}</td>
                  <td className="dim">{e.kind === 'exact' ? '정확히 일치' : '접두어'}</td>
                  <td>{e.addedBy === 'bot' ? 'Bot' : '사용자'}</td>
                  <td className="dim">{e.reason}</td>
                  <td><Btn label="삭제" size="sm" onClick={() => setEntries((es) => es.filter((_, j) => j !== i))} /></td>
                </tr>
              ))}
              {entries.length === 0 && <tr><td colSpan={5} className="dim">등록된 검증 명령이 없습니다.</td></tr>}
            </tbody>
          </table>
          <div className="s2-inline-form">
            <input className="s2-input grow" aria-label="검증 명령" placeholder="예: npm test" value={cmd} onChange={(e) => setCmd(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
            <select className="s2-input" aria-label="일치 방식" value={kind} onChange={(e) => setKind(e.target.value as 'exact' | 'prefix')}>
              <option value="exact">정확히 일치</option>
              <option value="prefix">접두어</option>
            </select>
            <Btn label="추가" variant="primary" onClick={add} disabled={!cmd.trim()} />
          </div>
          <div className="dim" style={{ fontSize: 11 }}>검증 명령은 프로젝트별 허용 목록에 저장되며, 리뷰어·감사자가 이 목록에 있는 명령만 실행할 수 있습니다.</div>
        </div>
        <div className="s2-stack">
          <h3 className="s2-h">Bot 채팅 알림 <span className="s2-cand">후보 문구 U3</span></h3>
          <div className="card s2-msg">
            <div className="dim" style={{ fontSize: 11 }}>10:00 · Bot · 프로젝트 Nimbus</div>
            <div>Nimbus 프로젝트에 검증 명령 <code className="mono">npm test</code>를 등록했습니다. 이제 리뷰어·감사자가 이 명령을 검증에 실행할 수 있습니다.</div>
            <div className="dim" style={{ fontSize: 11 }}>허용 목록에 추가된 명령: <code className="mono">npm test</code> (정확히 일치)</div>
          </div>
          <div className="s2-hint">문구 후보: “등록했습니다 · 이제 리뷰어·감사자가 실행할 수 있습니다” — 확정 전까지 후보로 표시합니다.</div>
        </div>
      </div>
    </div>
  );
}

// ---------- M9: 로그인 경고 ----------
const WARN_PREFIXES = ['opencode-go/', 'openai-codex/'];

function LoginWarningMock() {
  const [model, setModel] = useState('anthropic/claude-sonnet-4.5');
  const [pending, setPending] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const pick = (m: string) => {
    if (WARN_PREFIXES.some((p) => m.startsWith(p))) { setPending(m); return; }
    setModel(m);
    setStatus('');
  };
  return (
    <div className="s2-panel" data-mock="m9-login-warning">
      <div className="s2-stack">
        <h3 className="s2-h">시작 배너</h3>
        <div className="banner warn s2-banner" role="status" data-banner="no-login">
          <span>로그인된 provider가 없습니다 — 설정에서 로그인</span>
          <Btn label="설정에서 로그인" size="sm" onClick={() => openDialog({ kind: 'settings', tab: 'login' })} />
        </div>
        <div className="dim" style={{ fontSize: 11 }}>위 배너는 상단 상태 막대의 <b>로그인 없음</b> 토글을 켜면 실제 앱 화면에도 표시됩니다.</div>

        <h3 className="s2-h">세션 시작 대화상자 · 모델 선택</h3>
        <div className="s2-startbox">
          <label className="s2-field">모델
            <select className="s2-input" aria-label="모델" value={model} onChange={(e) => pick(e.target.value)}>
              {M.models.map((m) => (
                <option key={m} value={m}>{WARN_PREFIXES.some((p) => m.startsWith(p)) ? `⚠ ${m}` : m}</option>
              ))}
            </select>
          </label>
          <div className="dim" style={{ fontSize: 11 }}>⚠ 표시는 로그인되지 않은 제공자의 모델입니다. 선택하면 경고를 확인한 뒤 진행할 수 있습니다.</div>
          <div className="s2-actions">
            <Btn label="시작" variant="primary" onClick={() => { if (WARN_PREFIXES.some((p) => model.startsWith(p))) setPending(model); else setStatus(`세션을 시작했습니다 — 모델 ${model}`); }} />
            <span className="dim" style={{ fontSize: 11 }}>선택한 모델: <span className="mono">{model}</span></span>
          </div>
          {status && <div className="s2-note" role="status">{status}</div>}
        </div>
      </div>
      {pending && (
        <div className="mock-modal-backdrop" role="presentation">
          <div className="mock-modal-box" role="alertdialog" aria-modal="true" aria-label="로그인 경고">
            <h4 className="s2-modal-title">로그인되지 않은 모델입니다</h4>
            <div style={{ fontSize: 12.5 }}>로그인 없이 시작하면 세션이 오류로 멈출 수 있음 — 그래도 진행</div>
            <div className="dim mono" style={{ fontSize: 11 }}>{pending}</div>
            <div className="s2-modal-foot">
              <Btn label="취소" onClick={() => setPending(null)} />
              <Btn label="그래도 진행" variant="primary" onClick={() => { setModel(pending); setPending(null); setStatus(`세션을 시작했습니다 — 로그인 없이 ${pending}`); }} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- M10: 역할별 리소스 ----------
const ROLE_RESOURCES: { key: 'skills' | 'extensions' | 'mcp'; label: string; items: string[] }[] = [
  { key: 'skills', label: '스킬', items: ['code-review', 'test-runner', 'doc-writer'] },
  { key: 'extensions', label: '확장', items: ['git-guard', 'lint-hook'] },
  { key: 'mcp', label: 'MCP', items: ['filesystem', 'browser'] },
];

export function RoleResourcesPanel() {
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const toggle = (k: string) => setChecked((c) => ({ ...c, [k]: !c[k] }));
  return (
    <div className="s2-panel" data-mock="m10-role-resources">
      <div className="s2-stack">
        <div className="s2-note" role="note">변경은 다음 세션부터 적용됩니다. 실행 중인 세션에는 적용되지 않습니다.</div>
        <div className="dim" style={{ fontSize: 11 }}>역할을 골라 허용할 스킬·확장·MCP를 켜고 끕니다. 기본값은 모두 꺼짐입니다.</div>
        <div className="s2-table-wrap">
          <table className="s2-table s2-roles">
            <thead><tr><th>역할</th>{ROLE_RESOURCES.map((g) => <th key={g.key}>{g.label}</th>)}</tr></thead>
            <tbody>
              {M.roles.map((role) => (
                <tr key={role} data-role={role}>
                  <th scope="row">{role}</th>
                  {ROLE_RESOURCES.map((g) => (
                    <td key={g.key}>
                      <div className="s2-chk-list">
                        {g.items.map((item) => {
                          const k = `${role}:${g.key}:${item}`;
                          return (
                            <label key={item} className="s2-chk">
                              <input type="checkbox" checked={!!checked[k]} onChange={() => toggle(k)} />
                              <span className="mono">{item}</span>
                            </label>
                          );
                        })}
                        {role === '봇' && g.key === 'skills' && (
                          <label className="s2-chk is-fixed" title="표시 예시 — 실제 역할 고정 항목은 현재 0개입니다">
                            <input type="checkbox" checked disabled readOnly />
                            <span>역할 고정(끌 수 없음)</span>
                            <span className="s2-cand">예시</span>
                          </label>
                        )}
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="s2-hint">‘역할 고정(끌 수 없음)’은 표시 예시입니다. 실제 역할 고정 항목은 현재 0개입니다.</div>
      </div>
    </div>
  );
}

// ---------- M11: 터미널 탭 영향 ----------
function TerminalTabMock() {
  const [mode, setMode] = useState<'ok' | 'login-error'>('ok');
  return (
    <div className="s2-panel" data-mock="m11-terminal-tab">
      <div className="s2-stack">
        <div className="s2-row">
          <h3 className="s2-h">하단 터미널 도크 · 세션 탭</h3>
          <div className="s2-tabs-sm">
            <button type="button" className={'copy-tab' + (mode === 'ok' ? ' is-active' : '')} data-term-mode="ok" onClick={() => setMode('ok')}>정상 런처 세션</button>
            <button type="button" className={'copy-tab' + (mode === 'login-error' ? ' is-active' : '')} data-term-mode="login-error" onClick={() => setMode('login-error')}>로그인 오류</button>
          </div>
        </div>
        <div className="dock s2-dock">
          <div className="dk-tabs" role="tablist" aria-label="세션 탭">
            <div className="dk-tab is-active" role="tab" aria-selected="true">
              <i className={'dot ' + (mode === 'ok' ? 'running' : 'failed')} />
              <span className="dk-tab-title">런처 · 온보딩 API</span>
              <span className="dk-x">×</span>
            </div>
            <div className="dk-tab" role="tab" aria-selected="false">
              <i className={'dot ' + (mode === 'ok' ? 'running' : 'failed')} />
              <span className="dk-tab-title">런처 · 온보딩 화면</span>
              <span className="dk-x">×</span>
            </div>
          </div>
          {mode === 'ok' ? (
            <div className="term" role="tabpanel" aria-label="런처 세션 터미널">
              <div className="term-body">
                <div className="term-bar">──── Graph PI 런처 · 세션 “온보딩 API” ────</div>
                <div className="term-turn"><b>런처</b> 프로젝트 Nimbus 의 워크트리에서 세션을 시작했습니다.</div>
                <div className="term-tool">작업 폴더: <span className="mono">~/work/nimbus</span> · 역할: 구현자 · 모델: anthropic/claude-sonnet-4.5</div>
                <div className="term-turn"><b>에이전트</b> 테스트를 먼저 실행해 보겠습니다.</div>
                <div className="term-prompt">› <span className="dim">/help 로 명령 목록 보기</span></div>
              </div>
            </div>
          ) : (
            <div className="term s2-term-err" role="tabpanel" aria-label="런처 세션 오류 상태">
              <div className="term-empty">
                <div className="term-pick-msg" role="alert">
                  <div style={{ fontWeight: 600, fontSize: 13 }}>세션을 시작하지 못했습니다</div>
                  <div>로그인된 provider가 없습니다. 설정 &gt; 로그인에서 로그인한 뒤 다시 시도하세요.</div>
                  <div className="s2-actions" style={{ justifyContent: 'center' }}>
                    <Btn label="재시도" size="sm" onClick={() => setMode('ok')} />
                    <Btn label="설정에서 로그인" size="sm" variant="primary" onClick={() => openDialog({ kind: 'settings', tab: 'login' })} />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
        <div className="s2-cand-line">오류 문구 후보 — “세션을 시작하지 못했습니다 · 로그인된 provider가 없습니다. 설정 &gt; 로그인에서 로그인한 뒤 다시 시도하세요.”</div>
        <div className="dim" style={{ fontSize: 11 }}>세션 탭과 터미널 본문은 기존 하단 터미널 도크의 탭 UI를 그대로 재사용합니다.</div>
      </div>
    </div>
  );
}

// ---------- M12: 닫기·트레이 ----------
const CLOSE_LABEL: Record<CloseAction, string> = {
  ask: '매번 묻기',
  tray: '트레이로 숨기기 (다시 묻지 않음)',
  quit: '종료 (다시 묻지 않음)',
};

function CloseTrayMock() {
  useStore();
  const [dontAsk, setDontAsk] = useState(false);
  const [quitWarn, setQuitWarn] = useState(false);
  const [note, setNote] = useState('');
  const choose = (a: 'tray' | 'quit') => {
    if (dontAsk) setCloseAction(a);
    setNote(a === 'tray' ? '트레이로 숨겼습니다. 처음 한 번 OS 알림을 표시합니다.' : '앱을 종료했습니다.');
  };
  return (
    <div className="s2-panel" data-mock="m12-close-tray">
      <div className="s2-grid2">
        <div className="s2-stack">
          <h3 className="s2-h">창 닫기 대화상자</h3>
          <div className="s2-dialog-mock" role="dialog" aria-label="창을 닫을까요?">
            <div className="s2-modal-title">창을 닫을까요?</div>
            <div className="dim" style={{ fontSize: 12 }}>트레이로 숨기면 실행 중인 세션이 백그라운드에서 계속됩니다.</div>
            <label className="s2-chk"><input type="checkbox" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} /> 다시 묻지 않기</label>
            <div className="dim" style={{ fontSize: 11 }}>다시 묻지 않기를 고르면 설정에 저장되고, 설정에서 다시 묻도록 되돌릴 수 있습니다.</div>
            <div className="s2-modal-foot">
              <Btn label="취소" onClick={() => setNote('닫기를 취소했습니다.')} />
              <Btn label="종료" variant="destructive" onClick={() => choose('quit')} />
              <Btn label="트레이로 숨기기" variant="primary" onClick={() => choose('tray')} />
            </div>
          </div>
          <div className="s2-note">현재 설정: {CLOSE_LABEL[ui.closeAction]}</div>
          {note && <div className="s2-note" role="status">{note}</div>}
          <h3 className="s2-h">설정 되돌리기</h3>
          <div className="s2-row s2-card-row">
            <span style={{ fontSize: 12 }}>창 닫기 동작: <b>{CLOSE_LABEL[ui.closeAction]}</b></span>
            <Btn label="다시 묻기로 되돌리기" size="sm" variant="primary" disabled={ui.closeAction === 'ask'} onClick={() => { setCloseAction('ask'); setNote('설정을 “매번 묻기”로 되돌렸습니다.'); }} />
          </div>
        </div>

        <div className="s2-stack">
          <h3 className="s2-h">트레이 메뉴</h3>
          <div className="s2-tray-wrap">
            <div className="s2-tray-menu" role="menu" aria-label="트레이 메뉴">
              <button type="button" role="menuitem" onClick={() => setNote('창을 열었습니다.')}>창 열기</button>
              <div className="s2-tray-sep" />
              <div className="s2-tray-info" aria-disabled="true">실행 중 세션 3개</div>
              <div className="s2-tray-sep" />
              <button type="button" role="menuitem" onClick={() => setQuitWarn(true)}>종료</button>
            </div>
          </div>
          <div className="dim" style={{ fontSize: 11 }}>“실행 중 세션 3개”는 누를 수 없는 상태 표시입니다. 0개이면 표시하지 않습니다.</div>

          <h3 className="s2-h">첫 숨김 OS 알림</h3>
          <div className="s2-os-notice" role="status">
            <div className="s2-os-icon">◇</div>
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>Graph PI</div>
              <div style={{ fontSize: 12 }}>트레이에서 계속 실행 중</div>
            </div>
          </div>
          <div className="dim" style={{ fontSize: 11 }}>트레이로 처음 숨길 때 한 번만 표시합니다.</div>
        </div>
      </div>
      {quitWarn && (
        <div className="mock-modal-backdrop" role="presentation">
          <div className="mock-modal-box" role="alertdialog" aria-modal="true" aria-label="종료 확인">
            <h4 className="s2-modal-title">앱을 종료할까요?</h4>
            <div style={{ fontSize: 12.5 }}>실행 중 3개 세션이 종료됩니다. 다음 시작 때 자동으로 이어집니다.</div>
            <div className="s2-cand-line">종료 경고 후보 문구 U6</div>
            <div className="s2-modal-foot">
              <Btn label="취소" onClick={() => setQuitWarn(false)} />
              <Btn label="종료" variant="destructive" onClick={() => { setQuitWarn(false); setNote('앱을 종료했습니다. 다음 시작 때 세션 3개를 이어합니다.'); }} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- M13: 자동 이어하기 ----------
type ResumeItem = { id: string; title: string; role: string; state: 'running' | 'done' | 'failed'; reason?: string };
const INITIAL_RESUME: ResumeItem[] = [
  { id: 's-impl-api', title: '온보딩 API', role: '구현자', state: 'running' },
  { id: 's-impl-web', title: '온보딩 화면', role: '구현자', state: 'done' },
  { id: 's-billing-bot', title: '과금 재시도 로직', role: '감사자', state: 'failed', reason: '세션 파일을 찾을 수 없습니다' },
];

const RESUME_SENTENCE = '이전에 작업을 이어서 계속해 주세요. 세션 기록을 확인하고 하던 일부터 진행하세요.';

function ResumeMock() {
  const [items, setItems] = useState<ResumeItem[]>(() => INITIAL_RESUME.map((i) => ({ ...i })));
  const [hidden, setHidden] = useState(false);
  const [showSentence, setShowSentence] = useState(false);
  const retry = (id: string) => {
    setItems((xs) => xs.map((x) => (x.id === id ? { ...x, state: 'running', reason: undefined } : x)));
    window.setTimeout(() => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, state: 'done' } : x))), 700);
  };
  const running = items.filter((i) => i.state === 'running').length;
  const summary = running > 0 || items.some((i) => i.state === 'failed')
    ? `이전에 실행 중이던 세션 ${items.length}개를 이어하는 중…`
    : `이전 세션 ${items.length}개를 이어했습니다.`;
  return (
    <div className="s2-panel" data-mock="m13-resume">
      <div className="s2-stage s2-resume-stage">
        {!hidden ? (
          <div className="resume-card" role="status" aria-label="자동 이어하기 카드">
            <div className="s2-resume-head">
              <b style={{ fontSize: 13 }}>{summary}</b>
              <button type="button" className="s2-x" aria-label="이어하기 카드 닫기" onClick={() => setHidden(true)}>×</button>
            </div>
            <div className="s2-resume-items">
              {items.map((it) => (
                <div key={it.id} className="s2-resume-item" data-resume-session={it.id} data-state={it.state}>
                  <div>
                    <div style={{ fontSize: 12.5 }}>{it.title} <span className="dim">· {it.role}</span></div>
                    {it.state === 'failed' && <div className="s2-err-text">실패 — 원인: {it.reason}</div>}
                  </div>
                  <div className="s2-resume-act">
                    {it.state === 'running' && <span className="dim" style={{ fontSize: 11 }}><i className="dot running" /> 이어하는 중…</span>}
                    {it.state === 'done' && <span style={{ color: 'var(--good)', fontSize: 11 }}>완료</span>}
                    {it.state === 'failed' && <Btn label="재시도" size="sm" onClick={() => retry(it.id)} />}
                  </div>
                </div>
              ))}
            </div>
            <div className="s2-resume-foot">
              <button type="button" className="s2-link" onClick={() => setShowSentence((v) => !v)}>
                {showSentence ? '고정 문장 숨기기' : '세션에 보내는 고정 문장 보기'}
              </button>
              {showSentence && (
                <div className="s2-sentence" data-resume-sentence>
                  <span className="s2-cand">후보 문구 U7</span>
                  <div className="mono">“{RESUME_SENTENCE}”</div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="s2-row s2-card-row">
            <span className="dim" style={{ fontSize: 12 }}>이어하기 카드를 닫았습니다.</span>
            <Btn label="카드 다시 열기" size="sm" onClick={() => setHidden(false)} />
          </div>
        )}
        <div className="s2-hint" style={{ marginTop: 12 }}>
          시작 직후 실행 중이던 세션을 이어합니다. 실패한 세션은 원인과 재시도 버튼을 보여 주고, 카드를 닫아도 나머지는 계속 진행합니다.
          고정 문장 후보: “이전에 작업을 이어서 계속해 주세요. 세션 기록을 확인하고 하던 일부터 진행하세요.”
        </div>
      </div>
    </div>
  );
}

// ---------- S2·S3 목업 화면 ----------
const TABS: { id: string; label: string; render: () => React.ReactElement }[] = [
  { id: 'm7', label: 'M7 설정 > 로그인', render: () => <LoginPanel /> },
  { id: 'm8', label: 'M8 검증 명령', render: () => <VerifyMock /> },
  { id: 'm9', label: 'M9 로그인 경고', render: () => <LoginWarningMock /> },
  { id: 'm10', label: 'M10 역할별 리소스', render: () => <RoleResourcesPanel /> },
  { id: 'm11', label: 'M11 터미널 탭', render: () => <TerminalTabMock /> },
  { id: 'm12', label: 'M12 닫기·트레이', render: () => <CloseTrayMock /> },
  { id: 'm13', label: 'M13 자동 이어하기', render: () => <ResumeMock /> },
];

export function S2S3Mock() {
  useStore();
  const [tab, setTab] = useState('m7');
  const cur = TABS.find((t) => t.id === tab) ?? TABS[0];
  return (
    <div className="s2-mock">
      <div className="ro-note">
        S2·S3 목업입니다. 탭을 골라 M7~M13 화면의 상태와 상호작용을 확인합니다.
        문구가 확정되지 않은 항목은 후보 문구로 표시했습니다.
        상단 상태 막대의 <b>로그인 없음</b> 토글로 시작 배너를 실제 화면에서 볼 수 있습니다.
      </div>
      <div className="copy-tabs" role="tablist" aria-label="S2·S3 목업 선택">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} data-s2-tab={t.id}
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

// 실제 앱의 창 닫기 대화상자에서 쓰는 버튼 동작.
export function applyCloseChoice(a: 'tray' | 'quit', dontAsk: boolean, onDone: () => void) {
  if (dontAsk) setCloseAction(a);
  onDone();
}

