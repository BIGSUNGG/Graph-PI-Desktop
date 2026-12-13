/**
 * PTY 터미널 읽기·입력·대기. 채팅 전송이 PTY 로 들어가고 JSONL 에 반영되는 경로의 쓰기 지점이다(#20).
 * 근거: `docs/90-reference/orca-cli-and-pi-sessions.md` §이 프로젝트가 쓰는 명령(terminal read/send/wait).
 */
import type { OrcaTerminalOutput, OrcaTerminalState } from '../../shared/contract/orca.ts'
import { orcaJson, type OrcaRunResult } from './cli.ts'
import { isRecord, pickString, pickTerminalHandle, pickTerminalState } from './types.ts'

const WAIT_GRACE_MS = 5_000
const DEFAULT_WAIT_MS = 30_000

/** `terminal wait --for` 가 받는 값. 문서상 패턴 매칭은 없고 이 두 상태만 기다린다. */
export type TerminalWaitTarget = 'exit' | 'tui-idle'

/**
 * 핸들을 모르는(사라진) 터미널의 오류인가. read·send·close 가 공통으로 주는 코드다.
 * 근거: `docs/90-reference/orca-cli-and-pi-sessions.md` §터미널 읽기·닫기(없는 핸들 → 종료 1 `terminal_handle_stale`).
 */
export function isStaleHandleError(error: string): boolean {
  return /\bterminal_handle_stale\b/.test(error)
}

/**
 * 닫힌 터미널에 쓰려 했을 때의 오류인가. 프로세스가 끝났는지는 이 코드만으로 알 수 없어 read 로 확인한다.
 * 근거: `docs/90-reference/orca-cli-and-pi-sessions.md` §터미널 읽기·닫기(닫힌 터미널의 send).
 */
export function isNotWritableError(error: string): boolean {
  return /\bterminal_not_writable\b/.test(error)
}

export async function readTerminal(terminalId: string): Promise<OrcaRunResult<OrcaTerminalOutput>> {
  const res = await orcaJson<unknown>(['terminal', 'read', '--terminal', terminalId])
  if (!res.ok) return res
  return { ok: true, result: normalizeTerminalOutput(res.result, terminalId) }
}

/** read 원형이 실측되지 않아 문자열 응답과 객체 응답을 모두 받는다. */
function normalizeTerminalOutput(raw: unknown, fallbackId: string): OrcaTerminalOutput {
  if (typeof raw === 'string') return { terminalId: fallbackId, state: 'running', output: raw }
  const rec: Record<string, unknown> = isRecord(raw) ? raw : {}
  const nested: Record<string, unknown> = isRecord(rec['terminal']) ? rec['terminal'] : {}
  const terminalId =
    pickString(rec, ['terminalId', 'id']) ?? pickString(nested, ['terminalId', 'id']) ?? fallbackId
  const stateRaw = pickString(rec, ['state', 'terminalState', 'status']) ?? pickString(nested, ['state', 'terminalState', 'status'])
  const state: OrcaTerminalState = pickTerminalState(stateRaw)
  const text = pickString(rec, ['output', 'text', 'buffer', 'content', 'screen']) ?? pickString(nested, ['output', 'text', 'buffer', 'content', 'screen'])
  // 실측 응답은 화면을 `tail` 줄 배열로 준다(§터미널 읽기). 문자열 칸이 없을 때만 합친다.
  const tail = nested['tail']
  const output = text ?? (Array.isArray(tail) ? tail.filter((line): line is string => typeof line === 'string').join('\n') : '')
  return { terminalId, state, output }
}

const CREATE_TIMEOUT_MS = 60_000

/**
 * `orca terminal create --worktree path:<cwd> --title <제목> --shell <쉘> --command <한 줄>` — 실측 결과의 핸들은 `terminal.handle` 이다.
 * 제목·명령은 execFile argv 로 가므로 쉘 인용은 명령 문자열 안에서만 필요하다(`pi/launch.ts`).
 */
export async function createTerminal(req: {
  cwd: string
  title: string
  command: string
  shell: string
}): Promise<OrcaRunResult<{ terminalId: string }>> {
  const args = ['terminal', 'create', '--worktree', `path:${req.cwd}`, '--title', req.title, '--shell', req.shell, '--command', req.command]
  const res = await orcaJson<unknown>(args, { timeoutMs: CREATE_TIMEOUT_MS })
  if (!res.ok) return res
  const terminalId = pickTerminalHandle(res.result)
  if (terminalId === null) return { ok: false, error: 'orca: terminal create 응답에 터미널 핸들이 없습니다' }
  return { ok: true, result: { terminalId } }
}

/** `orca terminal close --terminal <handle>` — 터미널 하나(창 하나)만 닫는다. */
export async function closeTerminal(terminalId: string): Promise<OrcaRunResult<void>> {
  const res = await orcaJson<unknown>(['terminal', 'close', '--terminal', terminalId])
  if (!res.ok) return res
  return { ok: true, result: undefined }
}

export async function sendToTerminal(terminalId: string, text: string): Promise<OrcaRunResult<void>> {
  // 문서의 send 플래그 중 개행 제출은 `--enter` 다(텍스트 끝 `\r` 방식은 근거 없음).
  const res = await orcaJson<unknown>(['terminal', 'send', '--terminal', terminalId, '--text', text, '--enter'])
  if (!res.ok) return res
  return { ok: true, result: undefined }
}

/**
 * `orca terminal wait --for exit|tui-idle [--timeout-ms]`.
 * shortcut: wait 의 터미널 선택자 플래그가 문서에 없어 read/send 와 같은 `--terminal` 로 보낸다(미검증).
 */
export async function waitTerminal(
  terminalId: string,
  target: TerminalWaitTarget,
  timeoutMs?: number
): Promise<OrcaRunResult<void>> {
  const waitMs = timeoutMs ?? DEFAULT_WAIT_MS
  const args = ['terminal', 'wait', '--terminal', terminalId, '--for', target, '--timeout-ms', String(waitMs)]
  // orcaJson 기본 20초보다 오래 기다려야 하므로 이 호출만 대기 시간보다 넉넉히 준다.
  const res = await orcaJson<unknown>(args, { timeoutMs: waitMs + WAIT_GRACE_MS })
  if (!res.ok) return res
  return { ok: true, result: undefined }
}
