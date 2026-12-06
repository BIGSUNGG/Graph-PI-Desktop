import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DEFAULT_SETTINGS } from '../../shared/contract/app.ts';
import { emptyRoleModels } from '../../shared/contract/bots.ts';
import { createSettingsStore } from './store.ts';

function withTempFile(run: (file: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'gp-store-'));
  try {
    run(join(dir, 'settings.json'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('파일이 없으면 기본값이고 roleModels 는 5칸 모두 pi 기본값(null)이다', () => {
  withTempFile((file) => {
    const settings = createSettingsStore(file).get();
    assert.equal(settings.view, DEFAULT_SETTINGS.view);
    assert.deepEqual(settings.roleModels, emptyRoleModels());
    assert.deepEqual(Object.keys(settings.roleModels), ['bot', 'hub', 'planner', 'implementer', 'reviewer']);
  });
});

test('깨진 JSON 도 기본값으로 떨어진다', () => {
  withTempFile((file) => {
    writeFileSync(file, '{ not json', 'utf8');
    assert.deepEqual(createSettingsStore(file).get(), { ...DEFAULT_SETTINGS, roleModels: emptyRoleModels() });
  });
});

test('roleModels sanitize: 알 수 없는 값은 null, 올바른 값은 유지, 빠진 칸은 null', () => {
  withTempFile((file) => {
    writeFileSync(
      file,
      JSON.stringify({
        view: 'chat',
        roleModels: {
          bot: { model: 'openai/gpt-x:free', thinking: 'high' },
          hub: { model: '  ', thinking: 'extreme' },
          planner: { model: 42, thinking: 7 },
          implementer: 'not an object',
          reviewer: { model: ' anthropic/claude-haiku-5-5 ', thinking: 'max' },
          stranger: { model: 'x', thinking: 'low' },
        },
      }),
      'utf8',
    );
    const settings = createSettingsStore(file).get();
    assert.deepEqual(settings.roleModels, {
      bot: { model: 'openai/gpt-x:free', thinking: 'high' },
      hub: { model: null, thinking: null },
      planner: { model: null, thinking: null },
      implementer: { model: null, thinking: null },
      reviewer: { model: 'anthropic/claude-haiku-5-5', thinking: 'max' },
    });
    assert.ok(!('stranger' in settings.roleModels));
  });
});

test('roleModels 가 배열·문자열이어도 던지지 않고 기본값이다', () => {
  withTempFile((file) => {
    writeFileSync(file, JSON.stringify({ roleModels: ['bot'] }), 'utf8');
    assert.deepEqual(createSettingsStore(file).get().roleModels, emptyRoleModels());
    writeFileSync(file, JSON.stringify({ roleModels: 'bot' }), 'utf8');
    assert.deepEqual(createSettingsStore(file).get().roleModels, emptyRoleModels());
  });
});

test('set: roleModels 를 통째로 바꾸고 파일에 저장하며 다른 설정은 그대로다', () => {
  withTempFile((file) => {
    const store = createSettingsStore(file);
    store.set({ view: 'history' });
    const roleModels = emptyRoleModels();
    roleModels.implementer = { model: 'opencode-go/deepseek-v4.1-flash', thinking: 'max' };
    const saved = store.set({ roleModels });
    assert.equal(saved.view, 'history');
    assert.deepEqual(saved.roleModels.implementer, { model: 'opencode-go/deepseek-v4.1-flash', thinking: 'max' });

    const reloaded = createSettingsStore(file).get();
    assert.deepEqual(reloaded.roleModels, saved.roleModels);
    assert.equal(reloaded.view, 'history');
    const onDisk = JSON.parse(readFileSync(file, 'utf8')) as { roleModels: unknown };
    assert.deepEqual(onDisk.roleModels, saved.roleModels);
  });
});

test('set: roleModels 를 안 보낸 patch 는 저장된 모델 설정을 지우지 않는다', () => {
  withTempFile((file) => {
    const store = createSettingsStore(file);
    const roleModels = emptyRoleModels();
    roleModels.bot = { model: 'a/b', thinking: 'low' };
    store.set({ roleModels });
    store.set({ listFilter: 'done' });
    store.set({ roleModels: undefined });
    assert.deepEqual(store.get().roleModels.bot, { model: 'a/b', thinking: 'low' });
  });
});

test('set: 잘못된 값은 저장 전에 null 로 좁혀진다', () => {
  withTempFile((file) => {
    const store = createSettingsStore(file);
    const bad = emptyRoleModels();
    Object.assign(bad.hub, { model: '', thinking: 'bogus' });
    assert.deepEqual(store.set({ roleModels: bad }).roleModels.hub, { model: null, thinking: null });
  });
});

test('get/set 이 돌려준 roleModels 를 바꿔도 저장소와 기본값 객체는 영향을 받지 않는다', () => {
  withTempFile((file) => {
    const store = createSettingsStore(file);
    const first = store.get();
    first.roleModels.bot.model = 'mutated/model';
    assert.equal(store.get().roleModels.bot.model, null);
    assert.equal(DEFAULT_SETTINGS.roleModels.bot.model, null);
    const saved = store.set({ view: 'chat' });
    saved.roleModels.hub.thinking = 'max';
    assert.equal(store.get().roleModels.hub.thinking, null);
  });
});

test('view: bots 같은 아직 모르는 화면은 기본 화면으로, 알려진 화면은 유지된다', () => {
  withTempFile((file) => {
    writeFileSync(file, JSON.stringify({ view: 'orchestration' }), 'utf8');
    assert.equal(createSettingsStore(file).get().view, 'orchestration');
    writeFileSync(file, JSON.stringify({ view: 'nowhere' }), 'utf8');
    assert.equal(createSettingsStore(file).get().view, DEFAULT_SETTINGS.view);
  });
});
