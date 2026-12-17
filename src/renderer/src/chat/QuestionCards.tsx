/**
 * 에이전트 질문 카드. 하네스 `questions` 중 `status === 'pending'` 인 묶음만 그리고,
 * 답을 보내면 그 묶음을 로컬에서 즉시 지운다(하네스 푸시가 오기 전에도 카드가 사라진다).
 *
 * 수용기준 22: 같은 질문이 (a) 인스펙터 카드(`variant="panel"`, 목업 `.sup-question`)와
 * (b) 채팅 인라인(`variant="inline"`, 목업 `.chat-question`)에 동시에 보여야 한다.
 * 두 변형은 목업 `questionHTML(q, compact)`(mock/index.html:1560-1571)의 두 갈래와 같다.
 */
import { borderVars, colorVars, radiusVars, textSizeVars } from '@astryxdesign/core/theme/tokens.stylex';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import { Button } from '@astryxdesign/core';
import type { QuestionItem, QuestionRecord } from '../../../shared/contract/index.ts';
import { useApp } from '../state/hooks.ts';
import { cx } from '../styles/cx.ts';
import { readApi } from './MessageStream.tsx';
import { askerRoleLabel } from './asker-role.ts';
import { atoms } from '../styles/atoms.stylex.ts';

/**
 * 목업 `.sup-question`(인스펙터 카드)·`.chat-question`(채팅·방 인라인 카드) 계열 규칙의 모양.
 * 카드·`.q-opt`·`.q-submit` 등은 표식 클래스 대신 StyleX 로 옮겼고, 질문 카드 컨테이너 클래스
 * (`sup-question`·`chat-question`)만 e2e 선택자라 남긴다.
 */
const styles = stylex.create({
  panel: {
    paddingBlock: '9px',
    paddingInline: '10px',
    marginBottom: '10px',
    borderWidth: borderVars['--border-width'],
    borderStyle: 'solid',
    borderColor: colorVars['--color-border-warning'],
    borderRadius: radiusVars['--radius-element'],
    backgroundColor: colorVars['--color-warning-muted'],
  },
  inline: {
    marginBlock: '7px',
    paddingBlock: '8px',
    paddingInline: '9px',
    borderWidth: borderVars['--border-width'],
    borderStyle: 'solid',
    borderColor: colorVars['--color-border-warning'],
    borderRadius: radiusVars['--radius-element'],
    backgroundColor: colorVars['--color-warning-muted'],
  },
  headingPanel: {
    display: 'flex',
    gap: '6px',
    alignItems: 'center',
    marginBottom: '4px',
    fontSize: '10.5px',
    color: colorVars['--color-text-warning'],
  },
  headingInline: { marginBottom: '3px', fontSize: '9px', color: colorVars['--color-text-warning'] },
  question: { marginBottom: '7px', fontSize: '11.5px', lineHeight: 1.45 },
  questionInline: { marginBottom: '6px', fontSize: '11px', lineHeight: 1.4 },
  options: { display: 'flex', flexDirection: 'column', gap: '5px' },
  optionsInline: { display: 'flex', flexWrap: 'wrap', gap: '4px' },
  option: {
    justifyContent: 'flex-start',
    width: '100%',
    maxWidth: '100%',
    height: 'auto',
    textAlign: 'left',
    whiteSpace: 'normal',
  },
  box: { marginRight: '3px', color: colorVars['--color-text-warning'] },
  submit: { alignSelf: 'flex-start', marginTop: '6px' },
  error: { fontSize: textSizeVars['--font-size-xs'], color: colorVars['--color-text-error'] },
});

/**
 * 질문 카드의 고른 선택지·보내는 중 잠금·보내기 오류. 목업 `state.askSel`(mock/index.html:1790·1810)처럼 카드 컴포넌트가 아니라
 * 질문 레코드에 붙여 두어, 화면(Bots·보드·채팅)을 옮겼다 돌아와도 같은 질문은 같은 선택과 오류를 보인다.
 * 성공하면 그 레코드의 기록을 지우고, 실패하면 고른 것과 오류를 남긴 채 잠금만 푼다.
 */
type CardPickState = {
  picked: Record<number, Record<number, true>>;
  locked: Record<number, true>;
  /** 질문 index 별 보내기 오류. 카드가 다시 붙어도(다른 화면·답변함 카드) 그 자리에서 보여 준다. */
  errors: Record<number, string>;
};
const EMPTY_CARD_STATE: CardPickState = { picked: {}, locked: {}, errors: {} };
const cardStates = new Map<string, CardPickState>();
const cardListeners = new Set<() => void>();
function subscribeCardState(listener: () => void): () => void {
  cardListeners.add(listener);
  return () => {
    cardListeners.delete(listener);
  };
}
function cardStateOf(recordId: string): CardPickState {
  return cardStates.get(recordId) ?? EMPTY_CARD_STATE;
}
function setCardState(recordId: string, state: CardPickState): void {
  cardStates.set(recordId, state);
  for (const listener of cardListeners) listener();
}
function clearCardState(recordId: string): void {
  if (!cardStates.delete(recordId)) return;
  for (const listener of cardListeners) listener();
}

export type QuestionCardsProps = {
  sessionId: string | null;
  /** `inline` = 채팅 인라인, `panel` = 인스펙터 카드. 기본은 기존 동작(인라인). */
  variant?: 'inline' | 'panel';
};

export function QuestionCards(props: QuestionCardsProps): ReactElement | null {
  const { harness, status, sessionsByGroup, projectSessions } = useApp();
  const [answered, setAnswered] = useState<Record<string, true>>({});
  const variant = props.variant ?? 'inline';

  /**
   * 선택지 클릭(단일 선택)이나 `답하기`(다중 선택) = 그 질문의 답. 계약 `QuestionItem` 에는 id 가 없어 `header` 를 키로 쓴다
   * (task 지시의 `{[questionId]: [label]}` 형태). 성공하면 카드를 숨기고 `null`, 실패하면 카드가 보여 줄 오류 문구를 돌려준다.
   * 오류는 카드(레코드) 저장소가 들고 있어, 화면을 옮겼다 돌아와 새로 붙은 카드에서도 같은 자리에 보인다.
   */
  const answer = async (record: QuestionRecord, item: QuestionItem, labels: string[]): Promise<string | null> => {
    const client = readApi();
    if (client === null) return '답변을 보내지 못했습니다.';
    try {
      const result = await client.invoke('harness:answer', {
        questionId: record.id,
        answer: { [item.header]: labels },
      });
      if (!result.ok) return result.error ?? '답변을 보내지 못했습니다.';
      setAnswered((prev) => ({ ...prev, [record.id]: true }));
      return null;
    } catch {
      return '답변을 보내지 못했습니다.';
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
  const roleSources = { projects: status?.projects ?? [], sessionsByGroup, projectSessions };

  return (
    <>
      {pending.map((record) => (
        <QuestionCardBody
          key={record.id}
          record={record}
          panel={panel}
          askerRole={askerRoleLabel(record.sessionId, roleSources)}
          onAnswer={(item, labels) => answer(record, item, labels)}
        />
      ))}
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
  /** 질문한 세션의 역할 라벨. 모르면 `null` 이고 머리에는 기존 '에이전트' 가 보인다. */
  askerRole: string | null;
  /** 성공하면 `null`, 실패하면 카드에 보여 줄 오류 문구. */
  onAnswer: (item: QuestionItem, labels: string[]) => Promise<string | null>;
}): ReactElement {
  const { record, panel, askerRole } = props;
  // 질문 index 별 고른 선택지·보내는 중 잠금은 레코드 기준 공유 저장소에 있다(레코드에 질문이 여럿이어도 섞이지 않는다).
  const state = useSyncExternalStore(subscribeCardState, () => cardStateOf(record.id));
  const focusAfterUnlock = useRef<number | null>(null);
  const submitButtons = useRef<Record<number, HTMLButtonElement | null>>({});

  // 실패로 잠금이 풀리면 그 질문의 `답하기` 로 포커스를 돌려놓는다(카드가 아직 화면에 있을 때만).
  useEffect(() => {
    const index = focusAfterUnlock.current;
    if (index === null || state.locked[index] === true) return;
    focusAfterUnlock.current = null;
    const button = submitButtons.current[index];
    if (button != null && button.isConnected) button.focus();
  }, [state]);

  const isPicked = (itemIndex: number, optionIndex: number): boolean => state.picked[itemIndex]?.[optionIndex] === true;
  const toggle = (itemIndex: number, optionIndex: number): void => {
    const current = cardStateOf(record.id);
    const next = { ...(current.picked[itemIndex] ?? {}) };
    if (next[optionIndex] === true) delete next[optionIndex];
    else next[optionIndex] = true;
    setCardState(record.id, { ...current, picked: { ...current.picked, [itemIndex]: next } });
  };
  /** 그 질문 index 의 오류만 남긴다(다른 질문의 오류는 그대로). */
  const keepError = (itemIndex: number, message: string): void => {
    const current = cardStateOf(record.id);
    setCardState(record.id, { ...current, errors: { ...current.errors, [itemIndex]: message } });
  };
  /** 그 질문 index 의 오류만 지운다(다른 질문의 오류는 그대로). 다시 보내기 시작하거나 성공할 때 쓴다. */
  const dropError = (itemIndex: number): void => {
    const current = cardStateOf(record.id);
    if (current.errors[itemIndex] === undefined) return;
    const errors = { ...current.errors };
    delete errors[itemIndex];
    setCardState(record.id, { ...current, errors });
  };
  /** 단일 선택: 선택지를 누르는 즉시 보낸다. 잠금 없이, 결과만 카드에 남긴다. */
  const answerOne = async (item: QuestionItem, itemIndex: number, label: string): Promise<void> => {
    // 다시 보내기 시작하면 그 질문의 지난 오류는 지운다(다중 선택 submit 과 같다).
    dropError(itemIndex);
    const error = await props.onAnswer(item, [label]);
    if (error !== null) keepError(itemIndex, error);
  };
  const submit = async (item: QuestionItem, itemIndex: number): Promise<void> => {
    // 누른 순간의 저장소를 다시 읽는다(다른 화면이 먼저 바꿨을 수 있다).
    const current = cardStateOf(record.id);
    if (current.locked[itemIndex] === true) return;
    // 값은 누른 순서가 아니라 카드에 보이는 선택지 순서다.
    const labels = item.options
      .filter((_option, optionIndex) => current.picked[itemIndex]?.[optionIndex] === true)
      .map((option) => option.label);
    if (labels.length === 0) return;
    // 다시 보내기 시작하면 그 질문의 지난 오류는 지운다.
    dropError(itemIndex);
    const startable = cardStateOf(record.id);
    setCardState(record.id, { ...startable, locked: { ...startable.locked, [itemIndex]: true } });
    const error = await props.onAnswer(item, labels);
    if (error === null) {
      clearCardState(record.id);
      return;
    }
    // 실패: 고른 것과 오류는 남기고 잠금만 풀어 다시 보낼 수 있게 한다. 같은 레코드를 그리는 다른 화면도 함께 풀린다.
    const after = cardStateOf(record.id);
    if (after.locked[itemIndex] !== true) return;
    const locked = { ...after.locked };
    delete locked[itemIndex];
    focusAfterUnlock.current = itemIndex;
    setCardState(record.id, { ...after, locked, errors: { ...after.errors, [itemIndex]: error } });
  };
  return (
    <div
      className={cx(panel ? 'sup-question' : 'chat-question', panel ? styles.panel : styles.inline)}
      data-question-id={record.id}
      data-question-session={record.sessionId}
      data-question-variant={panel ? 'panel' : 'inline'}
      data-attention="true"
    >
      {record.questions.map((item, index) => {
        const multi = item.multiSelect === true;
        const sending = multi && state.locked[index] === true;
        const count = multi ? item.options.filter((_option, optionIndex) => isPicked(index, optionIndex)).length : 0;
        return (
          <div key={`${record.id}-${index}`}>
            <div {...stylex.props(panel ? styles.headingPanel : styles.headingInline)}>? {askerRole ?? '에이전트'} 질문 · {item.header}</div>
            <div {...stylex.props(panel ? styles.question : styles.questionInline)}>
              {item.question}
              {multi ? ' (여러 개 선택)' : null}
            </div>
            <div {...stylex.props(panel ? styles.options : styles.optionsInline)}>
              {item.options.map((option, optionIndex) => {
                const on = multi && isPicked(index, optionIndex);
                // 상태 파일은 봉투만 검증해 description 가 없는 옛 레코드·손으로 고친 줄도 올 수 있다.
                const description =
                  typeof option.description === 'string' && option.description.trim() !== '' ? option.description : '';
                // 접근 가능한 이름은 화면에 보이는 문구 그대로다(e2e 가 `web — 프런트엔드` 로 집는다).
                const name = description === '' ? option.label : `${option.label} — ${description}`;
                return (
                  <Button
                    key={`${record.id}-${index}-${option.label}`}
                    variant="secondary"
                    size="sm"
                    xstyle={styles.option}
                    label={name}
                    aria-pressed={multi ? on : undefined}
                    isDisabled={sending}
                    onClick={() => {
                      if (multi) toggle(index, optionIndex);
                      else void answerOne(item, index, option.label);
                    }}
                  >
                    {multi ? (
                      <span aria-hidden="true" {...stylex.props(styles.box)}>
                        {on ? '☑' : '☐'}
                      </span>
                    ) : null}
                    <b>{option.label}</b>
                    {description === '' ? null : ` — ${description}`}
                  </Button>
                );
              })}
            </div>
            {multi ? (
              <Button
                ref={(element) => {
                  submitButtons.current[index] = element;
                }}
                type="button"
                variant="primary"
                size="sm"
                xstyle={styles.submit}
                label={count === 0 ? '답하기' : `답하기 (${count})`}
                isDisabled={sending || count === 0}
                onClick={() => void submit(item, index)}
              />
            ) : null}
          </div>
        );
      })}
      {Object.entries(state.errors).map(([itemIndex, message]) => (
        <div key={itemIndex} className={cx('status err', styles.error)} role="alert">
          {message}
        </div>
      ))}
    </div>
  );
}

/**
 * 질문 레코드에 남은 보내기 오류. 대기 카드는 `QuestionCardBody` 가, 이미 답변함으로 바뀐 레코드는 Bots 방이 이걸로 보여 준다
 * (재개 실패처럼 답은 기록됐지만 오류가 남은 경우 카드가 바뀌어도 사용자가 알 수 있어야 한다).
 */
export function AnswerError(props: { recordId: string }): ReactElement | null {
  const errors = useSyncExternalStore(subscribeCardState, () => cardStateOf(props.recordId).errors);
  const message = Object.values(errors)[0] ?? null;
  return message === null ? null : (
    <div className={cx('status err', atoms.status, atoms.statusErr)} role="alert">
      {message}
    </div>
  );
}
