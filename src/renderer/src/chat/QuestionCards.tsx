/**
 * 에이전트 질문 카드. 하네스 `questions` 중 `status === 'pending'` 인 묶음만 그리고,
 * 답을 보내면 그 묶음을 로컬에서 즉시 지운다(하네스 푸시가 오기 전에도 카드가 사라진다).
 *
 * 수용기준 22: 같은 질문이 (a) 인스펙터 카드(`variant="panel"`, 목업 `.sup-question`)와
 * (b) 채팅 인라인(`variant="inline"`, 목업 `.chat-question`)에 동시에 보여야 한다.
 * 두 변형은 목업 `questionHTML(q, compact)`(mock/index.html:1560-1571)의 두 갈래와 같다.
 */
import { useState, type ReactElement } from 'react';
import type { QuestionItem, QuestionRecord } from '../../../shared/contract/index.ts';
import { useApp } from '../state/hooks.ts';
import { readApi } from './MessageStream.tsx';

export type QuestionCardsProps = {
  sessionId: string | null;
  /** `inline` = 채팅 인라인, `panel` = 인스펙터 카드. 기본은 기존 동작(인라인). */
  variant?: 'inline' | 'panel';
};

export function QuestionCards(props: QuestionCardsProps): ReactElement | null {
  const { harness } = useApp();
  const [answered, setAnswered] = useState<Record<string, true>>({});
  const [error, setError] = useState<string | null>(null);
  const variant = props.variant ?? 'inline';

  /**
   * 선택지 클릭(단일 선택)이나 `답하기`(다중 선택) = 그 질문의 답. 계약 `QuestionItem` 에는 id 가 없어 `header` 를 키로 쓴다
   * (task 지시의 `{[questionId]: [label]}` 형태). 성공하면 카드를 숨기고 `true`, 실패하면 오류를 남기고 `false` 를 돌려준다.
   */
  const answer = async (record: QuestionRecord, item: QuestionItem, labels: string[]): Promise<boolean> => {
    const client = readApi();
    if (client === null) return false;
    try {
      const result = await client.invoke('harness:answer', {
        questionId: record.id,
        answer: { [item.header]: labels },
      });
      if (!result.ok) {
        setError(result.error ?? '답변을 보내지 못했습니다.');
        return false;
      }
      setError(null);
      setAnswered((prev) => ({ ...prev, [record.id]: true }));
      return true;
    } catch {
      setError('답변을 보내지 못했습니다.');
      return false;
    }
  };

  if (harness === null || harness.availability !== 'ok') return null;

  const pending = harness.questions.filter(
    (question) =>
      question.status === 'pending' &&
      answered[question.id] !== true &&
      (props.sessionId === null || question.sessionId === props.sessionId),
  );
  if (pending.length === 0) return null;

  const panel = variant === 'panel';

  return (
    <>
      {pending.map((record) => (
        <QuestionCardBody key={record.id} record={record} panel={panel} onAnswer={(item, labels) => answer(record, item, labels)} />
      ))}
      {error === null ? null : <div className="status err">{error}</div>}
    </>
  );
}

/**
 * 질문 카드 하나(대기 중). 인스펙터·채팅 인라인과 Bots 방이 같은 모양을 쓴다(Bots 방은 `answer` 를 자기 방식으로 보낸다).
 * `panel` 은 인스펙터 카드, 아니면 채팅 인라인 카드다.
 */
export function QuestionCardBody(props: {
  record: QuestionRecord;
  panel: boolean;
  onAnswer: (item: QuestionItem, labels: string[]) => Promise<boolean>;
}): ReactElement {
  const { record, panel } = props;
  // 질문 index 별로 고른 선택지와 보내는 중 잠금을 둔다 — 레코드에 질문이 여럿이어도 서로 섞이지 않는다.
  const [picked, setPicked] = useState<Record<number, Record<number, true>>>({});
  const [locked, setLocked] = useState<Record<number, true>>({});

  const isPicked = (itemIndex: number, optionIndex: number): boolean => picked[itemIndex]?.[optionIndex] === true;
  const toggle = (itemIndex: number, optionIndex: number): void => {
    setPicked((prev) => {
      const next = { ...(prev[itemIndex] ?? {}) };
      if (next[optionIndex] === true) delete next[optionIndex];
      else next[optionIndex] = true;
      return { ...prev, [itemIndex]: next };
    });
  };
  const submit = async (item: QuestionItem, itemIndex: number): Promise<void> => {
    if (locked[itemIndex] === true) return;
    // 값은 누른 순서가 아니라 카드에 보이는 선택지 순서다.
    const labels = item.options.filter((_option, optionIndex) => isPicked(itemIndex, optionIndex)).map((option) => option.label);
    if (labels.length === 0) return;
    setLocked((prev) => ({ ...prev, [itemIndex]: true }));
    const ok = await props.onAnswer(item, labels);
    // 성공하면 부모가 카드를 지운다. 실패하면 고른 것을 남겨 다시 보낼 수 있게 잠금만 푼다.
    if (!ok) {
      setLocked((prev) => {
        const next = { ...prev };
        delete next[itemIndex];
        return next;
      });
    }
  };
  return (
    <div
      className={panel ? 'sup-question' : 'chat-question'}
      data-question-id={record.id}
      data-question-session={record.sessionId}
      data-question-variant={panel ? 'panel' : 'inline'}
      data-attention="true"
    >
      {record.questions.map((item, index) => {
        const multi = item.multiSelect === true;
        const sending = multi && locked[index] === true;
        const count = multi ? item.options.filter((_option, optionIndex) => isPicked(index, optionIndex)).length : 0;
        return (
          <div key={`${record.id}-${index}`}>
            <div className={panel ? 'q-h' : 'cq-h'}>? 에이전트 질문 · {item.header}</div>
            <div className={panel ? 'q-t' : 'cq-q'}>
              {item.question}
              {multi ? ' (여러 개 선택)' : null}
            </div>
            <div className="q-opts">
              {item.options.map((option, optionIndex) => {
                const on = multi && isPicked(index, optionIndex);
                return (
                  <button
                    key={`${record.id}-${index}-${option.label}`}
                    type="button"
                    className="q-opt"
                    aria-pressed={multi ? (on ? 'true' : 'false') : undefined}
                    disabled={sending}
                    onClick={() => {
                      if (multi) toggle(index, optionIndex);
                      else void props.onAnswer(item, [option.label]);
                    }}
                  >
                    {multi ? (
                      <span className="q-box" aria-hidden="true">
                        {on ? '☑' : '☐'}
                      </span>
                    ) : null}
                    <b>{option.label}</b>
                    {/* 상태 파일은 봉투만 검증해 description 가 없는 옛 레코드·손으로 고친 줄도 올 수 있다. */}
                    {typeof option.description === 'string' && option.description.trim() !== '' ? ` — ${option.description}` : null}
                  </button>
                );
              })}
            </div>
            {multi ? (
              <button type="button" className="btn primary q-submit" disabled={sending || count === 0} onClick={() => void submit(item, index)}>
                답하기{count === 0 ? '' : ` (${count})`}
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
