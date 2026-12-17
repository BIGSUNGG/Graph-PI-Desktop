import { useCallback, useEffect, useState } from 'react';
import type { AuthProvider } from '../../../shared/contract/auth.ts';
import { invokeApi } from './invoke.ts';

export type AuthProvidersState =
  | { kind: 'loading' }
  | { kind: 'ready'; providers: AuthProvider[] }
  | { kind: 'failed'; error: string };

/** 로그인된 제공자 목록(계약 `auth:providers`). 모델 선택기의 경고 표시와 설정 > 로그인 탭이 읽는다. */
export function useAuthProviders(): { state: AuthProvidersState; reload: () => void } {
  const [state, setState] = useState<AuthProvidersState>({ kind: 'loading' });
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let alive = true;
    void invokeApi('auth:providers', undefined).then((result) => {
      if (!alive) return;
      if (result === null) {
        setState({ kind: 'failed', error: '요청을 보내지 못했습니다.' });
        return;
      }
      if (!result.ok) {
        setState({ kind: 'failed', error: result.error });
        return;
      }
      setState({ kind: 'ready', providers: result.providers });
    });
    return () => {
      alive = false;
    };
  }, [revision]);

  const reload = useCallback((): void => {
    setRevision((value) => value + 1);
  }, []);
  return { state, reload };
}
