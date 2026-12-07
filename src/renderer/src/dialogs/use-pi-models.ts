/**
 * 모델 목록 읽기 훅 — 앱 설정·새 세션·워크트리 추가 대화상자가 같은 출처(`models:pi`, `pi --list-models`)를 쓴다(UX-15).
 * 대화상자가 열릴 때 한 번 읽는다. 첫 실행은 오래 걸릴 수 있어(Electron 첫 실행 약 21초) 호출한 쪽이 `loading` 에도 화면을 막지 않는다.
 * 메인이 앱 시작 때 미리 읽고(`src/main/index.ts`) 첫 성공 결과를 캐시하므로(`createPiModelLister`) 렌더러는 따로 캐시하지 않는다.
 */
import { useEffect, useState } from 'react';

export type PiModelList =
  | { kind: 'loading' }
  | { kind: 'ready'; ids: readonly string[] }
  | { kind: 'failed'; error: string };

export function usePiModels(): PiModelList {
  const [list, setList] = useState<PiModelList>({ kind: 'loading' });

  useEffect(() => {
    const api = window.api;
    if (api === undefined) {
      setList({ kind: 'failed', error: '앱 API 를 사용할 수 없습니다' });
      return;
    }
    let alive = true;
    api
      .invoke('models:pi', undefined)
      .then((result) => {
        if (!alive) return;
        setList(result.ok ? { kind: 'ready', ids: result.models.map((model) => model.id) } : { kind: 'failed', error: result.error });
      })
      .catch(() => {
        if (alive) setList({ kind: 'failed', error: '모델 목록을 읽지 못했습니다' });
      });
    return () => {
      alive = false;
    };
  }, []);

  return list;
}
