/**
 * 설정 > 로그인 탭 — 목업 M7(`mock/src/S2S3.tsx` LoginPanel) + 실제 OAuth 흐름(설계 §3-2, §0-E E2).
 * - 목록에는 로그인된 제공자만 보인다. 검색으로 로그인 안 된 제공자를 목록에 추가한 뒤 로그인한다.
 * - OAuth 는 실제로 진행되고(브라우저/장치 코드 탭이 select 질문의 답), manual_code 입력은 항상 함께 보인다.
 * - 자격 증명 출처가 `stored` 가 아닌 제공자는 로그아웃할 수 없고 출처를 계정 칸에 보여 준다.
 */
import { Button } from '@astryxdesign/core';
import * as stylex from '@stylexjs/stylex';
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { AuthPromptView, AuthProvider } from '../../../shared/contract/auth.ts';
import { REQUEST_FAILED_MESSAGE, invokeApi, subscribePush } from './invoke.ts';
import { login } from './login.stylex.ts';

const METHOD_LABELS = { api_key: 'API 키', oauth: 'OAuth' } as const;

function methodsLabel(provider: AuthProvider): string {
  return provider.methods.map((method) => METHOD_LABELS[method]).join(' · ');
}

function accountLabel(provider: AuthProvider): string {
  if (!provider.loggedIn) return '—';
  // 설계 §0-E E2: 출처 표시는 승인 목업 범위 안에서 계정 칸에 함께 보여 준다.
  if (provider.label !== null) return provider.label;
  return provider.source === null || provider.source === 'stored' ? '—' : provider.source;
}

type PanelState =
  | { kind: 'loading' }
  | { kind: 'ready'; providers: AuthProvider[] }
  | { kind: 'failed'; error: string };

type SearchState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; providers: AuthProvider[] }
  | { kind: 'failed'; error: string };

type Modal =
  | { kind: 'api'; provider: AuthProvider }
  | { kind: 'oauth'; provider: AuthProvider }
  | { kind: 'logout'; provider: AuthProvider };

export function LoginPanel(): ReactElement {
  const [state, setState] = useState<PanelState>({ kind: 'loading' });
  const [note, setNote] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchState>({ kind: 'idle' });
  const [modal, setModal] = useState<Modal | null>(null);
  const searchSeq = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    const result = await invokeApi('auth:providers', undefined);
    if (result === null) {
      setState({ kind: 'failed', error: REQUEST_FAILED_MESSAGE });
      return;
    }
    if (!result.ok) {
      setState({ kind: 'failed', error: result.error });
      return;
    }
    setState({ kind: 'ready', providers: result.providers });
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const trimmed = query.trim();
    const seq = ++searchSeq.current;
    if (trimmed === '') {
      setResults({ kind: 'idle' });
      return;
    }
    setResults({ kind: 'loading' });
    const timer = setTimeout(() => {
      void invokeApi('auth:search-providers', { query: trimmed }).then((result) => {
        if (seq !== searchSeq.current) return;
        if (result === null) {
          setResults({ kind: 'failed', error: REQUEST_FAILED_MESSAGE });
          return;
        }
        if (!result.ok) {
          setResults({ kind: 'failed', error: result.error });
          return;
        }
        setResults({ kind: 'ready', providers: result.providers });
      });
    }, 150);
    return () => {
      clearTimeout(timer);
    };
  }, [query]);

  if (state.kind === 'loading') {
    return <p {...stylex.props(login.note)}>로그인된 제공자를 읽는 중입니다…</p>;
  }
  if (state.kind === 'failed') {
    return (
      <div {...stylex.props(login.panel)}>
        <p role="alert" {...stylex.props(login.error)}>
          로그인 제공자를 읽지 못했습니다: {state.error}
        </p>
        <div {...stylex.props(login.actions)}>
          <Button
            variant="secondary"
            size="sm"
            label="다시 시도"
            onClick={() => {
              setState({ kind: 'loading' });
              void load();
            }}
          />
        </div>
      </div>
    );
  }

  const { providers } = state;
  const loggedInCount = providers.filter((provider) => provider.loggedIn).length;
  const visible = providers.filter((provider) => provider.loggedIn || addedIds.has(provider.id));
  const loggedInIds = new Set(providers.filter((provider) => provider.loggedIn).map((provider) => provider.id));
  const searchable =
    results.kind === 'ready'
      ? results.providers.filter((provider) => !addedIds.has(provider.id) && !loggedInIds.has(provider.id))
      : [];

  const addProvider = (provider: AuthProvider): void => {
    setAddedIds((current) => new Set(current).add(provider.id));
    setNote(`${provider.name}을(를) 목록에 추가했습니다. 로그인 버튼을 눌러 로그인하세요.`);
    setQuery('');
    setResults({ kind: 'idle' });
  };

  const applyLogin = (provider: AuthProvider, next: AuthProvider[]): void => {
    setState({ kind: 'ready', providers: next });
    setModal(null);
    setNote(`${provider.name}에 로그인했습니다.`);
  };

  const applyLogout = (provider: AuthProvider, next: AuthProvider[]): void => {
    setState({ kind: 'ready', providers: next });
    setAddedIds((current) => {
      const nextIds = new Set(current);
      nextIds.delete(provider.id);
      return nextIds;
    });
    setModal(null);
    setNote(`${provider.name}에서 로그아웃했습니다.`);
  };

  return (
    <div {...stylex.props(login.panel)}>
      <div {...stylex.props(login.header)}>
        <h3 {...stylex.props(login.title)}>로그인된 제공자</h3>
        <p {...stylex.props(login.sub)}>
          로그인한 제공자 {loggedInCount}개 · 로그인 목록에는 로그인된 제공자만 표시됩니다.
        </p>
      </div>

      <div {...stylex.props(login.searchWrap)}>
        <input
          aria-label="다른 제공자 추가 검색"
          placeholder="이름 또는 id 로 검색"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          {...stylex.props(login.input)}
        />
        {results.kind === 'loading' ? <p {...stylex.props(login.hint)}>제공자를 찾는 중입니다…</p> : null}
        {results.kind === 'failed' ? (
          <p role="alert" {...stylex.props(login.error)}>
            제공자를 찾지 못했습니다: {results.error}
          </p>
        ) : null}
        {results.kind === 'ready' ? (
          <div role="listbox" aria-label="제공자 검색 결과" {...stylex.props(login.results)}>
            {searchable.length === 0 ? (
              <p {...stylex.props(login.empty)}>추가할 제공자가 없습니다.</p>
            ) : (
              searchable.map((provider) => (
                <div key={provider.id} {...stylex.props(login.resultRow)}>
                  <div>
                    <span {...stylex.props(login.resultName)}>{provider.name}</span>{' '}
                    <span {...stylex.props(login.resultId)}>{provider.id}</span>
                  </div>
                  <Button
                    role="option"
                    aria-selected={false}
                    variant="secondary"
                    size="sm"
                    label={`+ ${provider.name}`}
                    onClick={() => addProvider(provider)}
                  />
                </div>
              ))
            )}
          </div>
        ) : null}
      </div>

      <table {...stylex.props(login.table)}>
        <thead>
          <tr>
            <th {...stylex.props(login.th)}>제공자</th>
            <th {...stylex.props(login.th)}>로그인 방식</th>
            <th {...stylex.props(login.th)}>상태</th>
            <th {...stylex.props(login.th)}>계정</th>
            <th {...stylex.props(login.th)}>동작</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((provider) => {
            const loginMethod: 'api_key' | 'oauth' | null = provider.methods.includes('api_key')
              ? 'api_key'
              : provider.methods.includes('oauth')
                ? 'oauth'
                : null;
            const canLogout = provider.source === 'stored';
            return (
              <tr key={provider.id}>
                <td {...stylex.props(login.td)}>{provider.name}</td>
                <td {...stylex.props(login.td, login.dim)}>{methodsLabel(provider)}</td>
                <td {...stylex.props(login.td)}>
                  <span {...stylex.props(login.badge, provider.loggedIn && login.badgeOn)}>
                    {provider.loggedIn ? '로그인됨' : '미로그인'}
                  </span>
                </td>
                <td {...stylex.props(login.td, login.dim)}>
                  {accountLabel(provider)}
                  {provider.loggedIn && methodsLabel(provider) !== '' ? ` (${methodsLabel(provider)})` : ''}
                </td>
                <td {...stylex.props(login.td)}>
                  {provider.loggedIn ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      label="로그아웃"
                      isDisabled={!canLogout}
                      onClick={() => setModal({ kind: 'logout', provider })}
                    />
                  ) : loginMethod === 'oauth' ? (
                    <Button
                      variant="primary"
                      size="sm"
                      label="OAuth로 로그인"
                      onClick={() => setModal({ kind: 'oauth', provider })}
                    />
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      label="API 키로 로그인"
                      isDisabled={!provider.methods.includes('api_key')}
                      onClick={() => setModal({ kind: 'api', provider })}
                    />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {note === null ? null : (
        <p role="status" {...stylex.props(login.note)}>
          {note}
        </p>
      )}

      {modal !== null && modal.kind === 'api' ? (
        <ApiKeyModal
          provider={modal.provider}
          onDone={(next) => applyLogin(modal.provider, next)}
          onClose={() => setModal(null)}
        />
      ) : null}
      {modal !== null && modal.kind === 'oauth' ? (
        <OAuthModal
          provider={modal.provider}
          onDone={(next) => applyLogin(modal.provider, next)}
          onClose={() => setModal(null)}
        />
      ) : null}
      {modal !== null && modal.kind === 'logout' ? (
        <LogoutModal
          provider={modal.provider}
          onDone={(next) => applyLogout(modal.provider, next)}
          onClose={() => setModal(null)}
        />
      ) : null}
    </div>
  );
}

type ModalProps = {
  provider: AuthProvider;
  onDone: (providers: AuthProvider[]) => void;
  onClose: () => void;
};

function Overlay(props: {
  title: string;
  children: ReactNode;
  onEscape: () => void;
}): ReactElement {
  return (
    <div {...stylex.props(login.overlay)}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            props.onEscape();
          }
        }}
        {...stylex.props(login.modal)}
      >
        <h4 {...stylex.props(login.modalTitle)}>{props.title}</h4>
        {props.children}
      </div>
    </div>
  );
}

function ApiKeyModal({ provider, onDone, onClose }: ModalProps): ReactElement {
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const save = async (): Promise<void> => {
    const trimmed = key.trim();
    if (trimmed === '') {
      setError('API 키를 입력하세요.');
      return;
    }
    setBusy(true);
    setError(null);
    const result = await invokeApi('auth:login-api-key', { providerId: provider.id, key: trimmed });
    setBusy(false);
    if (result === null) {
      setError(REQUEST_FAILED_MESSAGE);
      return;
    }
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setKey('');
    onDone(result.providers);
  };

  return (
    <Overlay title={`${provider.name} API 키 로그인`} onEscape={() => { if (!busy) onClose(); }}>
      <div {...stylex.props(login.field)}>
        <label {...stylex.props(login.fieldLabel)} htmlFor="dlg-login-api-key">
          API 키
        </label>
        <input
          ref={inputRef}
          id="dlg-login-api-key"
          type="password"
          autoComplete="off"
          value={key}
          onChange={(event) => setKey(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !busy) void save();
          }}
          {...stylex.props(login.input)}
        />
        <p {...stylex.props(login.hint)}>키는 이 컴퓨터에만 저장됩니다. 화면에는 마지막 4자리만 남습니다.</p>
        {error === null ? null : (
          <p role="alert" {...stylex.props(login.error)}>
            {error}
          </p>
        )}
      </div>
      <div {...stylex.props(login.modalFoot)}>
        <Button variant="ghost" size="sm" label="취소" isDisabled={busy} onClick={onClose} />
        <Button variant="primary" size="sm" label="저장" isDisabled={busy} onClick={() => void save()} />
      </div>
    </Overlay>
  );
}

function LogoutModal({ provider, onDone, onClose }: ModalProps): ReactElement {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const logout = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const result = await invokeApi('auth:logout', { providerId: provider.id });
    setBusy(false);
    if (result === null) {
      setError(REQUEST_FAILED_MESSAGE);
      return;
    }
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onDone(result.providers);
  };

  return (
    <Overlay title={`${provider.name}에서 로그아웃할까요?`} onEscape={() => { if (!busy) onClose(); }}>
      <p {...stylex.props(login.modalBody)}>
        저장된 자격 증명이 삭제됩니다. 이 제공자의 모델은 로그인 없이 고를 수 없습니다.
      </p>
      {error === null ? null : (
        <p role="alert" {...stylex.props(login.error)}>
          {error}
        </p>
      )}
      <div {...stylex.props(login.modalFoot)}>
        <Button variant="ghost" size="sm" label="취소" isDisabled={busy} onClick={onClose} />
        <Button variant="destructive" size="sm" label="로그아웃" isDisabled={busy} onClick={() => void logout()} />
      </div>
    </Overlay>
  );
}

type OAuthMode = 'browser' | 'device';

function selectOptionId(prompt: AuthPromptView, mode: OAuthMode): string {
  const options = prompt.options ?? [];
  const match =
    mode === 'device'
      ? options.find((option) => /device/i.test(option.id))
      : options.find((option) => !/device/i.test(option.id));
  const fallback = options[mode === 'device' ? 1 : 0] ?? options[0];
  return (match ?? fallback)?.id ?? (mode === 'device' ? 'device_code' : 'browser');
}

function OAuthModal({ provider, onDone, onClose }: ModalProps): ReactElement {
  const [mode, setMode] = useState<OAuthMode>('browser');
  const [selectPrompt, setSelectPrompt] = useState<AuthPromptView | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [instructions, setInstructions] = useState<string | null>(null);
  const [device, setDevice] = useState<{ userCode: string; verificationUri: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [codePrompt, setCodePrompt] = useState<AuthPromptView | null>(null);
  const [code, setCode] = useState('');
  const [textPrompt, setTextPrompt] = useState<AuthPromptView | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const pendingRef = useRef(true);
  const doneRef = useRef(false);
  const chosenRef = useRef<OAuthMode | null>(null);

  useEffect(() => {
    doneRef.current = false;
    pendingRef.current = true;
    chosenRef.current = null;
    setBusy(true);
    setError(null);
    setSelectPrompt(null);
    setUrl(null);
    setInstructions(null);
    setDevice(null);
    setMessage(null);
    setCodePrompt(null);
    setCode('');
    setTextPrompt(null);
    setText('');
    setCopied(false);

    const reply = (prompt: AuthPromptView, value: string): void => {
      void invokeApi('auth:prompt-reply', { promptId: prompt.promptId, value }).then((result) => {
        if (result === null) {
          setError(REQUEST_FAILED_MESSAGE);
          return;
        }
        if (!result.ok) setError(result.error ?? '응답을 보내지 못했습니다.');
      });
    };

    const unsubscribe = subscribePush((event) => {
      if (event.type !== 'auth-event' || event.providerId !== provider.id) return;
      const payload = event.event;
      if (payload.kind === 'prompt') {
        const prompt = payload.prompt;
        if (prompt.type === 'select') {
          if (chosenRef.current !== null) {
            reply(prompt, selectOptionId(prompt, chosenRef.current));
            return;
          }
          setSelectPrompt(prompt);
        } else if (prompt.type === 'manual_code') {
          setCodePrompt(prompt);
        } else {
          setTextPrompt(prompt);
        }
        return;
      }
      const notification = payload.notification;
      if (notification.type === 'auth_url') {
        setUrl(notification.url);
        setInstructions(notification.instructions ?? null);
      } else if (notification.type === 'device_code') {
        setDevice({ userCode: notification.userCode, verificationUri: notification.verificationUri });
      } else {
        setMessage(notification.message);
      }
    });

    void invokeApi('auth:login-oauth', { providerId: provider.id }).then((result) => {
      pendingRef.current = false;
      setBusy(false);
      if (doneRef.current) return;
      if (result === null) {
        setError(REQUEST_FAILED_MESSAGE);
        return;
      }
      if (result.ok) {
        doneRef.current = true;
        onDone(result.providers);
        return;
      }
      if (result.error === '로그인을 취소했습니다.') {
        doneRef.current = true;
        onClose();
        return;
      }
      setError(result.error);
    });

    return () => {
      unsubscribe();
      if (pendingRef.current) {
        pendingRef.current = false;
        void invokeApi('auth:cancel', { providerId: provider.id });
      }
    };
    // onDone/onClose 는 부모 렌더마다 새 함수지만, 진행 중 재구독을 막으려 의도적으로 제외한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider.id, attempt]);

  const chooseMode = (next: OAuthMode): void => {
    setMode(next);
    chosenRef.current = next;
    const prompt = selectPrompt;
    if (prompt === null) return;
    setSelectPrompt(null);
    void invokeApi('auth:prompt-reply', { promptId: prompt.promptId, value: selectOptionId(prompt, next) }).then(
      (result) => {
        if (result === null) setError(REQUEST_FAILED_MESSAGE);
        else if (!result.ok) setError(result.error ?? '응답을 보내지 못했습니다.');
      },
    );
  };

  const cancel = (): void => {
    doneRef.current = true;
    if (pendingRef.current) {
      pendingRef.current = false;
      void invokeApi('auth:cancel', { providerId: provider.id });
      setBusy(false);
    }
    onClose();
  };

    const copyCode = async (): Promise<void> => {
    if (device === null) return;
    try {
      if (typeof navigator === 'undefined' || navigator.clipboard === undefined) throw new Error('clipboard');
      await navigator.clipboard.writeText(device.userCode);
      setCopied(true);
    } catch {
      setMessage('복사하지 못했습니다. 코드를 직접 선택해 복사하세요.');
    }
  };

  const applyCode = async (): Promise<void> => {
    if (codePrompt === null) return;
    const value = code.trim();
    if (value === '') {
      setError('코드를 입력하세요.');
      return;
    }
    const prompt = codePrompt;
    setCodePrompt(null);
    setCode('');
    setError(null);
    const result = await invokeApi('auth:prompt-reply', { promptId: prompt.promptId, value });
    if (result === null) setError(REQUEST_FAILED_MESSAGE);
    else if (!result.ok) setError(result.error ?? '코드를 적용하지 못했습니다.');
  };

  const applyText = async (): Promise<void> => {
    if (textPrompt === null) return;
    const value = text.trim();
    if (value === '') {
      setError('값을 입력하세요.');
      return;
    }
    const prompt = textPrompt;
    setTextPrompt(null);
    setText('');
    setError(null);
    const result = await invokeApi('auth:prompt-reply', { promptId: prompt.promptId, value });
    if (result === null) setError(REQUEST_FAILED_MESSAGE);
    else if (!result.ok) setError(result.error ?? '값을 적용하지 못했습니다.');
  };

  return (
    <Overlay title={`${provider.name} OAuth 로그인`} onEscape={cancel}>
      <div role="tablist" {...stylex.props(login.tabs)}>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'browser'}
          onClick={() => chooseMode('browser')}
          {...stylex.props(login.tab, mode === 'browser' && login.tabActive)}
        >
          브라우저 열기
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'device'}
          onClick={() => chooseMode('device')}
          {...stylex.props(login.tab, mode === 'device' && login.tabActive)}
        >
          장치 코드
        </button>
      </div>

      {selectPrompt !== null ? (
        <p {...stylex.props(login.hint)}>로그인 방식을 선택하세요. 위 탭을 누르면 진행됩니다.</p>
      ) : null}

      {mode === 'browser' ? (
        <div role="tabpanel" {...stylex.props(login.box)}>
          <p {...stylex.props(login.modalBody)}>브라우저에서 로그인을 마치면 자동으로 완료됩니다.</p>
          {url === null ? null : (
            <code {...stylex.props(login.mono, login.url)}>{url}</code>
          )}
          {instructions === null ? null : <p {...stylex.props(login.hint)}>{instructions}</p>}
          <div {...stylex.props(login.row)}>
            {url === null ? null : (
              <a href={url} target="_blank" rel="noopener noreferrer" {...stylex.props(login.link)}>
                브라우저 열기
              </a>
            )}
          </div>
        </div>
      ) : (
        <div role="tabpanel" {...stylex.props(login.box)}>
          <p {...stylex.props(login.modalBody)}>브라우저에서 아래 주소를 열고 코드를 입력하세요.</p>
          {device === null ? null : (
            <>
              <code {...stylex.props(login.mono, login.url)}>{device.verificationUri}</code>
              <div {...stylex.props(login.code)}>{device.userCode}</div>
              <div {...stylex.props(login.row)}>
                <Button
                  variant="secondary"
                  size="sm"
                  label={copied ? '복사됨' : '복사'}
                  onClick={() => void copyCode()}
                />
                <a href={device.verificationUri} target="_blank" rel="noopener noreferrer" {...stylex.props(login.link)}>
                  브라우저 열기
                </a>
              </div>
            </>
          )}
        </div>
      )}

      {message === null ? null : (
        <p role="status" {...stylex.props(login.hint)}>
          {message}
        </p>
      )}

      <div {...stylex.props(login.field)}>
        <label {...stylex.props(login.fieldLabel)} htmlFor="dlg-login-oauth-code">
          인가 코드 / 리다이렉트 URL
        </label>
        <textarea
          id="dlg-login-oauth-code"
          rows={2}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          {...stylex.props(login.input)}
        />
        <p {...stylex.props(login.hint)}>
          브라우저 주소창의 주소나 인가 코드를 붙여넣고 누르세요. 자동 전달이 되지 않을 때 사용합니다.
        </p>
        {codePrompt === null ? null : codePrompt.message === '' ? null : (
          <p {...stylex.props(login.hint)}>{codePrompt.message}</p>
        )}
        <div {...stylex.props(login.row)}>
          <Button
            variant="secondary"
            size="sm"
            label="코드 적용"
            isDisabled={codePrompt === null || code.trim() === ''}
            onClick={() => void applyCode()}
          />
        </div>
      </div>

      {textPrompt === null ? null : (
        <div {...stylex.props(login.field)}>
          <label {...stylex.props(login.fieldLabel)} htmlFor="dlg-login-oauth-text">
            {textPrompt.message}
          </label>
          <input
            id="dlg-login-oauth-text"
            value={text}
            placeholder={textPrompt.placeholder ?? ''}
            onChange={(event) => setText(event.target.value)}
            {...stylex.props(login.input)}
          />
          <div {...stylex.props(login.row)}>
            <Button variant="secondary" size="sm" label="확인" onClick={() => void applyText()} />
          </div>
        </div>
      )}

      {error === null ? null : (
        <p role="alert" {...stylex.props(login.error)}>
          {error}
        </p>
      )}

      <div {...stylex.props(login.modalFoot)}>
        <Button variant="ghost" size="sm" label="취소" onClick={cancel} />
        {error !== null && !busy ? (
          <Button
            variant="secondary"
            size="sm"
            label="다시 시도"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          />
        ) : null}
      </div>
    </Overlay>
  );
}
