import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { appendGroupEvent, groupReflectionInfo } from '../../../packages/harness/src/wiki/store.ts';
import type { RunResult } from '../run-result.ts';
import { readProjectSnapshot } from '../harness/bridge.ts';
import { createProjectStore } from '../state/projects.ts';
import type { GroupRecord, GroupStore } from '../state/groups.ts';
import { createKnowledgeManager, KNOWLEDGE_REFLECT_SAY, KNOWLEDGE_ROOM_NAME } from './knowledge.ts';
import { KNOWLEDGE_RESUME_PROMPT, rootKnowledgeLines } from '../preset.ts';
import { rootDir, wikiDir } from '../paths.ts';
import type { LaunchRequest } from '../pi/launch.ts';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'gpd-knowledge-'));
  const projects = createProjectStore(join(dir, 'projects.json'));
  const launches: LaunchRequest[] = [];
  const closed: string[] = [];
  let launchError: string | null = null;
  let modelCalls = 0;
  let next = 1;
  return {
    dir,
    projects,
    launches,
    closed,
    setLaunchError: (error: string | null) => {
      launchError = error;
    },
    modelCalls: () => modelCalls,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
    deps: {
      projects,
      launch: async (req: LaunchRequest): Promise<RunResult<{ sessionId: string; terminalId: string }>> => {
        launches.push(req);
        return launchError === null
          ? { ok: true, result: { sessionId: req.sessionId ?? `s${next}`, terminalId: `t${next++}` } }
          : { ok: false, error: launchError };
      },
      closeTerminal: async (id: string) => {
        closed.push(id);
      },
      sessionFileExists: () => false,
      cliPath: () => 'C:/app/cli.ts',
      newSessionId: () => `fresh-${next++}`,
      ensureModel: () => {
        modelCalls += 1;
      },
    },
  };
}

test('ensureRootKnowledge: 지식 관리자를 만들고 작성자로 등록하며 모델 준비를 시작한다', async () => {
  const f = fixture();
  try {
    const project = await f.projects.create({ name: 'Nimbus', slug: 'nimbus', folder: join(f.dir, 'Nimbus'), repos: [] });
    const manager = createKnowledgeManager(f.deps);
    const result = await manager.ensureRootKnowledge(project.id);
    assert.deepEqual(result, { ok: true, result: { sessionId: 'fresh-1' } });
    assert.equal(f.launches.length, 1);
    const req = f.launches[0]!;
    assert.equal(req.role, 'knowledge');
    assert.equal(req.sessionId, 'fresh-1');
    assert.equal(req.cwd, rootDir(project.folder));
    assert.equal(req.title, KNOWLEDGE_ROOM_NAME);
    assert.equal(req.firstPrompt, KNOWLEDGE_RESUME_PROMPT);
    assert.equal(req.resume, undefined);
    const system = typeof req.systemPrompt === 'function' ? req.systemPrompt('fresh-1') : req.systemPrompt;
    assert.equal(
      system,
      rootKnowledgeLines({
        projectId: project.id,
        projectName: 'Nimbus',
        projectFolder: rootDir(project.folder),
        cliPath: 'C:/app/cli.ts',
        sessionId: 'fresh-1',
        repos: [],
      }),
    );
    assert.equal(f.modelCalls(), 1);
    assert.equal(f.projects.get(project.id)?.knowledgeSessionId, 'fresh-1');
    assert.equal(f.projects.get(project.id)?.knowledgeTerminalId, 't2');
    const writers = readFileSync(join(wikiDir(project.folder), '.wiki', 'writers.json'), 'utf8');
    assert.ok(writers.includes('"fresh-1"'));
  } finally {
    f.cleanup();
  }
});

test('ensureRootKnowledge: 기록된 세션 파일이 있으면 재개하고 다시 만들지 않는다', async () => {
  const f = fixture();
  try {
    const project = await f.projects.create({ name: 'Nimbus', slug: 'nimbus', folder: join(f.dir, 'Nimbus'), repos: [] });
    await f.projects.setKnowledge(project.id, { sessionId: 'old-k', terminalId: 'old-t' });
    const manager = createKnowledgeManager({ ...f.deps, sessionFileExists: (id) => id === 'old-k' });
    const result = await manager.ensureRootKnowledge(project.id, []);
    assert.deepEqual(result, { ok: true, result: { sessionId: 'old-k' } });
    assert.equal(f.launches[0]?.resume?.prompt, KNOWLEDGE_RESUME_PROMPT);
    assert.equal(f.launches[0]?.sessionId, 'old-k');
    assert.deepEqual(f.closed, ['old-t']);
    assert.equal(f.projects.get(project.id)?.knowledgeSessionId, 'old-k');
  } finally {
    f.cleanup();
  }
});

test('ensureRootKnowledge: 살아 있는 세션 목록에 있으면 아무것도 하지 않고 삭제 중·없는 프로젝트는 거부한다', async () => {
  const f = fixture();
  try {
    const project = await f.projects.create({ name: 'Nimbus', slug: 'nimbus', folder: join(f.dir, 'Nimbus'), repos: [] });
    await f.projects.setKnowledge(project.id, { sessionId: 'k1', terminalId: 't1' });
    const manager = createKnowledgeManager(f.deps);
    assert.deepEqual(await manager.ensureRootKnowledge(project.id, [{ id: 'k1' } as never]), { ok: true, result: { sessionId: 'k1' } });
    assert.equal(f.launches.length, 0);
    assert.equal((await manager.ensureRootKnowledge('missing')).ok, false);
    await f.projects.setDeleting(project.id, { startedAt: new Date().toISOString(), lastError: null });
    assert.equal((await manager.ensureRootKnowledge(project.id)).ok, false);
  } finally {
    f.cleanup();
  }
});

test('reflect: Root merged 사건을 남기고 지식 관리자를 보장한 뒤 프로젝트 기록에 반영 대기 메시지를 넣는다', async () => {
  const f = fixture();
  try {
    const project = await f.projects.create({ name: 'Nimbus', slug: 'nimbus', folder: join(f.dir, 'Nimbus'), repos: [] });
    const groups = new Map<string, GroupRecord>([
      ['merge-1', { id: 'merge-1', name: '병합-Login', preset: 'merge', mergeTarget: { groupId: 'g-login' } } as GroupRecord],
      ['g-login', { id: 'g-login', name: 'Login', preset: 'feature', mergeTarget: null } as GroupRecord],
    ]);
    const manager = createKnowledgeManager({ ...f.deps, groups: { get: (id) => groups.get(id) ?? null } as Pick<GroupStore, 'get'> });
    const result = await manager.reflect(project.id, 'merge-1', 'hub-1');
    assert.deepEqual(result, { ok: true, result: undefined });
    const info = await groupReflectionInfo(wikiDir(project.folder), 'g-login');
    assert.equal(info.state, 'pending');
    assert.equal(info.mergeGroupId, 'merge-1');
    const snapshot = await readProjectSnapshot(project.folder, project.id);
    const msg = snapshot.messages.find((record) => record.type === 'message');
    assert.ok(msg !== undefined && msg.type === 'message');
    assert.equal(msg.body, KNOWLEDGE_REFLECT_SAY);
    assert.equal(msg.toSessionId, KNOWLEDGE_ROOM_NAME);
    assert.equal(f.launches[0]?.role, 'knowledge');
  } finally {
    f.cleanup();
  }
});

test('reflect: 다른 Merge 그룹의 반영 뒤에는 새 merged 사건을 남기고, Merge 그룹이 아니면 거부한다', async () => {
  const f = fixture();
  try {
    const project = await f.projects.create({ name: 'Nimbus', slug: 'nimbus', folder: join(f.dir, 'Nimbus'), repos: [] });
    const root = wikiDir(project.folder);
    await appendGroupEvent(root, { groupId: 'g-login', name: 'Login', state: 'merged', mergeGroupId: 'merge-old', mergeHubSessionId: 'h0', by: { actor: 'app' } });
    await appendGroupEvent(root, { groupId: 'g-login', name: 'Login', state: 'reflected', by: { actor: 'app' }, pages: ['work-g-login'] });
    const groups = new Map<string, GroupRecord>([
      ['merge-2', { id: 'merge-2', name: '병합-Login', preset: 'merge', mergeTarget: { groupId: 'g-login' } } as GroupRecord],
      ['g-login', { id: 'g-login', name: 'Login', preset: 'feature', mergeTarget: null } as GroupRecord],
      ['plain', { id: 'plain', name: 'Plain', preset: 'feature', mergeTarget: null } as GroupRecord],
    ]);
    const manager = createKnowledgeManager({ ...f.deps, groups: { get: (id) => groups.get(id) ?? null } as Pick<GroupStore, 'get'> });
    assert.equal((await manager.reflect(project.id, 'plain', 'hub-1')).ok, false);
    assert.equal((await manager.reflect(project.id, 'merge-2', 'hub-2')).ok, true);
    const info = await groupReflectionInfo(root, 'g-login');
    assert.equal(info.state, 'pending');
    assert.equal(info.mergeGroupId, 'merge-2');
  } finally {
    f.cleanup();
  }
});

test('ensureRootKnowledge: 시작 실패는 그대로 돌려주고 기록한 세션 id 는 남는다', async () => {
  const f = fixture();
  try {
    const project = await f.projects.create({ name: 'Nimbus', slug: 'nimbus', folder: join(f.dir, 'Nimbus'), repos: [] });
    f.setLaunchError('terminal down');
    const manager = createKnowledgeManager(f.deps);
    assert.deepEqual(await manager.ensureRootKnowledge(project.id), { ok: false, error: 'terminal down' });
    assert.equal(f.projects.get(project.id)?.knowledgeSessionId, 'fresh-1');
    assert.equal(f.projects.get(project.id)?.knowledgeTerminalId, null);
  } finally {
    f.cleanup();
  }
});
