import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { QuestionItem, QuestionRecord } from '../../shared/contract/harness.ts'
import {
  MAX_HEADER_CHARS,
  MAX_LABEL_CHARS,
  MAX_PROMPT_CHARS,
  RESUME_PROMPT,
  TRUNCATED_TAIL,
  resumePrompt,
  resumeSession,
  type ResumeOrca,
} from './resume.ts'

function item(overrides: Partial<QuestionItem>): QuestionItem {
  return {
    header: '헤더',
    question: '어느 쪽으로 진행할까요?',
    multiSelect: false,
    options: [],
    ...overrides,
  }
}

function record(overrides: Partial<QuestionRecord>): QuestionRecord {
  return {
    type: 'question',
    id: 'q-1',
    groupId: 'g1',
    seq: 1,
    at: '2026-11-26T12:00:00.000Z',
    schemaVersion: 1,
    writer: 'hub',
    sessionId: 'sess-1',
    sequence: 1,
    questions: [item({})],
    status: 'answered',
    answer: { 헤더: ['첫 번째'] },
    createdAt: '2026-11-26T12:00:00.000Z',
    deliveredAt: '2026-11-26T12:00:00.000Z',
    answeredAt: '2026-11-26T12:01:00.000Z',
    answerAppliedAt: null,
    ...overrides,
  }
}

/** 터미널 입력으로 들어가므로 줄바꿈·연속 공백이 없어야 한다. */
function assertSingleLine(text: string): void {
  assert.equal(text.includes('\n'), false, `줄바꿈이 남았다: ${JSON.stringify(text)}`)
  assert.equal(text.includes('\r'), false, `캐리지 리턴이 남았다: ${JSON.stringify(text)}`)
  assert.equal(/\s{2,}/.test(text), false, `연속 공백이 남았다: ${JSON.stringify(text)}`)
}

test('단일 선택 답은 header 와 label 로 한 줄에 담긴다', () => {
  const sentence = resumePrompt(record({ answer: { 헤더: ['첫 번째'] } }))
  assert.equal(
    sentence,
    '질문에 답변이 기록되었습니다 — 「헤더」: 첫 번째. 이 답을 기준으로 계속 진행하세요.',
  )
  assertSingleLine(sentence)
})

test('다중 선택 답은 선택한 label 을 쉼표로 잇는다', () => {
  const sentence = resumePrompt(
    record({
      questions: [item({ header: '범위', multiSelect: true })],
      answer: { 범위: ['메인', '하네스', '문서'] },
    }),
  )
  assert.equal(
    sentence,
    '질문에 답변이 기록되었습니다 — 「범위」: 메인, 하네스, 문서. 이 답을 기준으로 계속 진행하세요.',
  )
  assertSingleLine(sentence)
})

test('질문이 여럿이면 「질문」: 답 쌍을 · 로 잇는다', () => {
  const sentence = resumePrompt(
    record({
      questions: [
        item({ header: '범위' }),
        item({ header: '순서', question: '어느 것을 먼저 할까요?' }),
      ],
      answer: { 범위: ['A'], 순서: ['B'] },
    }),
  )
  assert.equal(
    sentence,
    '질문에 답변이 기록되었습니다 — 「범위」: A · 「순서」: B. 이 답을 기준으로 계속 진행하세요.',
  )
  assertSingleLine(sentence)
})

test('답에 든 줄바꿈·연속 공백은 공백 하나로 접힌다', () => {
  const sentence = resumePrompt(
    record({
      questions: [item({ header: '메모\n정리' })],
      answer: { '메모\n정리': ['첫 줄\n\n둘째   줄'] },
    }),
  )
  assertSingleLine(sentence)
  assert.equal(sentence.includes('첫 줄 둘째 줄'), true, sentence)
  assert.equal(sentence.includes('메모 정리'), true, sentence)
})

test('답이 없는 항목은 (답 없음) 으로 남는다', () => {
  const sentence = resumePrompt(
    record({
      questions: [item({ header: '범위' }), item({ header: '순서' })],
      answer: { 범위: ['A'] },
    }),
  )
  assert.equal(
    sentence,
    '질문에 답변이 기록되었습니다 — 「범위」: A · 「순서」: (답 없음). 이 답을 기준으로 계속 진행하세요.',
  )
  assertSingleLine(sentence)
})

test('answer 가 null 이면 기존 고정 문장을 그대로 쓴다', () => {
  const sentence = resumePrompt(record({ answer: null }))
  assert.equal(sentence, RESUME_PROMPT)
  assertSingleLine(sentence)
})

test('header 가 비면 question 문자열을 제목으로 쓴다', () => {
  const sentence = resumePrompt(
    record({
      questions: [item({ header: '', question: '무엇을 먼저 할까요?' })],
      answer: { '': ['정리부터'] },
    }),
  )
  assert.equal(
    sentence,
    '질문에 답변이 기록되었습니다 — 「무엇을 먼저 할까요?」: 정리부터. 이 답을 기준으로 계속 진행하세요.',
  )
})

/**
 * 이 문장은 PTY 입력으로 들어가므로 제어 바이트(U+0000–U+001F, U+007F–U+009F)가 닿으면 안 된다.
 * 판정은 구현 헬퍼를 재사용하지 않고 여기서 독립적으로 한다(구현과 테스트가 같이 틀리는 것을 막는다).
 * 제어 문자를 정규식 리터럴에 넣지 않으려고 코드포인트로 본다.
 */
function controlCharsIn(text: string): string[] {
  return [...text].filter((ch) => {
    const code = ch.codePointAt(0) ?? 0
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f)
  })
}

function assertNoControl(text: string): void {
  assert.deepEqual(
    controlCharsIn(text).map((ch) => `U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`),
    [],
    `제어 문자가 남았다: ${JSON.stringify(text)}`,
  )
}

test('header·label 의 제어 문자는 PTY 입력 전에 사라지고 보이는 글자는 남는다', () => {
  // \x03=Ctrl+C, \x1b=ESC(뒤의 `[31m` 은 보이는 글자), \u009b=CSI, \x7f=DEL, \u0085=NEL, \r\n=중간 제출 위험
  const header = '범\x03위\r\n정리'
  const label = '첫\x1b[31m번째\u009b선택\x7f!\u0085끝\u009f'
  const sentence = resumePrompt(
    record({
      questions: [item({ header })],
      answer: { [header]: [label] },
    }),
  )
  assertNoControl(sentence)
  assertSingleLine(sentence)
  assert.equal(
    sentence,
    '질문에 답변이 기록되었습니다 — 「범 위 정리」: 첫 [31m번째 선택 ! 끝. 이 답을 기준으로 계속 진행하세요.',
  )
})

test('C0·DEL·C1 제어 문자는 전 범위에서 지워진다', () => {
  const everyControl = [
    ...Array.from({ length: 0x20 }, (_, i) => String.fromCharCode(i)),
    ...Array.from({ length: 0x9f - 0x7f + 1 }, (_, i) => String.fromCharCode(0x7f + i)),
  ].join('')
  const header = `전${everyControl}체`
  const sentence = resumePrompt(
    record({
      questions: [item({ header })],
      answer: { [header]: [`답${everyControl}변`] },
    }),
  )
  assertNoControl(sentence)
  assertSingleLine(sentence)
  assert.equal(
    sentence,
    '질문에 답변이 기록되었습니다 — 「전 체」: 답 변. 이 답을 기준으로 계속 진행하세요.',
  )
})

test('제어 문자만 든 label 은 버려지고 (답 없음) 이 된다', () => {
  const sentence = resumePrompt(
    record({
      questions: [item({ header: '위험' })],
      answer: { 위험: ['\x03\x1b\u009b\x7f\r\n'] },
    }),
  )
  assertNoControl(sentence)
  assertSingleLine(sentence)
  assert.equal(
    sentence,
    '질문에 답변이 기록되었습니다 — 「위험」: (답 없음). 이 답을 기준으로 계속 진행하세요.',
  )
})

test('header 가 제어 문자뿐이면 question 제목으로 되돌아간다', () => {
  const header = '\u0085\x7f\x1b'
  const sentence = resumePrompt(
    record({
      questions: [item({ header, question: '어느 쪽\u009b으로?' })],
      answer: { [header]: ['A'] },
    }),
  )
  assertNoControl(sentence)
  assertSingleLine(sentence)
  assert.equal(
    sentence,
    '질문에 답변이 기록되었습니다 — 「어느 쪽 으로?」: A. 이 답을 기준으로 계속 진행하세요.',
  )
})

/**
 * 코드 단위 열에 짝 없는 서로게이트가 있는지(=잘린 깨진 문자). `isWellFormed` 는 Node 20+ 인데
 * 테스트가 그 버전에 기대지 않도록 직접 센다.
 */
function hasBrokenSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true
      i += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true
    }
  }
  return false
}

test('300자를 넘는 답 label 은 300자 + … 로 자른다', () => {
  const longLabel = 'ㄱ'.repeat(MAX_LABEL_CHARS + 120)
  const sentence = resumePrompt(
    record({ questions: [item({ header: '본문' })], answer: { 본문: [longLabel] } }),
  )
  assert.equal(sentence.includes(`${'ㄱ'.repeat(MAX_LABEL_CHARS)}…`), true, JSON.stringify(sentence))
  assert.equal(sentence.includes('ㄱ'.repeat(MAX_LABEL_CHARS + 1)), false, '상한을 넘는 label 이 남았다')
  assert.equal(sentence.includes(TRUNCATED_TAIL), false, 'label 만 잘랐는데 전체를 줄인 꼬리가 붙었다')
  assertSingleLine(sentence)
})

test('80자를 넘는 header 는 80자 + … 로 자른다', () => {
  const header = 'ㅎ'.repeat(MAX_HEADER_CHARS + 40)
  const sentence = resumePrompt(
    record({ questions: [item({ header })], answer: { [header]: ['A'] } }),
  )
  assert.equal(sentence.includes(`「${'ㅎ'.repeat(MAX_HEADER_CHARS)}…」`), true, JSON.stringify(sentence))
  assert.equal(sentence.includes('ㅎ'.repeat(MAX_HEADER_CHARS + 1)), false)
})

test('전체가 2000자를 넘으면 뒤쪽 답을 줄이고 꼬리를 붙이며 길이는 2000자 이하다', () => {
  const questions = Array.from({ length: 12 }, (_, i) => item({ header: `질문-${i + 1}` }))
  const answer = Object.fromEntries(questions.map((q) => [q.header, ['가'.repeat(400)]]))
  const sentence = resumePrompt(record({ questions, answer }))
  assert.ok(sentence.length <= MAX_PROMPT_CHARS, `길이=${sentence.length}`)
  assert.equal(sentence.endsWith(TRUNCATED_TAIL), true, JSON.stringify(sentence.slice(-80)))
  assert.equal(sentence.startsWith('질문에 답변이 기록되었습니다 — '), true)
  assert.equal(sentence.includes('이 답을 기준으로 계속 진행하세요.'), true)
  // 앞쪽 답은 남고 뒤쪽 답은 사라진다(뒤에서부터 줄인다).
  assert.equal(sentence.includes('질문-1'), true)
  assert.equal(sentence.includes('질문-12'), false)
  assertSingleLine(sentence)
  assertNoControl(sentence)
})

test('자르기 경계가 서로게이트 쌍 중간이면 깨진 문자를 만들지 않는다', () => {
  // 299자 + 이모지 2개: 300번째 코드 단위가 상위 서로게이트라 그대로 자르면 짝이 깨진다.
  const label = `${'a'.repeat(MAX_LABEL_CHARS - 1)}😀😀`
  const sentence = resumePrompt(
    record({ questions: [item({ header: '이모지' })], answer: { 이모지: [label] } }),
  )
  assert.equal(hasBrokenSurrogate(sentence), false, JSON.stringify(sentence))
  assert.equal(sentence.includes(`${'a'.repeat(MAX_LABEL_CHARS - 1)}…`), true, JSON.stringify(sentence))

  // 전체 길이를 줄이는 본문 자르기도 같은 불변식을 지켜야 한다.
  const questions = Array.from({ length: 8 }, (_, i) => item({ header: `이모지-${i + 1}` }))
  const answer = Object.fromEntries(questions.map((q) => [q.header, ['😀'.repeat(200)]]))
  const long = resumePrompt(record({ questions, answer }))
  assert.ok(long.length <= MAX_PROMPT_CHARS, `길이=${long.length}`)
  assert.equal(long.endsWith(TRUNCATED_TAIL), true)
  assert.equal(hasBrokenSurrogate(long), false)
  assertSingleLine(long)
})

test('손상 레코드(header 없음·questions 비배열·answer 값 문자열)는 throw 없이 한 줄이 된다', () => {
  // header 가 undefined: '' 로 다루고 question 을 제목으로, 답은 '' 키로 찾는다.
  const noHeader = { question: '무엇을 먼저 할까요?', multiSelect: false, options: [] } as unknown as QuestionItem
  const first = resumePrompt(record({ questions: [noHeader], answer: { '': ['정리부터'] } }))
  assert.equal(
    first,
    '질문에 답변이 기록되었습니다 — 「무엇을 먼저 할까요?」: 정리부터. 이 답을 기준으로 계속 진행하세요.',
  )
  assertSingleLine(first)

  // questions 가 배열이 아니면 고정 문장.
  assert.equal(
    resumePrompt(record({ questions: '깨짐' as unknown as QuestionItem[] })),
    RESUME_PROMPT,
  )

  // answer 값이 배열이 아니면 그 항목은 (답 없음).
  const answerNotArray = resumePrompt(
    record({
      questions: [item({ header: '범위' })],
      answer: { 범위: '메인' } as unknown as QuestionRecord['answer'],
    }),
  )
  assert.equal(
    answerNotArray,
    '질문에 답변이 기록되었습니다 — 「범위」: (답 없음). 이 답을 기준으로 계속 진행하세요.',
  )

  // label 원소가 문자열이 아니어도 throw 하지 않는다.
  const labelNotString = resumePrompt(
    record({
      questions: [item({ header: '범위' })],
      answer: { 범위: [42, null, 'A'] } as unknown as QuestionRecord['answer'],
    }),
  )
  assert.equal(
    labelNotString,
    '질문에 답변이 기록되었습니다 — 「범위」: A. 이 답을 기준으로 계속 진행하세요.',
  )
})

test('resumeSession 은 받은 한 줄을 살아 있는 터미널로 보낸다', async () => {
  const sent: { terminalId: string; text: string }[] = []
  const orca: ResumeOrca = {
    sendPrompt: async (terminalId, text) => {
      sent.push({ terminalId, text })
      return { ok: true }
    },
  }
  const prompt = resumePrompt(record({ answer: { 헤더: ['A'] } }))
  const result = await resumeSession(orca, {
    session: { worktreeId: 'wt-1', model: 'm' },
    terminalId: 'term-1',
    prompt,
  })
  assert.equal(result.ok, true)
  assert.deepEqual(sent, [{ terminalId: 'term-1', text: prompt }])
})

test('터미널이 없으면 보내지 않고 기존 오류를 돌려준다', async () => {
  const sent: string[] = []
  const orca: ResumeOrca = {
    sendPrompt: async (_terminalId, text) => {
      sent.push(text)
      return { ok: true }
    },
  }
  const result = await resumeSession(orca, {
    session: { worktreeId: 'wt-1', model: null },
    terminalId: null,
    prompt: RESUME_PROMPT,
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, '재개할 터미널이 없습니다.')
  assert.deepEqual(sent, [])
})

test('전송이 실패하면 그 사유를 그대로 돌려준다', async () => {
  const orca: ResumeOrca = {
    sendPrompt: async () => ({ ok: false, error: '단말이 닫혔습니다' }),
  }
  const result = await resumeSession(orca, {
    session: { worktreeId: 'wt-1', model: null },
    terminalId: 'term-1',
    prompt: RESUME_PROMPT,
  })
  assert.equal(result.ok, false)
  assert.equal(result.error, '단말이 닫혔습니다')
})

test('같은 세션에 남은 대기 질문이 있으면 꼬리가 그 수를 붙인다(AX-11)', () => {
  const sentence = resumePrompt(record({ answer: { 헤더: ['첫 번째'] } }), 3)
  assert.equal(
    sentence,
    '질문에 답변이 기록되었습니다 — 「헤더」: 첫 번째. 아직 답을 기다리는 질문이 3건 남았습니다 — 모두 답을 받은 뒤 진행하세요.',
  )
  assertSingleLine(sentence)
  assertNoControl(sentence)
})

test('remaining 을 생략하거나 0 이면 기존 꼬리 문장 그대로다(AX-11)', () => {
  const expected = '질문에 답변이 기록되었습니다 — 「헤더」: 첫 번째. 이 답을 기준으로 계속 진행하세요.'
  assert.equal(resumePrompt(record({ answer: { 헤더: ['첫 번째'] } })), expected)
  assert.equal(resumePrompt(record({ answer: { 헤더: ['첫 번째'] } }), 0), expected)
})

test('remaining 이 정수가 아니거나 음수면 0 처럼 다룬다(AX-11)', () => {
  const question = record({ answer: { 헤더: ['첫 번째'] } })
  const expected = '질문에 답변이 기록되었습니다 — 「헤더」: 첫 번째. 이 답을 기준으로 계속 진행하세요.'
  for (const remaining of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(resumePrompt(question, remaining), expected, String(remaining))
  }
})

test('답이 없어 고정문을 쓸 때도 남은 질문 수를 붙인다(AX-11)', () => {
  assert.equal(
    resumePrompt(record({ answer: null }), 2),
    '질문에 답변이 기록되었습니다. 아직 답을 기다리는 질문이 2건 남았습니다 — 모두 답을 받은 뒤 진행하세요.',
  )
  assert.equal(resumePrompt(record({ answer: null }), 0), RESUME_PROMPT)
})

test('남은 질문이 있는 긴 답도 2000자 이하이고 꼬리와 줄임 안내가 남는다(AX-11)', () => {
  const questions = Array.from({ length: 12 }, (_, i) => item({ header: `질문-${i + 1}` }))
  const answer = Object.fromEntries(questions.map((q) => [q.header, ['가'.repeat(400)]]))
  const sentence = resumePrompt(record({ questions, answer }), 7)
  assert.ok(sentence.length <= MAX_PROMPT_CHARS, `길이=${sentence.length}`)
  assert.equal(sentence.endsWith(TRUNCATED_TAIL), true, JSON.stringify(sentence.slice(-80)))
  assert.equal(sentence.includes('아직 답을 기다리는 질문이 7건 남았습니다 — 모두 답을 받은 뒤 진행하세요.'), true)
  assert.equal(sentence.includes('이 답을 기준으로 계속 진행하세요.'), false)
  assertSingleLine(sentence)
  assertNoControl(sentence)
})
