/**
 * 임베딩 모델 다운로드를 앱 메인에서 시작하고 §6.6 배너 상태를 만든다.
 * 실제 내려받기·해시 검증은 하네스의 `downloadModel` 에 맡긴다.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { downloadModel, type DownloadModelOptions } from '../../../packages/harness/src/wiki/model-download.ts';
import type { Result } from '../../../packages/harness/src/wiki/lock.ts';
import { MODEL_SPEC, modelFolder, type ModelSpec } from '../../../packages/harness/src/wiki/model-spec.ts';
import type { Banner } from '../../shared/contract/app.ts';

const MB = 1024 * 1024;

export const MODEL_NOTICE = (spec: ModelSpec): string => {
  const bytes = spec.files.reduce((sum, file) => sum + file.bytes, 0);
  return `검색 모델을 내려받습니다: ${spec.repo} · 약 ${Math.round(bytes / MB)}MB · ${spec.license} · 출처 Hugging Face(huggingface.co)`;
};

export const MODEL_FAILED_MESSAGE = '검색 모델을 받지 못했습니다. 키워드 검색만 씁니다. 다음에 다시 시도합니다.';

export type ModelWireDeps = {
  modelsDir: string;
  /** 배너가 바뀌면 상태를 다시 밀라고 알린다. */
  onChange: () => void;
  spec?: ModelSpec;
  fetch?: typeof globalThis.fetch;
  /** 테스트에서 가짜 다운로더로 바꾼다. */
  download?: (options: DownloadModelOptions) => Promise<Result<void>>;
  now?: () => number;
  /** `ready.json` 이 이미 있는지. 테스트에서 바꾼다. */
  ready?: () => boolean;
};

export type ModelWire = {
  ensureModel(): void;
  banner(): Banner | null;
  dismiss(): void;
};

type Phase = 'idle' | 'downloading' | 'done' | 'failed';

export function createModelWire(deps: ModelWireDeps): ModelWire {
  const spec = deps.spec ?? MODEL_SPEC;
  const download = deps.download ?? downloadModel;
  const now = deps.now ?? (() => Date.now());
  const ready = deps.ready ?? (() => existsSync(join(modelFolder(deps.modelsDir, spec), 'ready.json')));
  const totalBytes = spec.files.reduce((sum, file) => sum + file.bytes, 0);
  const totalMb = Math.max(1, Math.ceil(totalBytes / MB));
  let phase: Phase = 'idle';
  let message: string | null = null;
  let dismissible = false;
  let dismissed = false;
  let lastProgressAt = 0;

  const notify = (): void => {
    try {
      deps.onChange();
    } catch {
      // 상태 알림 실패가 다운로드를 막지 않는다.
    }
  };

  const banner = (): Banner | null => {
    if (phase === 'idle' || phase === 'done' || message === null) return null;
    if (phase === 'failed' && dismissed) return null;
    return { kind: 'model-download', message, actionLabel: null, dismissible };
  };

  return {
    ensureModel: () => {
      if (phase === 'downloading' || phase === 'done') return;
      if (ready()) {
        phase = 'done';
        message = null;
        dismissible = false;
        return;
      }
      phase = 'downloading';
      dismissed = false;
      dismissible = false;
      message = MODEL_NOTICE(spec);
      lastProgressAt = now();
      notify();
      void download({
        modelsDir: deps.modelsDir,
        spec,
        fetch: deps.fetch ?? globalThis.fetch,
        onProgress: ({ downloadedBytes }) => {
          if (phase !== 'downloading') return;
          const at = now();
          if (at - lastProgressAt < 1000) return;
          lastProgressAt = at;
          const got = Math.min(totalMb, Math.floor(downloadedBytes / MB));
          const next = `검색 모델 내려받는 중 ${got}/${totalMb} MB`;
          if (next !== message) {
            message = next;
            notify();
          }
        },
      }).then((result) => {
        if (result.ok) {
          phase = 'done';
          message = null;
          dismissible = false;
          dismissed = false;
        } else {
          phase = 'failed';
          message = MODEL_FAILED_MESSAGE;
          dismissible = true;
          dismissed = false;
        }
        notify();
      }).catch(() => {
        phase = 'failed';
        message = MODEL_FAILED_MESSAGE;
        dismissible = true;
        dismissed = false;
        notify();
      });
    },
    banner,
    dismiss: () => {
      if (phase !== 'failed') return;
      dismissed = true;
    },
  };
}
