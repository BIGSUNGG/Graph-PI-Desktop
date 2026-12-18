/**
 * 생성 문서 렌더: `index.md`·`log.md`·`SCHEMA.md`·`STATUS.md`.
 * 파일·git·Electron 을 모르는 순수 함수만 둔다. 저장소·git 호출은 store 가 한다.
 * 설계: `docs/10-architecture/llm-wiki-v2-design.md` §2.5·§3.2·§4.6·§8.
 */
import type { Freshness } from './anchors.ts';
import type { GroupStatus, WikiEvent } from './events.ts';
import {
  CHECKLIST,
  HEDGE_WORDS,
  KIND_SPECS,
  SUMMARY_GENERIC_PREFIXES,
  WIKI_KINDS,
  type KindSpec,
  type WikiKind,
} from './kinds.ts';
import type { WikiPage } from './page.ts';

const KIND_ORDER: WikiKind[] = WIKI_KINDS;

/** 그룹 id 를 페이지 slug 규칙(`[a-z0-9-]+`)의 그룹 키로 바꾼다. */
export function groupKey(groupId: string): string {
  const key = groupId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return key === '' ? 'group' : key;
}

/** index.md: kind 별 목록. 페이지는 slug 순, 빈 kind 절은 넣지 않는다. */
export function renderIndex(pages: WikiPage[], fresh: Map<string, Freshness>): string {
  const lines: string[] = ['# 위키 색인', ''];
  const sorted = [...pages].sort((a, b) => a.slug.localeCompare(b.slug));
  for (const kind of KIND_ORDER) {
    const inKind = sorted.filter((page) => page.kind === kind);
    if (inKind.length === 0) continue;
    const spec = KIND_SPECS[kind];
    lines.push(`## ${spec.label} (${kind})`);
    for (const page of inKind) {
      const state = fresh.get(page.slug)?.state ?? 'unknown';
      lines.push(`- [[${page.slug}]] — ${page.summary} · ${page.status} · ${state}`);
    }
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

function eventDate(event: WikiEvent): string {
  return event.at.slice(0, 10);
}

function logEntry(event: WikiEvent): string[] {
  const date = eventDate(event);
  switch (event.type) {
    case 'write':
      return [
        `## [${date}] write | ${event.page}`,
        `rev ${event.revision} · ${event.by.role} · ${event.reason}`,
      ];
    case 'archive':
      return [
        `## [${date}] archive | ${event.page}`,
        `rev ${event.revision} · ${event.by.role} · ${event.reason}`,
      ];
    case 'request':
      return [`## [${date}] request | ${event.id}`, `open · ${event.by.role} · ${event.question}`];
    case 'resolve':
      return [
        `## [${date}] resolve | ${event.id}`,
        `page=${event.page ?? '-'} · unknown=${event.unknown.join(', ') || '-'}`,
      ];
    case 'group':
      return [`## [${date}] group | ${event.name}`, event.state];
    case 'migrate':
      return [`## [${date}] migrate | ${event.renamedTo}`];
  }
}

/** log.md: 최근 limit 건을 시간 순으로. */
export function renderLog(events: WikiEvent[], limit = 50): string {
  const recent = limit > 0 ? events.slice(-limit) : [];
  const lines: string[] = ['# 위키 기록', ''];
  if (recent.length === 0) {
    lines.push('(사건 없음)');
    return `${lines.join('\n')}\n`;
  }
  for (const event of recent) {
    lines.push(...logEntry(event), '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

function renderSpecTemplate(spec: KindSpec): string {
  const parts = spec.sections.map((section) =>
    section.guide === '' ? `## ${section.title}` : `## ${section.title}\n${section.guide}`,
  );
  return `${parts.join('\n\n')}\n`;
}

type RuleLike = Record<string, { level: 'E' | 'W'; filesRequest: boolean }>;

/** SCHEMA.md: kind·템플릿·체크리스트·검사 규칙·명령·예시. */
export function renderSchema(
  specs: Record<WikiKind, KindSpec> = KIND_SPECS,
  rules: RuleLike,
): string {
  const lines: string[] = [
    '# 위키 스키마',
    '',
    '이 문서는 `wiki` 명령이 생성한다. 직접 고치지 않는다.',
    '',
    '## 종류',
    '',
    '| kind | 이름 | 쓰임 |',
    '| --- | --- | --- |',
  ];
  for (const kind of KIND_ORDER) {
    const spec = specs[kind];
    lines.push(`| ${kind} | ${spec.label} | ${spec.purpose} |`);
  }
  lines.push('', '## 템플릿', '');
  for (const kind of KIND_ORDER) {
    const spec = specs[kind];
    lines.push(`### ${kind} — ${spec.label}`, '', '```markdown', renderSpecTemplate(spec).trimEnd(), '```', '');
  }

  lines.push('## 쓰기 체크리스트', '');
  CHECKLIST.forEach((item, index) => lines.push(`${index + 1}. ${item}`));
  lines.push('');

  lines.push(
    '## 기계 검사 규칙',
    '',
    '등급 E 는 `wiki write` 가 거절한다(exit 2, 페이지·사건 모두 쓰지 않는다). 등급 W 는 쓰기는 하되 `warn` 줄을 붙이고 `wiki lint` 가 보고한다.',
    '',
    '| 규칙 | 등급 | KR 요청 |',
    '| --- | --- | --- |',
  );
  for (const [rule, meta] of Object.entries(rules)) {
    lines.push(`| \`${rule}\` | ${meta.level} | ${meta.filesRequest ? 'O' : '—'} |`);
  }
  lines.push(
    '',
    '### 금지 패턴',
    '',
    `- 추측어: ${HEDGE_WORDS.map((word) => `\`${word}\``).join(', ')}`,
    `- summary 금지 시작어: ${SUMMARY_GENERIC_PREFIXES.map((prefix) => `\`${prefix}\``).join(', ')}`,
    '- 자리표시자: `<…>`, `TODO`, `TBD`, `???`, `…(작성)`',
    '- 빈 필수 절, 근거 없는 코드 경로, 300줄 초과 페이지',
    '',
    '## 명령',
    '',
    '- `wiki search --project <id> [--group <G>] --query <Q> [--kind <K>] [--limit <n>] [--all]`',
    '- `wiki read --project <id> --page <slug> [--group <G>]`',
    '- `wiki template --project <id> --kind <K>`',
    '- `wiki write --project <id> --page <slug> --base-revision <n> --title <T> --kind <K> --summary <S> --body-file <F> [--status draft|verified] [--anchor <A> …] [--supersedes <slug> …] [--amends <slug> …] [--kr <KR-n>] [--group <G>] --reason <R>`',
    '- `wiki archive --project <id> --page <slug> --base-revision <n> [--group <G>] --reason <R>`',
    '- `wiki history --project <id> --page <slug> [--group <G>]`',
    '- `wiki request --project <id> --question <Q> --reason <R> [--group <G>] [--scope <path> …] [--page <slug>]`',
    '- `wiki requests --project <id> [--group <G>] [--status open|resolved] [--id <KR-n>]`',
    '- `wiki resolve --project <id> --id <KR-n> (--page <slug> | --unknown <U> …) [--group <G>]`',
    '- `wiki lint --project <id> [--group <G>] [--page <slug>] [--file-requests]`',
    '- `wiki status --project <id> [--pending]`',
    '- `wiki reflected --project <id> --group <G> --pages <slug> …`',
    '',
    '## 예시',
    '',
    '### summary',
    '',
    '- 나쁨: `이 문서는 CLI 의 종료 코드에 대해 설명합니다.` (`summary-generic`)',
    '- 좋음: `입력 오류는 2, 상태·권한·충돌 오류는 1, 성공은 0 으로 끝난다.`',
    '',
    '### 근거 없는 주장',
    '',
    '- 나쁨: `검색은 아마 SQLite 를 쓰는 것 같다.` (`hedge`, 앵커 없음)',
    '- 좋음: `검색은 `node:sqlite` 의 FTS5 trigram 인덱스를 쓴다.` + `--anchor graph-pi@packages/harness/src/wiki/search.ts`',
    '',
    '### 자리표시자와 빈 절',
    '',
    '- 나쁨: `<원인을 적는다>` 처럼 남기거나 필수 절을 비운다.',
    '- 좋음: 확인한 원인과 해결을 실제 이름·경로·문구로 적는다.',
    '',
    '### 한 페이지 한 주제',
    '',
    '- 나쁨: `term` 페이지 "KR" 에 정의·사용법·해결 절차를 모두 적는다.',
    '- 좋음: 정의와 쓰는 곳만 적고 절차는 기능 페이지로 링크한다.',
    '',
    '### 모르는 것',
    '',
    '- 나쁨: `타임아웃은 30초 정도로 보인다.`',
    '- 좋음: `## 미정` 에 확인하지 못한 범위와 함께 적는다.',
  );
  return `${lines.join('\n')}\n`;
}

export type StatusSummary = {
  /** 진행 중이면 Group `work` 페이지 summary, 반영 완료면 Root `work-<그룹 키>` summary. */
  summary?: string;
  /** Group `work` 페이지를 마지막으로 쓴 시각(ISO). 진행 중 행의 "마지막 변화"에 쓴다. */
  workUpdatedAt?: string;
  /** 그룹 폴더 이름. 없으면 `group_<그룹 이름>` 으로 계산한다. */
  folderName?: string;
};

export function statusLabel(group: GroupStatus): string {
  if (group.last === 'deleted') {
    return group.reflected ? '반영 완료(삭제됨)' : '삭제됨·미반영';
  }
  if (group.last === 'reflected') return '반영 완료';
  if (group.last === 'merged') return '병합됨·반영 대기';
  return '진행 중';
}

export function lastChange(group: GroupStatus, entry: StatusSummary | undefined): string {
  const date = (iso: string | null | undefined): string => (iso ?? group.lastChangeAt).slice(0, 10);
  if (group.last === 'deleted') return `${date(group.deletedAt)} 그룹 삭제`;
  if (group.last === 'reflected') return `${date(group.reflectedAt)} 반영 완료`;
  if (group.last === 'merged') return `${date(group.mergedAt)} 병합됨`;
  if (entry?.workUpdatedAt !== undefined) return `${entry.workUpdatedAt.slice(0, 10)} 그룹 위키 갱신`;
  return `${date(group.startedAt)} 그룹 생성`;
}

export function statusSummary(group: GroupStatus, entry: StatusSummary | undefined): string {
  const show = group.last === 'created' || group.last === 'reflected' || (group.last === 'deleted' && group.reflected);
  if (!show) return '-';
  const text = entry?.summary?.trim();
  return text !== undefined && text !== '' ? text : '-';
}

export function statusRecord(group: GroupStatus, entry: StatusSummary | undefined): string {
  if (group.last === 'deleted') {
    return group.reflected ? `[[work-${groupKey(group.groupId)}]]` : '-';
  }
  if (group.last === 'reflected') return `[[work-${groupKey(group.groupId)}]]`;
  const folder = entry?.folderName ?? `group_${group.name}`;
  return `${folder}/wiki/pages/work.md`;
}

function cell(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

/** STATUS.md: Root 사건의 그룹 현황 표. 삭제된 그룹의 행도 남긴다. */
export function renderStatus(
  groups: GroupStatus[],
  summaries: Map<string, StatusSummary> = new Map(),
): string {
  const lines = [
    '# 작업 현황',
    '| 그룹 | 상태 | 시작 | 마지막 변화 | 요약 | 기록 |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const group of groups) {
    const entry = summaries.get(group.groupId);
    const row = [
      group.name,
      statusLabel(group),
      group.startedAt.slice(0, 10),
      lastChange(group, entry),
      statusSummary(group, entry),
      statusRecord(group, entry),
    ];
    lines.push(`| ${row.map(cell).join(' | ')} |`);
  }
  return `${lines.join('\n')}\n`;
}
