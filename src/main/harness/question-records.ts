/**
 * 질문에 답한 레코드 만들기(상태 전이 = 같은 id 의 새 레코드 append). 사용자가 답할 때(`ipc.ts` `answerQuestion`)와
 * 시나리오(`scripts/scenario-project.mjs`)가 같은 함수로 만들어 두 경로의 레코드 모양이 어긋나지 않게 한다.
 */
import type { QuestionRecord } from '../../shared/contract/harness.ts';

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
