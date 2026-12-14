/**
 * 질문 답변 후 세션 재개(수용기준 26). 앱(ipc)과 실측 스크립트가 같은 경로를 쓰도록 여기에 모은다.
 *
 * 계약: 답변이 기록된 뒤 그 세션이 계속 진행하도록 짧은 프롬프트를 보낸다.
 * 살아 있는 터미널이 있으면 거기로 보내고, 없으면 같은 cwd 로 다시 띄운다.
 */
import type { PiSession, QuestionRecord } from '../../../src/shared/contract/index.ts';

/** 답이 기록되지 않은(=`answer === null`) 질문 묶음에 쓰는 기본 문장. */
export const RESUME_PROMPT = '질문에 답변이 기록되었습니다. 기록된 답을 기준으로 계속 진행하세요.';

/** 답이 없는 항목의 표기. */
const NO_ANSWER = '(답 없음)';

/** 답 label 하나의 상한(UTF-16 길이). 넘으면 자르고 '…' 를 붙인다. */
export const MAX_LABEL_CHARS = 300;

/** header 상한(UTF-16 길이). 넘으면 자르고 '…' 를 붙인다. */
export const MAX_HEADER_CHARS = 80;

/**
 * 이 문장 전체의 상한(UTF-16 길이). Windows 명령줄 한도 32767자보다 훨씬 아래로 둔다 —
 * 결과는 Orca CLI 인자(`--text`·`--prompt`)가 되고, AI-02 부터는 사용자가 직접 입력한 답이 들어온다.
 */
export const MAX_PROMPT_CHARS = 2000;

/** 답을 줄였을 때 문장 끝에 붙는 안내. 이 꼬리까지 포함해 `MAX_PROMPT_CHARS` 안에 들어간다. */
export const TRUNCATED_TAIL = ' (긴 답은 줄였습니다 — 전체 답은 하네스 CLI show 로 확인하세요)';

/** 문장 뼈대. 자를 때 본문 예산을 계산하려고 상수로 둔다. */
const PROMPT_HEAD = '질문에 답변이 기록되었습니다 — ';
const PROMPT_TAIL = '. 이 답을 기준으로 계속 진행하세요.';
const PAIR_SEPARATOR = ' · ';
/** 답이 없을 때 쓰는 고정문의 첫 문장. 남은 질문 수를 붙일 때 `RESUME_PROMPT` 대신 이 뼈대를 쓴다. */
const NO_ANSWER_HEAD = '질문에 답변이 기록되었습니다';

/**
 * 꼬리 문장. 남은 질문이 있으면 "계속 진행" 대신 그 수를 알려 모두 답한 뒤 진행하게 한다(0 이면 기존 문장).
 */
function resumeTail(remaining: number): string {
  return remaining > 0
    ? `. 아직 답을 기다리는 질문이 ${remaining}건 남았습니다 — 모두 답을 받은 뒤 진행하세요.`
    : PROMPT_TAIL;
}

/** 문자열이 아니면 '' 로 다룬다. 구버전·손상 레코드에서 throw 하면 답은 이미 기록됐는데 재개만 실패한다. */
function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** 서로게이트 쌍의 중간인지(상위 서로게이트가 마지막 코드 단위로 남았는지). */
function isLoneHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/** UTF-16 길이로 자르고 '…' 를 붙인다. 서로게이트 쌍 중간에서는 한 단위 물러서 깨진 문자를 만들지 않는다. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = text.slice(0, Math.max(max, 0));
  if (cut !== '' && isLoneHighSurrogate(cut.charCodeAt(cut.length - 1))) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/** 상한을 넘는 본문을 예산 안으로 자른다. 잘린 끝에 남은 구분자·공백을 지운 뒤 '…' 를 붙인다. */
function clipBody(body: string, budget: number): string {
  if (body.length <= budget) return body;
  let cut = body.slice(0, Math.max(budget, 0));
  if (cut !== '' && isLoneHighSurrogate(cut.charCodeAt(cut.length - 1))) cut = cut.slice(0, -1);
  return `${cut.replace(/\s*·\s*$/, '').trimEnd()}…`;
}

/**
 * PTY 입력에서 제어 바이트로 해석될 수 있는 문자: C0(U+0000–U+001F)와 DEL·C1(U+007F–U+009F)인지.
 * header·질문·label 은 에이전트 하네스 CLI 가 쓴 질문 레코드에서 오고, 앞으로는 사용자가 직접 입력한
 * 답(AI-02)도 들어오므로 신뢰 경계다. `\s` 는 U+0085·U+009B 를 포함하지 않아 이것만으로는 부족하다.
 * 제어 문자를 정규식 리터럴에 넣지 않으려고 코드포인트로 판정한다.
 */
function isControlCode(code: number): boolean {
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

/**
 * 한 줄로 접는다. 이 문장은 Orca 터미널 입력으로 들어가므로 `\x03`(Ctrl+C)·ESC 시퀀스·CSI 같은
 * 제어 문자가 그대로 닿으면 중간 제출·화면 조작이 된다. 그래서 먼저 제어 문자를 공백으로 바꾸고,
 * 이어서 줄바꿈·연속 공백을 공백 하나로 접는다. ESC 뒤에 남는 `[31m` 같은 글자는 보이는 글자이므로
 * 그대로 둔다 — 지워야 하는 것은 제어 바이트뿐이다. 답·header·질문 모두 여기를 거친다.
 */
export function oneLine(text: string): string {
  const spaced = Array.from(text, (ch) => (isControlCode(ch.codePointAt(0) ?? 0) ? ' ' : ch)).join('');
  return spaced.replace(/\s+/g, ' ').trim();
}

/**
 * `answer` 는 `{ [item.header]: [option.label, ...] }` 로 기록된다(렌더러 QuestionCards).
 * `bridge.ts` 는 이 값을 캐스팅만 하므로 손상 레코드에서 값이 배열이 아니거나 원소가 문자열이 아닐 수 있다:
 * 그때는 그 항목을 `(답 없음)` 으로 남기고 throw 하지 않는다(label 은 상한에서 자른다).
 */
function answerLabels(question: QuestionRecord, header: string): string[] {
  if (question.answer === null || typeof question.answer !== 'object') { return []; }
  const labels = (question.answer as Record<string, unknown>)[header];
  if (!Array.isArray(labels)) { return []; }
  return labels
    .map((label) => oneLine(asText(label)))
    .filter((label) => label !== '')
    .map((label) => clip(label, MAX_LABEL_CHARS));
}

/**
 * 답변을 세션에 되돌려 주는 한 줄. `질문에 답변이 기록되었습니다 — 「헤더」: 답 · 「헤더2」: 답.
 * 이 답을 기준으로 계속 진행하세요.` 형태이며, 답이 없는 항목은 `(답 없음)` 으로 남긴다.
 * `answer` 가 null 이면 기존 고정 문장을 그대로 쓴다.
 *
 * `remaining` 은 같은 세션에서 이 질문 말고 아직 답을 기다리는 질문 수다(ipc 가 기록 전 스냅샷에서 센다).
 * 0 보다 크면 "계속 진행" 대신 그 수를 알려 모두 답한 뒤 진행하게 한다. 정수가 아니거나 음수면 0 으로 본다.
 *
 * 제어 문자 불변식: 이 결과는 PTY 입력으로 그대로 들어간다. 문장에 끼는 동적 값(header·질문·label)은
 * 전부 `oneLine` 을 거치고 고정 문구는 리터럴이므로, 결과에 제어 문자는 남지 않는다. 동적 값을
 * 새로 넣을 때도 반드시 `oneLine` 을 거치게 한다(별도 후처리 없이 지키는 단일 관문).
 */
export function resumePrompt(question: QuestionRecord, remaining = 0): string {
  // 수는 레코드에서 세지만 방어적으로 정수·양수만 받는다(재개 자체를 막지 않는다).
  const pending = Number.isInteger(remaining) && remaining > 0 ? remaining : 0;
  const tail = resumeTail(pending);
  // questions 가 배열이 아니면(손상 레코드) 기존 고정 문장으로 대신한다.
  const questions = Array.isArray(question.questions) ? question.questions : [];
  if (question.answer === null || questions.length === 0) {
    return pending === 0 ? RESUME_PROMPT : `${NO_ANSWER_HEAD}${tail}`;
  }
  const pairs = questions.map((item, index) => {
    // header·question 이 문자열이 아니면 '' 로 다룬다(throw 하면 재개가 통째로 실패한다).
    const header = asText(item?.header);
    const title = clip(oneLine(header) || oneLine(asText(item?.question)) || `질문 ${index + 1}`, MAX_HEADER_CHARS);
    const labels = answerLabels(question, header);
    const answer = labels.length === 0 ? NO_ANSWER : labels.join(', ');
    return `「${title}」: ${answer}`;
  });
  const sentence = `${PROMPT_HEAD}${pairs.join(PAIR_SEPARATOR)}${tail}`;
  if (sentence.length <= MAX_PROMPT_CHARS) { return sentence; }
  // 상한을 넘으면 뒤쪽 답부터 버린다: 본문을 예산만큼만 앞에서 자르고(가장 단순·결정적) 꼬리를 붙인다.
  // 예산 = 상한 - 고정 문구 - 꼬리(남은 질문 수 자릿수 포함) - 잘랐다는 표시('…') 1자.
  const budget = MAX_PROMPT_CHARS - PROMPT_HEAD.length - tail.length - TRUNCATED_TAIL.length - 1;
  const body = clipBody(pairs.join(PAIR_SEPARATOR), budget);
  return `${PROMPT_HEAD}${body}${tail}${TRUNCATED_TAIL}`;
}

export type ResumeOrca = {
  sendPrompt(terminalId: string, text: string): Promise<{ ok: boolean; error?: string }>;
};

export type ResumeInput = {
  session: Pick<PiSession, 'worktreeId' | 'model'>;
  /** 그 세션의 살아 있는 터미널 id. 없으면 null. */
  terminalId: string | null;
  /** 이번 재개로 보낼 한 줄. 보통 `resumePrompt(question)` 결과. */
  prompt: string;
};

export async function resumeSession(
  orca: ResumeOrca,
  input: ResumeInput,
): Promise<{ ok: boolean; error?: string }> {
  if (input.terminalId === null) {
    return { ok: false, error: '재개할 터미널이 없습니다.' };
  }
  const sent = await orca.sendPrompt(input.terminalId, input.prompt);
  return sent.ok ? { ok: true } : { ok: false, error: sent.error ?? '재개 프롬프트 전송 실패' };
}
