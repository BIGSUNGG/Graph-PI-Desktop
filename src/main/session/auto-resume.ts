/**
 * 앱이 꺼질 때 실행 중이던 세션을 시작 직후 하나씩 다시 이어한다(결정 100).
 * 결과는 카드로 보여 주고, 실패한 항목은 사용자가 다시 시도할 수 있다.
 */
import type { MutationResult, ResumeItem, ResumeReport } from '../../shared/contract/index.ts';
import type { RunningSessionRecord } from './running-store.ts';

export const AUTO_RESUME_PROMPT =
  '앱이 다시 시작되어 세션을 이어갑니다. 세션 기록을 확인하고 하던 일을 이어서 진행하세요.';

/** 역할 재개기(resumer)가 추적하지 않는 세션. 런처로 직접 이어한다. */
const DIRECT_ROLES = new Set<string>(['user-direct', 'auditor']);

export type ResumeOutcome = { ok: boolean; error: string | null };

export type AutoResumerDeps = {
  records: readonly RunningSessionRecord[];
  resumeRole: (input: { projectId: string; sessionId: string; cwd: string; prompt: string }) => Promise<ResumeOutcome>;
  resumeDirect: (record: RunningSessionRecord, prompt: string) => Promise<ResumeOutcome>;
  projectIdOf: (record: RunningSessionRecord) => string | null;
  onReport?: (report: ResumeReport) => void;
};

export type AutoResumer = {
  report(): ResumeReport;
  start(): Promise<void>;
  retry(sessionId: string): Promise<MutationResult>;
};

export function createAutoResumer(deps: AutoResumerDeps): AutoResumer {
  const records = new Map(deps.records.map((record) => [record.sessionId, record]));
  const items: ResumeItem[] = deps.records.map((record) => ({
    sessionId: record.sessionId,
    title: record.title === '' ? record.role : record.title,
    role: record.role,
    state: 'running',
    reason: null,
  }));
  let started = false;

  const report = (): ResumeReport => ({ items: items.map((item) => ({ ...item })) });
  const emit = (): void => {
    try {
      deps.onReport?.(report());
    } catch (error) {
      console.error('[auto-resume] report', error);
    }
  };

  const runOne = async (record: RunningSessionRecord): Promise<ResumeItem> => {
    const item = items.find((candidate) => candidate.sessionId === record.sessionId);
    if (item === undefined) throw new Error('auto-resume item missing');
    item.state = 'running';
    item.reason = null;
    emit();
    let outcome: ResumeOutcome;
    try {
      if (DIRECT_ROLES.has(record.role)) {
        outcome = await deps.resumeDirect(record, AUTO_RESUME_PROMPT);
      } else {
        const projectId = deps.projectIdOf(record);
        if (projectId === null) {
          outcome = { ok: false, error: '프로젝트를 찾을 수 없습니다' };
        } else {
          outcome = await deps.resumeRole({
            projectId,
            sessionId: record.sessionId,
            cwd: record.cwd,
            prompt: AUTO_RESUME_PROMPT,
          });
        }
      }
    } catch (error) {
      outcome = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    if (outcome.ok) {
      item.state = 'done';
      item.reason = null;
    } else {
      item.state = 'failed';
      item.reason = outcome.error ?? '알 수 없는 오류';
    }
    emit();
    return item;
  };

  return {
    report,
    async start() {
      if (started) return;
      started = true;
      for (const record of deps.records) {
        await runOne(record);
      }
    },
    async retry(sessionId) {
      const record = records.get(sessionId);
      const item = items.find((candidate) => candidate.sessionId === sessionId);
      if (record === undefined || item === undefined) {
        return { ok: false, error: '다시 시도할 세션을 찾을 수 없습니다' };
      }
      if (item.state === 'running') return { ok: false, error: '이미 이어하는 중입니다' };
      if (item.state === 'done') return { ok: true, error: null };
      const result = await runOne(record);
      return result.state === 'done'
        ? { ok: true, error: null }
        : { ok: false, error: result.reason ?? '세션을 이어하지 못했습니다' };
    },
  };
}
