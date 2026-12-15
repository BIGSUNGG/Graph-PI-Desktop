import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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

test('파일이 없으면 기본값이고 roleModels 는 11칸 모두 pi 기본값(null)이다', () => {
  withTempFile((file) => {
    const settings = createSettingsStore(file).get();
    assert.equal(settings.view, DEFAULT_SETTINGS.view);
    assert.deepEqual(settings.roleModels, emptyRoleModels());
    assert.deepEqual(Object.keys(settings.roleModels), ['bot', 'hub', 'planner', 'architect', 'implementer', 'senior', 'reviewer', 'knowledge', 'merger', 'querier', 'auditor']);
  });
});

test('view 는 chat 을 받아들이고 lastProjectId 는 비어 있거나 문자열이 아니면 null 이다', () => {
  withTempFile((file) => {
    writeFileSync(file, JSON.stringify({ view: 'chat', lastProjectId: 'p1' }), 'utf8');
    const saved = createSettingsStore(file).get();
    assert.equal(saved.view, 'chat');
    assert.equal(saved.lastProjectId, 'p1');
    for (const bad of ['', 7, null, ['p1']]) {
      writeFileSync(file, JSON.stringify({ view: 'nope', lastProjectId: bad }), 'utf8');
      const settings = createSettingsStore(file).get();
      assert.equal(settings.lastProjectId, null);
      assert.equal(settings.view, DEFAULT_SETTINGS.view);
    }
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
      architect: { model: null, thinking: null },
      implementer: { model: null, thinking: null },
      senior: { model: null, thinking: null },
      reviewer: { model: 'anthropic/claude-haiku-5-5', thinking: 'max' },
      knowledge: { model: null, thinking: null },
      merger: { model: null, thinking: null },
      querier: { model: null, thinking: null },
      auditor: { model: null, thinking: null },
    });
    assert.ok(!('stranger' in settings.roleModels));
  });
});

test('merger 슬롯을 저장·재읽기하고 merger 가 없는 옛 설정 파일도 null 로 채운다', () => {
  withTempFile((file) => {
    writeFileSync(file, JSON.stringify({ roleModels: { reviewer: { model: 'm', thinking: 'low' } } }), 'utf8');
    assert.deepEqual(createSettingsStore(file).get().roleModels.merger, { model: null, thinking: null });
    const store = createSettingsStore(file);
    const roleModels = store.set({ roleModels: { ...store.get().roleModels, merger: { model: 'anthropic/claude-haiku-5-5', thinking: 'xhigh' } } }).roleModels;
    assert.deepEqual(roleModels.merger, { model: 'anthropic/claude-haiku-5-5', thinking: 'xhigh' });
    assert.deepEqual(createSettingsStore(file).get().roleModels.merger, { model: 'anthropic/claude-haiku-5-5', thinking: 'xhigh' });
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
    store.set({ view: 'chat' });
    const roleModels = emptyRoleModels();
    roleModels.implementer = { model: 'opencode-go/deepseek-v4.1-flash', thinking: 'max' };
    const saved = store.set({ roleModels });
    assert.equal(saved.view, 'chat');
    assert.deepEqual(saved.roleModels.implementer, { model: 'opencode-go/deepseek-v4.1-flash', thinking: 'max' });

    const reloaded = createSettingsStore(file).get();
    assert.deepEqual(reloaded.roleModels, saved.roleModels);
    assert.equal(reloaded.view, 'chat');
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

test('set: 실행 인자로 못 쓰는 모델 문자열(" 제어 문자)은 null 로 좁히고 `:free` 같은 값은 그대로 둔다', () => {
  withTempFile((file) => {
    const store = createSettingsStore(file);
    const roleModels = emptyRoleModels();
    roleModels.bot.model = 'a/b"c';
    roleModels.hub.model = `a/b${String.fromCharCode(10)}c`;
    roleModels.planner.model = 'openrouter/vendor/model:free';
    const saved = store.set({ roleModels });
    assert.equal(saved.roleModels.bot.model, null);
    assert.equal(saved.roleModels.hub.model, null);
    assert.equal(saved.roleModels.planner.model, 'openrouter/vendor/model:free');
  });
});

test('set: 파일 쓰기가 실패하면 던지고 메모리 값은 마지막으로 저장된 값 그대로다(임시 파일도 남지 않는다)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gp-store-fail-'));
  try {
    const file = join(dir, 'settings.json');
    const store = createSettingsStore(file);
    store.set({ view: 'chat' });
    // 저장 경로를 폴더로 바꿔 rename 을 실패시킨다.
    rmSync(file);
    mkdirSync(file);
    const roleModels = emptyRoleModels();
    roleModels.bot.model = 'a/b';
    assert.throws(() => store.set({ roleModels }));
    assert.equal(store.get().roleModels.bot.model, null);
    assert.equal(store.get().view, 'chat');
    assert.deepEqual(readdirSync(dir), ['settings.json']);
    // 다시 쓸 수 있게 되면 정상 저장된다.
    rmSync(file, { recursive: true });
    assert.equal(store.set({ roleModels }).roleModels.bot.model, 'a/b');
    assert.equal(createSettingsStore(file).get().roleModels.bot.model, 'a/b');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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

test('view: 없어진 화면(orchestration·history)은 기본 화면으로, bots 는 대화로, 모르는 화면은 기본 화면으로 읽는다', () => {
  withTempFile((file) => {
    for (const removed of ['orchestration', 'history']) {
      writeFileSync(file, JSON.stringify({ view: removed }), 'utf8');
      assert.equal(createSettingsStore(file).get().view, DEFAULT_SETTINGS.view, removed);
    }
    writeFileSync(file, JSON.stringify({ view: 'bots' }), 'utf8');
    assert.equal(createSettingsStore(file).get().view, 'chat');
    writeFileSync(file, JSON.stringify({ view: 'nowhere' }), 'utf8');
    assert.equal(createSettingsStore(file).get().view, DEFAULT_SETTINGS.view);
  });
});

test('keptProjectIds: 문자열 id 만 남기고 빈 값·중복·다른 타입은 버리며 저장하면 그대로 읽힌다', () => {
  withTempFile((file) => {
    writeFileSync(file, JSON.stringify({ keptProjectIds: ['p1', '', 7, null, 'p1', 'p2'] }), 'utf8');
    const store = createSettingsStore(file);
    assert.deepEqual(store.get().keptProjectIds, ['p1', 'p2']);
    store.set({ keptProjectIds: ['p3'] });
    assert.deepEqual(createSettingsStore(file).get().keptProjectIds, ['p3']);
    writeFileSync(file, JSON.stringify({ keptProjectIds: 'p1' }), 'utf8');
    assert.deepEqual(createSettingsStore(file).get().keptProjectIds, []);
    // 반환값을 바꿔도 저장소 값은 그대로다.
    const copy = store.get();
    copy.keptProjectIds.push('x');
    assert.deepEqual(store.get().keptProjectIds, ['p3']);
  });
});
