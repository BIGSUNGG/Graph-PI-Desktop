/** 방 전달·재개가 함께 쓰는 실패 문구. `service.ts` 와 `resume.ts` 가 서로를 부르지 않도록 한곳에 둔다. */
export const NO_SESSION_MESSAGE = '받는 세션이 없습니다';
export const NO_TERMINAL_MESSAGE = '실행 중인 받는 세션의 터미널을 찾을 수 없습니다';
export const NO_CWD_MESSAGE = '받는 세션의 작업 경로를 알 수 없습니다';

/** 답은 이미 기록됐지만 질문한 세션을 이어 가지 못했을 때 입력창에 알리는 문구(검토 M-2). */
export const answerResumeFailedMessage = (reason: string): string => `답은 기록했지만 세션을 이어 가지 못했습니다: ${reason}`;
