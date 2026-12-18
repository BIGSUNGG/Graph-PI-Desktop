import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openEmbedder } from './embed.ts';
import { MODEL_SPEC, modelFolder } from './model-spec.ts';
import { pool } from './onnx-embedder.ts';

test('openEmbedder returns model-missing without ready.json', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wiki-embed-'));
  const opened = await openEmbedder(root);
  assert.equal(opened.ok, false);
  if (!opened.ok) {
    assert.equal(opened.reason, 'model-missing');
    assert.match(opened.error, /내려받지/);
  }
});

test('openEmbedder reports model-error when ready.json exists but files are broken', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wiki-embed-'));
  const folder = modelFolder(root, MODEL_SPEC);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'ready.json'), '{}');
  writeFileSync(join(folder, MODEL_SPEC.tokenizerFile), 'not json');
  const opened = await openEmbedder(root);
  assert.equal(opened.ok, false);
  if (!opened.ok) {
    assert.equal(opened.reason, 'model-error');
    assert.ok(opened.error.length > 0);
  }
});

test('pool cls picks the first token and normalizes', () => {
  const data = new Float32Array([3, 4, 0, 0, 0, 0]);
  const result = pool({ data, dims: [1, 2, 3] }, [[1, 0]], 'cls');
  assert.equal(result.length, 1);
  assert.equal(result[0]!.length, 3);
  assert.ok(Math.abs(result[0]![0]! - 0.6) < 1e-6);
  assert.ok(Math.abs(result[0]![1]! - 0.8) < 1e-6);
  assert.equal(result[0]![2], 0);
});

test('pool mean ignores masked tokens and handles 2d output', () => {
  const data = new Float32Array([1, 0, 1, 0, 0, 0, 3, 4, 5]);
  const mean = pool({ data, dims: [1, 3, 3] }, [[1, 1, 0]], 'mean');
  assert.equal(mean.length, 1);
  const norm = Math.hypot(mean[0]![0]!, mean[0]![1]!, mean[0]![2]!);
  assert.ok(Math.abs(norm - 1) < 1e-5);
  assert.ok(Math.abs(mean[0]![0]! - 1 / Math.sqrt(2)) < 1e-5);

  const flat = pool({ data: new Float32Array([0, 5, 0, 0]) , dims: [2, 2] }, [], 'cls');
  assert.deepEqual(flat.map((row) => [...row]), [[0, 1], [0, 0]]);
});
