/**
 * 질문에 답한 레코드 만들기(상태 전이 = 같은 id 의 새 레코드 append). 사용자가 답할 때(`ipc.ts` `answerQuestion`)와
 * 시나리오(`scripts/scenario-project.mjs`)가 같은 함수로 만들어 두 경로의 레코드 모양이 어긋나지 않게 한다.
 */
import type { QuestionRecord } from '../../shared/contract/harness.ts';
import { countPending } from '../state/question-counts.ts';

/**
 * `question` 에 `answer` 를 적은 새 레코드. seq 는 같은 범위의 질문 레코드(`siblings`) 최대값 다음 번호다.
 * 나머지 필드(`writer`·`sessionId` 등)는 질문 그대로 둔다.
 */
export function answeredQuestion(
  question: QuestionRecord,
  siblings: readonly QuestionRecord[],
  answer: Record<string, string[]>,
  at: string,
): QuestionRecord {
  return {
    ...question,
    seq: Math.max(...siblings.map((item) => item.seq), 0) + 1,
    status: 'answered',
    answer,
    answeredAt: at,
  };
}

/**
 * `question` 을 뺀 같은 세션의 대기 질문 수. 재개문의 "아직 답을 기다리는 질문 N건" 이 쓴다.
 * 범위는 호출자가 넘긴 배열이 정한다(그룹이면 그 그룹 스냅샷, 프로젝트면 그 프로젝트 스냅샷).
 * `pending` 판정은 `countPending` 한 곳에 둔다(중복 정의 금지).
 */
export function pendingSiblings(questions: readonly QuestionRecord[], question: QuestionRecord): number {
  return countPending(
    questions.filter((item) => item.id !== question.id && item.sessionId === question.sessionId),
  );
}
