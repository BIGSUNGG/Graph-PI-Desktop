/**
 * pi 확장 — 지식 관리자가 아닌 세션의 위키 쓰기를 도구 단계에서 막는다(ADR-0016 D4, 계획 §3.6).
 *
 * 앱은 비지식 역할(bot·hub·planner·implementer·reviewer)의 실행 인자에 `-e <이 파일>` 을 넣는다.
 * 차단 대상: `write`·`edit` 의 경로가 위키 폴더 아래인 호출, `bash` 가 `wiki write`·`wiki resolve`
 * 하위 명령을 부르거나 위키 폴더 경로를 담은 호출. 읽기(`wiki search`·`wiki read`)는 막지 않는다.
 * bash 문자열 검사는 우회 가능성이 남는다(계획 §8 R2). 정식 차단은 CLI 작성자 검사다.
 *
 * `@earendil-works/pi-coding-agent` 를 import 하지 않는다 — 앱 체크아웃에서 패키지 해석을 만들지 않으려고
 * 필요한 타입만 로컬로 선언한다(계획 §3.6). pi 가 이 파일을 확장으로 로드한다.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';

/** CLI 거부 문구(`WIKI_WRITER_ONLY`)와 다른, 도구 단계용 문구. */
export const WIKI_GUARD_REASON = '위키는 지식 관리자만 씁니다. 읽기는 wiki search, wiki read 를 쓰세요.';

/** `wiki write`·`wiki resolve`. `wiki read`·`wiki search`·`wiki request` 는 허용한다. */
const WIKI_WRITE_COMMAND = /\bwiki\s+(?:write|resolve)\b/;

/** Windows 대소문자·역슬래시·중복 구분자를 하나로 맞춘다(계획 §8 R4). */
function normalize(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase();
}

/**
 * 위키 폴더 경로 패턴. `<dataDir>/projects/<id>/wiki` 절대 경로와, 프로젝트 id 로 시작하는 상대 경로
 * (`projects/<id>/wiki/...`) 를 모두 잡는다. 프로젝트 id 는 공백·`/`·`\` 를 가질 수 없다(store 의 id 검사).
 */
function wikiPathPattern(dataDir: string): RegExp {
  const absolute = normalize(join(dataDir, 'projects')).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:${absolute}|(?:^|[/\\s])projects)/[^/\\s'"]+/wiki(?=[/\\s'"]|$)`);
}

function field(input: unknown, key: string): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const value = (input as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
}

/** 차단이면 `{ block: true, reason }`, 아니면 `undefined`. 순수 함수라 테스트가 저장소 없이 돈다. */
export function guardDecision(
  toolName: string,
  input: unknown,
  dataDir: string,
): { block: true; reason: string } | undefined {
  const blocked = (): { block: true; reason: string } => ({ block: true, reason: WIKI_GUARD_REASON });
  const wikiPath = wikiPathPattern(dataDir);
  if (toolName === 'write' || toolName === 'edit') {
    const path = field(input, 'path');
    return path !== null && wikiPath.test(normalize(path)) ? blocked() : undefined;
  }
  if (toolName === 'bash') {
    const command = field(input, 'command');
    if (command === null) return undefined;
    const normalized = normalize(command);
    return WIKI_WRITE_COMMAND.test(normalized) || wikiPath.test(normalized) ? blocked() : undefined;
  }
  return undefined;
}

type ToolCallEvent = { toolName: string; input: unknown };
type GuardPi = {
  on(event: 'tool_call', handler: (event: ToolCallEvent) => { block: true; reason: string } | undefined): void;
};

/** 실행 환경의 데이터 폴더(하네스 `paths.ts` 와 같은 규칙). `toShellCommand` 가 `$env:GRAPH_PI_DATA_DIR` 로 넣어 준다. */
function dataDir(): string {
  return process.env['GRAPH_PI_DATA_DIR'] ?? join(homedir(), '.graph-pi', 'data');
}

export default function wikiWriteGuard(pi: GuardPi): void {
  pi.on('tool_call', (event) => guardDecision(event.toolName, event.input, dataDir()));
}
