/**
 * 세션 상태 문구의 단일 출처. 사이드바의 시각적 숨김 라벨(`shell/Sidebar.tsx`)과
 * 대화 헤더 pill(`views/ChatView.tsx`)이 같은 문구를 쓴다.
 *
 * 문구는 목업 pill 텍스트(mock/index.html:748-750)와 같다. `satisfies` 로 상태 4종이
 * 모두 정의됐는지 컴파일 시점에 보장한다(계약에 상태가 늘면 여기서 먼저 깨진다).
 */
import type { PiSession } from '../../../shared/contract/index.ts';

export const SESSION_STATE_LABEL = {
  running: '실행 중',
  done: '완료',
  idle: '대기',
  failed: '실패',
} satisfies Record<PiSession['state'], string>;
