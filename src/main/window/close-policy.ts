/** 창 닫기 동작(결정 100) 판정. ask=대화상자, tray=숨기기, quit=종료. */
import type { CloseAction, CloseChoiceRequest } from '../../shared/contract/index.ts';

export type CloseDecision = 'ask' | 'hide' | 'quit';

export function decideClose(setting: CloseAction): CloseDecision {
  if (setting === 'tray') return 'hide';
  if (setting === 'quit') return 'quit';
  return 'ask';
}

/** 대화상자에서 "다시 묻지 않기" 를 골랐을 때 저장할 설정값. 저장하지 않으면 null. */
export function rememberedCloseAction(request: CloseChoiceRequest): CloseAction | null {
  if (!request.remember) return null;
  if (request.action === 'tray' || request.action === 'quit') return request.action;
  return null;
}

/** 트레이 메뉴에서 종료할 때 실행 중 세션이 있으면 확인 문구를 돌려준다. 없으면 확인 없이 종료한다. */
export function trayQuitWarning(count: number): { title: string; detail: string } | null {
  if (count <= 0) return null;
  return {
    title: '앱을 종료할까요?',
    detail: `실행 중 ${count}개 세션이 종료됩니다. 다음 시작 때 자동으로 이어집니다.`,
  };
}
