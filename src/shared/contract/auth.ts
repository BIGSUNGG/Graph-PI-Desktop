/**
 * 제공자 로그인(API 키·OAuth) 계약. 설계 `design-s2s3.md` §3-2.
 * main 이 ModelRuntime 을 소유하고 렌더러는 상태와 진행 이벤트만 받는다 — 토큰·키는 렌더러로 돌려보내지 않는다.
 */
export type AuthMethod = 'api_key' | 'oauth';

export type AuthSource =
  | 'stored'
  | 'runtime'
  | 'environment'
  | 'fallback'
  | 'models_json_key'
  | 'models_json_command';

export type AuthProvider = {
  id: string;
  name: string;
  methods: AuthMethod[];
  loggedIn: boolean;
  /** 자격 증명 출처. `stored` 가 아니면 앱에서 로그아웃할 수 없다. */
  source: AuthSource | null;
  /** 출처 표시 문구(예: 환경 변수 이름). */
  label: string | null;
};

export type AuthProvidersResult = { ok: true; providers: AuthProvider[] } | { ok: false; error: string };

export type AuthLoginResult = { ok: true; providers: AuthProvider[] } | { ok: false; error: string };

export type AuthPromptOption = { id: string; label: string; description?: string };

export type AuthPromptView = {
  promptId: string;
  type: 'text' | 'secret' | 'select' | 'manual_code';
  message: string;
  placeholder?: string;
  options?: AuthPromptOption[];
};

export type AuthNotifyView =
  | { type: 'info'; message: string }
  | { type: 'auth_url'; url: string; instructions?: string }
  | {
      type: 'device_code';
      userCode: string;
      verificationUri: string;
      intervalSeconds?: number;
      expiresInSeconds?: number;
    }
  | { type: 'progress'; message: string };

export type AuthEventPayload =
  | { kind: 'prompt'; prompt: AuthPromptView }
  | { kind: 'notify'; notification: AuthNotifyView };

export type AuthSearchProvidersRequest = { query: string };
export type AuthLoginApiKeyRequest = { providerId: string; key: string };
export type AuthLoginOAuthRequest = { providerId: string };
export type AuthPromptReplyRequest = { promptId: string; value: string };
export type AuthPromptReplyResult = { ok: boolean; error: string | null };
export type AuthCancelRequest = { providerId: string };
export type AuthCancelResult = { ok: boolean };
export type AuthLogoutRequest = { providerId: string };
