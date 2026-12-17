import assert from 'node:assert/strict';
import test from 'node:test';
import type { AuthProvider } from '../../../shared/contract/auth.ts';
import { hasUnloggedModels, isUnloggedModel, modelOptionLabel, providerOfModel } from './auth-models.ts';

const providers: AuthProvider[] = [
  { id: 'anthropic', name: 'Anthropic', methods: ['api_key'], loggedIn: true, source: 'stored', label: 'API 키' },
  { id: 'opencode-go', name: 'OpenCode Go', methods: ['api_key'], loggedIn: false, source: null, label: null },
];

test('providerOfModel: provider/model 에서 제공자만 뽑고 구분자 없는 값은 빈 문자열이다', () => {
  assert.equal(providerOfModel('opencode-go/deepseek'), 'opencode-go');
  assert.equal(providerOfModel('plain'), '');
  assert.equal(providerOfModel('/leading'), '');
});

test('isUnloggedModel: 아는 제공자가 미로그인일 때만 참이다', () => {
  assert.equal(isUnloggedModel('opencode-go/deepseek', providers), true);
  assert.equal(isUnloggedModel('anthropic/claude', providers), false);
  assert.equal(isUnloggedModel('unknown/model', providers), false);
  assert.equal(isUnloggedModel('plain', providers), false);
});

test('modelOptionLabel: 미로그인 모델에만 경고 접두사를 붙인다', () => {
  assert.equal(modelOptionLabel('opencode-go/deepseek', providers), '⚠ opencode-go/deepseek');
  assert.equal(modelOptionLabel('anthropic/claude', providers), 'anthropic/claude');
  assert.equal(hasUnloggedModels(['anthropic/claude', 'opencode-go/x'], providers), true);
  assert.equal(hasUnloggedModels(['anthropic/claude'], providers), false);
});
