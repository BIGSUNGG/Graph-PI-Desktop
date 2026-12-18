import assert from 'node:assert/strict';
import test from 'node:test';
import type { DownloadModelOptions } from '../../../packages/harness/src/wiki/model-download.ts';
import type { Result } from '../../../packages/harness/src/wiki/lock.ts';
import { MODEL_SPEC } from '../../../packages/harness/src/wiki/model-spec.ts';
import { createModelWire, MODEL_FAILED_MESSAGE, MODEL_NOTICE } from './model-wire.ts';

const MB = 1024 * 1024;
const TOTAL_BYTES = MODEL_SPEC.files.reduce((sum, file) => sum + file.bytes, 0);
const TOTAL_MB = Math.ceil(TOTAL_BYTES / MB);

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test('ready.json 이 있으면 다운로드도 배너도 시작하지 않는다', () => {
  const calls: DownloadModelOptions[] = [];
  const wire = createModelWire({
    modelsDir: 'unused',
    onChange: () => {},
    ready: () => true,
    download: async (options) => {
      calls.push(options);
      return { ok: true, value: undefined };
    },
  });
  wire.ensureModel();
  assert.equal(calls.length, 0);
  assert.equal(wire.banner(), null);
});

test('첫 알림 문구는 MODEL_SPEC 값으로 만들고 중복 시작을 막는다', () => {
  const calls: DownloadModelOptions[] = [];
  const pending = deferred<Result<void>>();
  let changes = 0;
  const wire = createModelWire({
    modelsDir: 'unused',
    onChange: () => { changes += 1; },
    ready: () => false,
    now: () => 0,
    download: (options) => {
      calls.push(options);
      return pending.promise;
    },
  });
  wire.ensureModel();
  wire.ensureModel();
  assert.equal(calls.length, 1);
  assert.equal(changes, 1);
  const banner = wire.banner();
  assert.equal(banner?.kind, 'model-download');
  assert.equal(banner?.message, MODEL_NOTICE(MODEL_SPEC));
  assert.equal(banner?.message, `검색 모델을 내려받습니다: ${MODEL_SPEC.repo} · 약 ${Math.round(TOTAL_BYTES / MB)}MB · ${MODEL_SPEC.license} · 출처 Hugging Face(huggingface.co)`);
  assert.equal(banner?.actionLabel, null);
  assert.equal(banner?.dismissible, false);
  pending.resolve({ ok: true, value: undefined });
  return flush().then(() => {
    assert.equal(wire.banner(), null);
  });
});

test('진행 문구는 1초 이상 간격으로만 바꾸고 성공하면 배너를 닫는다', async () => {
  const pending = deferred<Result<void>>();
  let changes = 0;
  let clock = 1000;
  const captured: { options: DownloadModelOptions | null } = { options: null };
  const wire = createModelWire({
    modelsDir: 'unused',
    onChange: () => { changes += 1; },
    ready: () => false,
    now: () => clock,
    download: (options) => {
      captured.options = options;
      return pending.promise;
    },
  });
  wire.ensureModel();
  const options = captured.options;
  assert.ok(options !== null);
  assert.equal(wire.banner()?.dismissible, false);
  options!.onProgress?.({ downloadedBytes: 45 * MB, totalBytes: TOTAL_BYTES });
  assert.equal(changes, 1);
  clock += 500;
  options!.onProgress?.({ downloadedBytes: 46 * MB, totalBytes: TOTAL_BYTES });
  assert.equal(changes, 1);
  clock += 500;
  options!.onProgress?.({ downloadedBytes: 47 * MB, totalBytes: TOTAL_BYTES });
  assert.equal(changes, 2);
  assert.equal(wire.banner()?.message, `검색 모델 내려받는 중 47/${TOTAL_MB} MB`);
  pending.resolve({ ok: true, value: undefined });
  await flush();
  assert.equal(wire.banner(), null);
  assert.equal(wire.banner(), null);
  wire.ensureModel();
  assert.equal(changes, 3);
});

test('실패하면 닫을 수 있는 배너를 보이고 닫은 뒤 다음 세션에서 다시 시도한다', async () => {
  const pending: Array<ReturnType<typeof deferred<Result<void>>>> = [];
  const calls: DownloadModelOptions[] = [];
  let changes = 0;
  const wire = createModelWire({
    modelsDir: 'unused',
    onChange: () => { changes += 1; },
    ready: () => false,
    download: (options) => {
      calls.push(options);
      const next = deferred<Result<void>>();
      pending.push(next);
      return next.promise;
    },
  });
  wire.ensureModel();
  pending[0]!.resolve({ ok: false, error: 'network' });
  await flush();
  const failed = wire.banner();
  assert.equal(failed?.message, MODEL_FAILED_MESSAGE);
  assert.equal(failed?.dismissible, true);
  wire.dismiss();
  assert.equal(wire.banner(), null);
  assert.equal(changes, 2);

  wire.ensureModel();
  assert.equal(calls.length, 2);
  assert.equal(wire.banner()?.message, MODEL_NOTICE(MODEL_SPEC));
  assert.equal(wire.banner()?.dismissible, false);
  assert.equal(changes, 3);
  wire.ensureModel();
  assert.equal(calls.length, 2);
  pending[1]!.resolve({ ok: true, value: undefined });
  await flush();
  assert.equal(wire.banner(), null);
});
