/**
 * 위키 kind 목록·필수 절·절 안내·검사 매개변수의 단일 기준.
 * `wiki template`, `SCHEMA.md`, `wiki write` 검사, `wiki lint` 가 모두 이 상수를 읽는다.
 * 설계: `docs/10-architecture/llm-wiki-v2-design.md` §2.4·§4.6·부록 A.
 */

export type WikiKind =
  | 'structure'
  | 'feature'
  | 'plan'
  | 'term'
  | 'work'
  | 'decision'
  | 'issue'
  | 'attempt'
  | 'howto';

export type KindSection = {
  /** `## ` 뒤에 오는 절 제목. */
  title: string;
  required: boolean;
  /** 템플릿에 그대로 출력되는 안내 줄. 비어 있으면 제목만 출력한다. */
  guide: string;
};

export type KindSpec = {
  label: string;
  purpose: string;
  sections: KindSection[];
};

export const KIND_SPECS: Record<WikiKind, KindSpec> = {
  structure: {
    label: '구조',
    purpose: '모듈·폴더·데이터 흐름·의존 방향, 각 부분의 책임',
    sections: [
      { title: '책임', required: true, guide: '<이 부분이 맡는 일 1~3문장. 맡지 않는 일도 한 줄>' },
      {
        title: '구성 요소',
        required: true,
        guide: [
          '| 이름 | 위치 | 역할 |',
          '| --- | --- | --- |',
          '| <모듈·클래스·함수> | `<저장소 기준 경로>` | <한 줄> |',
        ].join('\n'),
      },
      { title: '데이터 흐름', required: false, guide: '<입력 → 처리 → 출력. 필요하면 mermaid>' },
      {
        title: '의존 관계',
        required: false,
        guide: ['- 이 부분이 부르는 것: <…>', '- 이 부분을 부르는 것: <…>'].join('\n'),
      },
      { title: '근거', required: true, guide: '- `<경로>` — <무엇을 확인했나>' },
    ],
  },
  feature: {
    label: '기능',
    purpose: '사용자에게 보이는 동작, 입력·결과, 오류 정책, 구현 위치',
    sections: [
      { title: '사용자 동작', required: true, guide: '1. <누가 어디서 무엇을 한다>' },
      {
        title: '입력과 결과',
        required: true,
        guide: ['| 입력 | 결과 |', '| --- | --- |'].join('\n'),
      },
      {
        title: '오류와 예외',
        required: true,
        guide: ['| 상황 | 동작 | 문구 |', '| --- | --- | --- |'].join('\n'),
      },
      { title: '구현 위치', required: false, guide: '- `<경로>` — <역할>' },
      { title: '근거', required: true, guide: '' },
    ],
  },
  plan: {
    label: '기획',
    purpose: '목표·범위·제외·완료 조건·미정, 누가 정했는지',
    sections: [
      { title: '목표', required: true, guide: '' },
      {
        title: '범위',
        required: true,
        guide: ['- 포함: <…>', '- 제외: <…>'].join('\n'),
      },
      { title: '완료 조건', required: true, guide: '- [ ] <확인 가능한 조건>' },
      { title: '미정', required: false, guide: '- <누가 정해야 하는지와 함께>' },
      { title: '출처', required: true, guide: '<사용자 요청·명세 문서·결정 — 누가 언제 정했나>' },
      { title: '근거', required: true, guide: '' },
    ],
  },
  term: {
    label: '용어',
    purpose: '프로젝트 용어 하나의 정의와 쓰는 곳',
    sections: [
      { title: '정의', required: true, guide: '<한 문장>' },
      { title: '쓰는 곳', required: true, guide: '- [[<slug>]] / `<경로>`' },
      { title: '혼동하기 쉬운 말', required: false, guide: '- <말> — <차이>' },
      { title: '근거', required: true, guide: '' },
    ],
  },
  work: {
    label: '작업 현황',
    purpose: '그룹 하나의 목적·상태·한 일·남은 일·바뀐 지식',
    sections: [
      { title: '목적', required: true, guide: '<이 그룹이 하려는 일 1~2문장>' },
      { title: '상태', required: true, guide: '<진행 중|병합됨|중단|완료> — <YYYY-MM-DD> <한 줄 설명>' },
      {
        title: '한 일',
        required: true,
        guide: '- <YYYY-MM-DD> <한 일> (<Goal·커밋·브랜치>)',
      },
      { title: '남은 일', required: false, guide: '- <…>' },
      { title: '바뀐 지식', required: true, guide: '- [[<slug>]] — <무엇이 바뀌었나>' },
      { title: '근거', required: true, guide: '- 브랜치 `<branch>`, 커밋 `<hash>`' },
    ],
  },
  decision: {
    label: '결정',
    purpose: '결정·배경·선택지·이유·영향',
    sections: [
      { title: '결정', required: true, guide: '<무엇을 정했나 한 문장>' },
      { title: '배경', required: true, guide: '' },
      {
        title: '선택지',
        required: true,
        guide: ['| 선택지 | 장점 | 단점 |', '| --- | --- | --- |'].join('\n'),
      },
      { title: '이유', required: true, guide: '' },
      { title: '결과와 영향', required: false, guide: '' },
      { title: '근거', required: true, guide: '<누가 언제 정했나, 관련 ADR·문서>' },
    ],
  },
  issue: {
    label: '문제',
    purpose: '증상(정확한 오류 문구)·재현·원인·해결 또는 우회·상태',
    sections: [
      { title: '증상', required: true, guide: '<정확한 오류 문구를 백틱으로>' },
      { title: '재현', required: true, guide: '1. <명령·조작>' },
      {
        title: '원인',
        required: false,
        guide: '<확인한 원인. 모르면 비우지 말고 "확인하지 못했다" 와 확인한 범위>',
      },
      { title: '해결 또는 우회', required: false, guide: '' },
      { title: '상태', required: true, guide: '<열림|해결됨|우회 중> — <YYYY-MM-DD>' },
      { title: '근거', required: true, guide: '' },
    ],
  },
  attempt: {
    label: '실패 시도',
    purpose: '시도한 것·실패 이유·교훈',
    sections: [
      { title: '시도한 것', required: true, guide: '' },
      { title: '실패 이유', required: true, guide: '<관찰한 결과·오류 문구>' },
      {
        title: '교훈',
        required: true,
        guide: ['- 하지 말 것: <…>', '- 대신 할 것: <…>'].join('\n'),
      },
      { title: '근거', required: true, guide: '' },
    ],
  },
  howto: {
    label: '절차',
    purpose: '반복해서 실행하는 절차(셋업·빌드·검증·복구 명령), 전제와 성공 판정',
    sections: [
      { title: '목적', required: true, guide: '<이 절차로 무엇을 얻는지 한 문장>' },
      { title: '전제', required: true, guide: '- <필요한 도구·버전·환경변수·먼저 할 일>' },
      {
        title: '절차',
        required: true,
        guide: '1. <명령은 백틱으로, 실행 위치(폴더)도 적는다>',
      },
      {
        title: '성공 판정',
        required: true,
        guide: '<명령 출력·종료 코드·생기는 파일처럼 확인할 수 있는 결과>',
      },
      { title: '실패할 때', required: false, guide: '- <정확한 오류 문구> → <대응, 관련 issue·attempt 링크>' },
      { title: '근거', required: true, guide: '' },
    ],
  },
};

export const WIKI_KINDS = Object.keys(KIND_SPECS) as WikiKind[];

export function isWikiKind(value: string): value is WikiKind {
  return Object.prototype.hasOwnProperty.call(KIND_SPECS, value);
}

/** kind 의 빈 본문(절 제목과 안내 줄)을 돌려준다. `wiki template` 과 SCHEMA.md 가 쓴다. */
export function renderTemplate(kind: WikiKind): string {
  const parts = KIND_SPECS[kind].sections.map((section) =>
    section.guide === '' ? `## ${section.title}` : `## ${section.title}\n${section.guide}`,
  );
  return `${parts.join('\n\n')}\n`;
}

/** 검사 임계값(§4.8). 평가에서 오탐이 많으면 여기서 조정한다. */
export const SUMMARY_MIN = 20;
export const SUMMARY_MAX = 200;
export const LONG_PAGE_LINES = 300;

/** summary 금지 시작어(§4.8 summary-generic). */
export const SUMMARY_GENERIC_PREFIXES = ['이 문서는', '이 페이지는', '본 문서', 'This page'];

/** 추측 표현(§4.8 hedge). */
export const HEDGE_WORDS = ['아마', '것 같다', '추정', '듯하다', 'probably', 'maybe', 'I think'];

/** `work` 페이지 `## 상태` 첫 줄이 시작해야 하는 값. */
export const WORK_STATES = ['진행 중', '병합됨', '중단', '완료'];

/** 지식 관리자 지시문과 SCHEMA.md 에 그대로 넣는 쓰기 체크리스트(§4.7). */
export const CHECKLIST = [
  '`wiki search` 로 같은 주제의 페이지가 이미 있는지 찾았다. 있으면 새로 만들지 않고 그 페이지를 고친다.',
  '`wiki read` 로 최신 판을 읽고 그 `revision` 을 `--base-revision` 으로 넘긴다.',
  '`wiki template --kind <kind>` 의 절 제목을 그대로 쓴다. 제목을 바꾸거나 빼지 않는다.',
  '페이지 하나에 주제 하나다. 두 주제면 두 페이지로 나누고 서로 링크한다.',
  '`summary` 는 "무엇이 어떻다" 한 문장이다. "이 문서는" 으로 시작하지 않는다.',
  '코드에 대한 주장마다 그 파일을 `--anchor` 로 단다. 본문에 적은 코드 경로는 모두 앵커에 있다.',
  '확인한 것만 쓴다. 모르는 것은 `## 미정`(있는 kind) 또는 `wiki resolve --unknown` 에 적고, 추측어를 쓰지 않는다.',
  '이름·경로·명령·오류 문구는 원문 그대로 백틱으로 감싼다.',
  '관련 페이지를 `[[slug]]` 로 하나 이상 링크한다(`term` 은 쓰는 곳 페이지).',
  '쓴 뒤 `wiki lint --page <slug>` 가 `ok lint issues=0` 인지 확인한다.',
];
