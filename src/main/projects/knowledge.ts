/**
 * 프로젝트 전용 지식 관리자 세션 하나의 보장·재개와 Root 반영 요청(설계 §4.5.3~4.5.4).
 * 실행 순서와 판정만 두고 파일·Orca·pi 는 의존으로 받는다.
 */
import { randomUUID } from 'node:crypto';
import { addWikiWriter, appendGroupEvent, groupReflectionInfo } from '../../../packages/harness/src/wiki/store.ts';
import { botSessionName } from '../../shared/bots/names.ts';
import { SESSION_ROLE_LABELS, type Project } from '../../shared/contract/bots.ts';
import type { PiSession } from '../../shared/contract/pi.ts';
import type { OrcaRunResult } from '../orca/cli.ts';
import type { LaunchRequest } from '../pi/launch.ts';
import { projectScope } from '../pi/launch.ts';
import { rootDir, wikiDir } from '../paths.ts';
import { KNOWLEDGE_RESUME_PROMPT, rootKnowledgeLines } from '../preset.ts';
import { appendProjectRecord, readProjectSnapshot } from '../harness/bridge.ts';
import { nextSeq, projectMessageRecord } from '../harness/message-records.ts';
import type { GroupStore } from '../state/groups.ts';
import type { ProjectStore } from '../state/projects.ts';

export const PROJECT_MISSING_MESSAGE = '프로젝트를 찾을 수 없습니다.';
export const PROJECT_DELETING_MESSAGE = '프로젝트를 삭제하는 중입니다.';
export const KNOWLEDGE_ROOM_NAME = botSessionName(SESSION_ROLE_LABELS.knowledge);
export const KNOWLEDGE_REFLECT_SAY = '반영 대기 있음';

export type KnowledgeDeps = {
  projects: Pick<ProjectStore, 'get' | 'setKnowledge'>;
  groups?: Pick<GroupStore, 'get'>;
  launch(req: LaunchRequest): Promise<OrcaRunResult<{ sessionId: string; terminalId: string }>>;
  closeTerminal(terminalId: string): Promise<unknown>;
  sessionFileExists(sessionId: string): boolean;
  cliPath(): string;
  newSessionId(): string;
  ensureModel?: () => void;
};

export type KnowledgeManager = {
  ensureRootKnowledge(projectId: string, active?: readonly Pick<PiSession, 'id'>[]): Promise<OrcaRunResult<{ sessionId: string }>>;
  reflect(projectId: string, mergeGroupId: string, hubSessionId: string): Promise<OrcaRunResult<void>>;
};

const isGone = (deps: Pick<KnowledgeDeps, 'projects'>, projectId: string): boolean => {
  const current = deps.projects.get(projectId);
  return current === null || current.deleting !== null;
};

export function createKnowledgeManager(deps: KnowledgeDeps): KnowledgeManager {
  const ensureRootKnowledge: KnowledgeManager['ensureRootKnowledge'] = async (projectId, active) => {
    const project = deps.projects.get(projectId);
    if (project === null) return { ok: false, error: PROJECT_MISSING_MESSAGE };
    if (project.deleting !== null) return { ok: false, error: PROJECT_DELETING_MESSAGE };
    if (project.knowledgeSessionId !== null && active !== undefined && active.some((session) => session.id === project.knowledgeSessionId)) {
      return { ok: true, result: { sessionId: project.knowledgeSessionId } };
    }
    // reflect 처럼 살아 있는 세션 목록 없이 부를 때는 기록된 터미널을 살아 있다고 본다.
    if (project.knowledgeSessionId !== null && active === undefined && project.knowledgeTerminalId !== null) {
      return { ok: true, result: { sessionId: project.knowledgeSessionId } };
    }

    const recorded = project.knowledgeSessionId;
    const hasFile = recorded !== null && deps.sessionFileExists(recorded);
    const resume = hasFile;
    const sessionId = hasFile ? (recorded as string) : deps.newSessionId();
    if (!hasFile) {
      await deps.projects.setKnowledge(project.id, { sessionId, terminalId: null });
      try {
        await addWikiWriter(wikiDir(project.folder), sessionId);
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    }

    if (project.knowledgeTerminalId !== null) await deps.closeTerminal(project.knowledgeTerminalId).catch(() => undefined);
    const context = (id: string) => ({
      projectId: project.id,
      projectName: project.name,
      projectFolder: rootDir(project.folder),
      cliPath: deps.cliPath(),
      sessionId: id,
      repos: project.repos.map((repo) => repo.path),
    });
    const request: LaunchRequest = {
      role: 'knowledge',
      cwd: rootDir(project.folder),
      scope: projectScope(project.folder),
      title: KNOWLEDGE_ROOM_NAME,
      sessionId,
      systemPrompt: (id) => rootKnowledgeLines(context(id)),
      firstPrompt: KNOWLEDGE_RESUME_PROMPT,
      ...(resume ? { resume: { prompt: KNOWLEDGE_RESUME_PROMPT } } : {}),
    };
    deps.ensureModel?.();
    const launched = await deps.launch(request);
    if (!launched.ok) return launched;
    if (isGone(deps, project.id)) {
      await deps.closeTerminal(launched.result.terminalId).catch(() => undefined);
      return { ok: false, error: PROJECT_DELETING_MESSAGE };
    }
    await deps.projects.setKnowledge(project.id, { sessionId: launched.result.sessionId, terminalId: launched.result.terminalId });
    return { ok: true, result: { sessionId: launched.result.sessionId } };
  };

  const reflect: KnowledgeManager['reflect'] = async (projectId, mergeGroupId, hubSessionId) => {
    const project = deps.projects.get(projectId);
    if (project === null) return { ok: false, error: PROJECT_MISSING_MESSAGE };
    if (project.deleting !== null) return { ok: false, error: PROJECT_DELETING_MESSAGE };
    const mergeGroup = deps.groups?.get(mergeGroupId) ?? null;
    if (mergeGroup === null || mergeGroup.preset !== 'merge' || mergeGroup.mergeTarget === null) {
      return { ok: false, error: 'Merge 그룹이 아닙니다.' };
    }
    const targetId = mergeGroup.mergeTarget.groupId;
    const targetName = deps.groups?.get(targetId)?.name ?? mergeGroup.name.replace(/^병합-/, '');
    const rootWiki = wikiDir(project.folder);
    const info = await groupReflectionInfo(rootWiki, targetId);
    if (info.state === 'none' || info.mergeGroupId !== mergeGroupId) {
      await appendGroupEvent(rootWiki, {
        groupId: targetId,
        name: targetName,
        state: 'merged',
        mergeGroupId,
        mergeHubSessionId: hubSessionId,
        by: { actor: 'app' },
      });
    }
    const ensured = await ensureRootKnowledge(project.id);
    if (!ensured.ok) return { ok: false, error: `지식 관리자를 시작하지 못했습니다: ${ensured.error}` };
    const snapshot = await readProjectSnapshot(project.folder, project.id);
    const now = new Date().toISOString();
    const record = projectMessageRecord({
      projectId: project.id,
      id: `m_${randomUUID().slice(0, 12)}`,
      seq: nextSeq(snapshot),
      at: now,
      from: 'app',
      to: KNOWLEDGE_ROOM_NAME,
      body: KNOWLEDGE_REFLECT_SAY,
    });
    const appended = await appendProjectRecord(project.folder, record);
    if (!appended.ok) return { ok: false, error: appended.error ?? '메시지를 기록하지 못했습니다' };
    return { ok: true, result: undefined };
  };

  return { ensureRootKnowledge, reflect };
}

/** 프로젝트 기록에서 지식 관리자 방 표시 이름을 만든다. */
export const knowledgeSessionName = (): string => KNOWLEDGE_ROOM_NAME;

export type { Project };
