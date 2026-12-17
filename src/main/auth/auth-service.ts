/**
 * 제공자 로그인 서비스(설계 `design-s2s3.md` §3-2).
 * 앱 프로세스에서 ModelRuntime 하나를 만들어 런처 프로세스와 같은 `pi/auth.json`·`pi/models.json` 을 공유한다.
 * 자격 증명은 여기서만 다루고 렌더러에는 상태와 OAuth 진행 이벤트만 보낸다.
 */
import type {
  AuthEventPayload,
  AuthLoginResult,
  AuthMethod,
  AuthNotifyView,
  AuthPromptOption,
  AuthPromptView,
  AuthProvider,
  AuthSource,
  AuthPromptReplyResult,
} from '../../shared/contract/auth.ts';

type RuntimePrompt =
  | { type: 'text' | 'secret' | 'manual_code'; message: string; placeholder?: string; signal?: AbortSignal }
  | {
      type: 'select';
      message: string;
      options: readonly AuthPromptOption[];
      signal?: AbortSignal;
    };

type RuntimeNotify = AuthNotifyView & { links?: readonly { url: string; label?: string }[]; openBrowserOnConfirm?: boolean; copyCodeOnConfirm?: boolean };

type RuntimeInteraction = {
  prompt(prompt: RuntimePrompt): Promise<string>;
  notify(event: RuntimeNotify): void;
};

type RuntimeProvider = {
  id: string;
  name: string;
  auth: { apiKey?: unknown; oauth?: unknown };
};

type RuntimeAuthStatus = { configured: boolean; source?: AuthSource; label?: string };

/** ModelRuntime 중 이 서비스가 쓰는 부분만 적은 구조 타입(단위 테스트에서 가짜 런타임을 주입한다). */
export type AuthRuntime = {
  getProviders(): readonly RuntimeProvider[];
  getProviderAuthStatus(providerId: string): RuntimeAuthStatus;
  login(
    providerId: string,
    type: AuthMethod,
    interaction: RuntimeInteraction,
    options?: { signal?: AbortSignal },
  ): Promise<unknown>;
  logout(providerId: string, options?: { signal?: AbortSignal }): Promise<void>;
  settleCredentialWrites(): Promise<void>;
};

export type AuthService = {
  listProviders(): AuthProvider[];
  searchProviders(query: string): AuthProvider[];
  hasAnyLoggedIn(): boolean;
  loginApiKey(providerId: string, key: string): Promise<AuthLoginResult>;
  loginOAuth(providerId: string, emit: (event: AuthEventPayload) => void): Promise<AuthLoginResult>;
  reply(promptId: string, value: string): AuthPromptReplyResult;
  cancel(providerId: string): { ok: boolean };
  logout(providerId: string): Promise<AuthLoginResult>;
  settle(): Promise<void>;
};

type PendingPrompt = {
  attempt: Attempt;
  resolve: (value: string) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
};

type Attempt = {
  providerId: string;
  controller: AbortController;
  pending: Map<string, PendingPrompt>;
};

export type AuthServiceOptions = {
  runtime: AuthRuntime;
  openExternal?: (url: string) => Promise<void> | void;
};

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function abortError(): Error {
  const error = new Error('로그인을 취소했습니다.');
  error.name = 'AbortError';
  return error;
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function toPromptView(promptId: string, prompt: RuntimePrompt): AuthPromptView {
  const base = { promptId, type: prompt.type, message: prompt.message };
  if (prompt.type === 'select') return { ...base, type: 'select', options: prompt.options.map((option) => ({ ...option })) };
  return prompt.placeholder === undefined ? base : { ...base, placeholder: prompt.placeholder };
}

function toNotifyView(event: RuntimeNotify): AuthNotifyView {
  if (event.type === 'info') return { type: 'info', message: event.message };
  if (event.type === 'auth_url') {
    return event.instructions === undefined
      ? { type: 'auth_url', url: event.url }
      : { type: 'auth_url', url: event.url, instructions: event.instructions };
  }
  if (event.type === 'device_code') {
    return {
      type: 'device_code',
      userCode: event.userCode,
      verificationUri: event.verificationUri,
      ...(event.intervalSeconds === undefined ? {} : { intervalSeconds: event.intervalSeconds }),
      ...(event.expiresInSeconds === undefined ? {} : { expiresInSeconds: event.expiresInSeconds }),
    };
  }
  return { type: 'progress', message: event.message };
}

export function createAuthService(options: AuthServiceOptions): AuthService {
  const { runtime, openExternal } = options;
  let promptSeq = 0;
  const active = new Map<string, Attempt>();
  const prompts = new Map<string, PendingPrompt>();

  const providerOf = (providerId: string): RuntimeProvider | undefined => runtime.getProviders().find((provider) => provider.id === providerId);

  const listProviders = (): AuthProvider[] =>
    runtime.getProviders().map((provider) => {
      const status = runtime.getProviderAuthStatus(provider.id);
      const methods: AuthMethod[] = [];
      if (provider.auth.apiKey !== undefined) methods.push('api_key');
      if (provider.auth.oauth !== undefined) methods.push('oauth');
      return {
        id: provider.id,
        name: provider.name,
        methods,
        loggedIn: status.configured,
        source: status.source ?? null,
        label: status.label ?? null,
      };
    });

  const settlePrompt = (entry: PendingPrompt, value: string | null, error: Error | null): void => {
    entry.cleanup();
    if (error !== null) entry.reject(error);
    else entry.resolve(value ?? '');
  };

  const cancelAttempt = (attempt: Attempt, error: Error): void => {
    if (attempt.controller.signal.aborted) return;
    attempt.controller.abort(error);
    for (const entry of [...attempt.pending.values()]) settlePrompt(entry, null, error);
  };

  const createInteraction = (attempt: Attempt, emit: (event: AuthEventPayload) => void): RuntimeInteraction => {
    const prompt = (raw: RuntimePrompt): Promise<string> => {
      if (attempt.controller.signal.aborted) return Promise.reject(abortError());
      const promptId = `auth-prompt-${++promptSeq}`;
      return new Promise<string>((resolve, reject) => {
        const entry: PendingPrompt = {
          attempt,
          resolve,
          reject,
          cleanup: () => {
            attempt.pending.delete(promptId);
            prompts.delete(promptId);
            raw.signal?.removeEventListener('abort', onAbort);
          },
        };
        const onAbort = (): void => {
          settlePrompt(entry, null, abortError());
        };
        attempt.pending.set(promptId, entry);
        prompts.set(promptId, entry);
        raw.signal?.addEventListener('abort', onAbort, { once: true });
        emit({ kind: 'prompt', prompt: toPromptView(promptId, raw) });
      });
    };
    const notify = (event: RuntimeNotify): void => {
      if (event.type === 'auth_url' && openExternal !== undefined) {
        void Promise.resolve(openExternal(event.url)).catch(() => undefined);
      }
      emit({ kind: 'notify', notification: toNotifyView(event) });
    };
    return { prompt, notify };
  };

  const loginApiKey = async (providerId: string, rawKey: string): Promise<AuthLoginResult> => {
    const provider = providerOf(providerId);
    if (provider === undefined) return { ok: false, error: '알 수 없는 제공자입니다.' };
    if (provider.auth.apiKey === undefined) return { ok: false, error: '이 제공자는 API 키 로그인을 지원하지 않습니다.' };
    const key = rawKey.trim();
    if (key === '') return { ok: false, error: 'API 키를 입력하세요.' };
    const controller = new AbortController();
    const interaction: RuntimeInteraction = {
      prompt: () => Promise.resolve(key),
      notify: () => undefined,
    };
    try {
      await runtime.login(providerId, 'api_key', interaction, { signal: controller.signal });
      return { ok: true, providers: listProviders() };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  };

  const loginOAuth = async (providerId: string, emit: (event: AuthEventPayload) => void): Promise<AuthLoginResult> => {
    const provider = providerOf(providerId);
    if (provider === undefined) return { ok: false, error: '알 수 없는 제공자입니다.' };
    if (provider.auth.oauth === undefined) return { ok: false, error: '이 제공자는 OAuth 로그인을 지원하지 않습니다.' };
    if (active.has(providerId)) return { ok: false, error: '이미 로그인을 진행하고 있습니다.' };
    const attempt: Attempt = { providerId, controller: new AbortController(), pending: new Map() };
    active.set(providerId, attempt);
    try {
      await runtime.login(providerId, 'oauth', createInteraction(attempt, emit), { signal: attempt.controller.signal });
      return { ok: true, providers: listProviders() };
    } catch (error) {
      if (attempt.controller.signal.aborted || isAbort(error)) return { ok: false, error: '로그인을 취소했습니다.' };
      return { ok: false, error: errorMessage(error) };
    } finally {
      for (const entry of [...attempt.pending.values()]) settlePrompt(entry, null, abortError());
      attempt.pending.clear();
      active.delete(providerId);
    }
  };

  const reply = (promptId: string, value: string): AuthPromptReplyResult => {
    if (typeof promptId !== 'string' || typeof value !== 'string') return { ok: false, error: '잘못된 요청입니다.' };
    const entry = prompts.get(promptId);
    if (entry === undefined) return { ok: false, error: '응답을 기다리는 질문이 없습니다.' };
    settlePrompt(entry, value, null);
    return { ok: true, error: null };
  };

  const cancel = (providerId: string): { ok: boolean } => {
    const attempt = active.get(providerId);
    if (attempt !== undefined) cancelAttempt(attempt, abortError());
    return { ok: true };
  };

  const logout = async (providerId: string): Promise<AuthLoginResult> => {
    const provider = providerOf(providerId);
    if (provider === undefined) return { ok: false, error: '알 수 없는 제공자입니다.' };
    const status = runtime.getProviderAuthStatus(providerId);
    if (status.source !== undefined && status.source !== 'stored') {
      return { ok: false, error: '환경 변수나 models.json 에서 지정한 자격 증명은 앱에서 로그아웃할 수 없습니다.' };
    }
    try {
      await runtime.logout(providerId);
      return { ok: true, providers: listProviders() };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  };

  return {
    listProviders,
    searchProviders: (query) => {
      const needle = query.trim().toLowerCase();
      if (needle === '') return [];
      return listProviders().filter(
        (provider) => !provider.loggedIn && (provider.name.toLowerCase().includes(needle) || provider.id.toLowerCase().includes(needle)),
      );
    },
    hasAnyLoggedIn: () => listProviders().some((provider) => provider.loggedIn),
    loginApiKey,
    loginOAuth,
    reply,
    cancel,
    logout,
    settle: () => runtime.settleCredentialWrites(),
  };
}

export type FileAuthServiceOptions = {
  authPath: string;
  modelsPath: string;
  openExternal?: (url: string) => Promise<void> | void;
};

/** 실제 `ModelRuntime` 으로 서비스를 만든다. 앱 시작 경로를 막지 않게 필요할 때 부른다. */
export async function createFileAuthService(fileOptions: FileAuthServiceOptions): Promise<AuthService> {
  const { ModelRuntime } = await import('@earendil-works/pi-coding-agent');
  const runtime = await ModelRuntime.create({ authPath: fileOptions.authPath, modelsPath: fileOptions.modelsPath });
  // SAFETY: ModelRuntime 이 AuthRuntime 의 메서드 모양을 모두 제공한다(타입은 패키지 버전에 묶여 느슨하게 적었다).
  return createAuthService({ runtime: runtime as unknown as AuthRuntime, openExternal: fileOptions.openExternal });
}
