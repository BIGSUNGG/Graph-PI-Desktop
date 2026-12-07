/**
 * 모델 선택지: `pi --list-models` 를 한 번 실행해 읽는다. 앱 설정·새 세션·워크트리 추가 대화상자가 같은 목록을 쓴다(결정 12, UX-15, 설계 실측 7.C 7번).
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { PiModel, PiModelsResult } from '../../shared/contract/bots.ts';

/** `pi --list-models` 머리글 줄: `provider  model  context  max-out  thinking  images`. */
const LIST_HEADER = /^provider\s+model(\s|$)/;

/**
 * `pi --list-models` 표를 모델 목록으로 바꾼다. 머리글 아래에서 머리글과 칸 수가 같은 줄만 읽고 첫 두 칸(`provider`, `model`)을 `provider/model` 로 잇는다.
 * 모델 칸에 `:free` 같은 접미사가 있으면 그대로 둔다(`--model` 에 그대로 넘기는 값). 머리글이 없거나 칸 수가 다른 줄(표 밖 경고 등)은 버린다.
 * 실측: pi 1.6.1 의 162줄이 모두 6칸이다(머리글 1 + 모델 161, 2026-12-06).
 */
export function parseListModels(stdout: string): PiModel[] {
  const out: PiModel[] = [];
  const seen = new Set<string>();
  let columns = 0;
  for (const line of stdout.split(/\r?\n/)) {
    const text = line.trim();
    if (text === '') continue;
    const cells = text.split(/\s+/);
    if (columns === 0) {
      if (LIST_HEADER.test(text)) columns = cells.length;
      continue;
    }
    if (cells.length !== columns) continue;
    const provider = cells[0];
    const model = cells[1];
    if (provider === undefined || model === undefined) continue;
    const id = `${provider}/${model}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id });
  }
  return out;
}

const PI_CLI_RELATIVE = ['npm', 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'bundle', 'cli.js'];

/**
 * pi 의 `cli.js` 경로: env `GP_PI_BIN`(파일이 있을 때) → `%APPDATA%/npm/node_modules/…/dist/bundle/cli.js` → 없으면 null.
 * `pi`·`pi.cmd` 는 `execFile` 이 직접 못 띄운다(ENOENT·EINVAL, 실측 7.C 7번). `npm root -g` 로 찾는 방법은 측정하지 않아 쓰지 않는다.
 */
// shortcut: `GP_PI_BIN` 과 `%APPDATA%\npm` 한 곳만 본다. npm 전역 prefix 를 바꾼 PC 에서는 못 찾는다. `npm root -g` 를 측정하면 후보를 늘린다(검토 04a L9).
export function findPiCli(
  env: Readonly<Record<string, string | undefined>> = process.env,
  exists: (file: string) => boolean = existsSync,
): string | null {
  const fromEnv = env['GP_PI_BIN'];
  if (fromEnv !== undefined && fromEnv.trim() !== '' && exists(fromEnv.trim())) return fromEnv.trim();
  const appData = env['APPDATA'];
  if (appData !== undefined && appData !== '') {
    const candidate = join(appData, ...PI_CLI_RELATIVE);
    if (exists(candidate)) return candidate;
  }
  return null;
}

export const PI_NOT_FOUND_MESSAGE = 'pi 실행 파일을 찾을 수 없습니다';

const LIST_TIMEOUT_MS = 60_000;
const MAX_LIST_BYTES = 4 * 1024 * 1024;

/** `process.execPath cli.js --list-models`. Electron 에서는 `ELECTRON_RUN_AS_NODE=1` 로 Node 처럼 돌린다. */
function runPiListModels(cli: string): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (process.versions['electron'] !== undefined) env['ELECTRON_RUN_AS_NODE'] = '1';
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [cli, '--list-models'],
      { env, timeout: LIST_TIMEOUT_MS, maxBuffer: MAX_LIST_BYTES, windowsHide: true, encoding: 'utf8' },
      (error, stdout) => {
        if (error !== null) reject(error);
        else resolve(stdout);
      },
    );
  });
}

export type PiModelLister = () => Promise<PiModelsResult>;

/**
 * 모델 목록 읽기. 첫 성공 결과를 캐시하고(Electron 첫 실행이 약 21초라 매번 읽지 않는다) 실패는 캐시하지 않아 다음에 다시 시도한다.
 * 동시에 부르면 같은 실행을 함께 기다린다. 어떤 실패도 throw 하지 않고 결과 객체로 돌려준다.
 */
export function createPiModelLister(
  deps: { findCli: () => string | null; run: (cli: string) => Promise<string> } = { findCli: findPiCli, run: runPiListModels },
): PiModelLister {
  let cached: PiModelsResult | null = null;
  let pending: Promise<PiModelsResult> | null = null;
  const read = async (): Promise<PiModelsResult> => {
    try {
      const cli = deps.findCli();
      if (cli === null) return { ok: false, error: PI_NOT_FOUND_MESSAGE };
      return { ok: true, models: parseListModels(await deps.run(cli)) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };
  return () => {
    if (cached !== null) return Promise.resolve(cached);
    if (pending !== null) return pending;
    pending = read()
      .then((result) => {
        if (result.ok) cached = result;
        return result;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };
}

export const listPiModels: PiModelLister = createPiModelLister();
