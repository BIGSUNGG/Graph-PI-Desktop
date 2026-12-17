/**
 * 자동 이어하기 카드 — 목업 M13(닫기·트레이 대화상자의 자동 이어하기).
 * 앱 시작 직후 main 이 실행 중이던 세션을 순서대로 이어하고, 진행 상황을 `resume-progress` 로 푸시한다.
 * 카드를 닫아도 이어하기는 계속된다(진행은 main 이 소유).
 */
import * as stylex from '@stylexjs/stylex';
import { Button } from '@astryxdesign/core';
import { useEffect, useState, type ReactElement } from 'react';
import type { ResumeItem, ResumeReport } from '../../../shared/contract/index.ts';
import { SESSION_ROLE_LABELS, type SessionRole } from '../../../shared/contract/bots.ts';
import { invokeApi, subscribePush } from '../dialogs/invoke.ts';

const styles = stylex.create({
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: 9,
    margin: '10px 14px 0',
    padding: '12px 13px',
    border: '1px solid var(--color-border-control)',
    borderRadius: 11,
    backgroundColor: 'var(--color-background-card)',
    boxShadow: 'var(--shadow-high)',
  },
  head: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
    fontSize: 13,
    fontWeight: 600,
  },
  x: {
    border: 0,
    background: 'transparent',
    color: 'var(--color-text-disabled)',
    font: 'inherit',
    fontSize: 16,
    lineHeight: 1,
    cursor: 'pointer',
    padding: '0 2px',
  },
  items: { display: 'flex', flexDirection: 'column', gap: 6 },
  item: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    padding: '7px 8px',
    border: '1px solid var(--color-border)',
    borderRadius: 7,
    backgroundColor: 'var(--color-background-body)',
  },
  title: { fontSize: 12.5 },
  dim: { color: 'var(--color-text-disabled)' },
  err: { fontSize: 11, color: 'var(--color-text-error)' },
  done: { flexShrink: 0, fontSize: 11, color: 'var(--color-success)' },
  running: { flexShrink: 0, fontSize: 11, color: 'var(--color-text-disabled)' },
  act: { flex: 'none', display: 'flex', alignItems: 'center' },
});

function roleLabel(role: string): string {
  if (role === 'user-direct') return '사용자 직접';
  if (role === 'auditor') return '감사자';
  return SESSION_ROLE_LABELS[role as SessionRole] ?? role;
}

function summaryOf(report: ResumeReport): string {
  const running = report.items.filter((item) => item.state === 'running').length;
  const failed = report.items.some((item) => item.state === 'failed');
  return running > 0 || failed
    ? `이전에 실행 중이던 세션 ${report.items.length}개를 이어하는 중…`
    : `이전 세션 ${report.items.length}개를 이어했습니다.`;
}

export function ResumeCard(): ReactElement | null {
  const [report, setReport] = useState<ResumeReport | null>(null);
  const [hidden, setHidden] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void invokeApi('resume:state', undefined).then((result) => {
      if (alive && result !== null) setReport(result);
    });
    const unsubscribe = subscribePush((event) => {
      if (event.type === 'resume-progress') setReport(event.report);
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  if (hidden || report === null || report.items.length === 0) return null;

  const retry = async (item: ResumeItem): Promise<void> => {
    setRetrying(item.sessionId);
    await invokeApi('resume:retry', { sessionId: item.sessionId });
    setRetrying(null);
  };

  return (
    <section {...stylex.props(styles.card)} role="status" aria-label="자동 이어하기 카드" data-resume-card="">
      <div {...stylex.props(styles.head)}>
        <b>{summaryOf(report)}</b>
        <button type="button" {...stylex.props(styles.x)} aria-label="이어하기 카드 닫기" onClick={() => setHidden(true)}>
          ×
        </button>
      </div>
      <div {...stylex.props(styles.items)}>
        {report.items.map((item) => (
          <div key={item.sessionId} {...stylex.props(styles.item)} data-resume-session={item.sessionId} data-state={item.state}>
            <div>
              <div {...stylex.props(styles.title)}>
                {item.title} <span {...stylex.props(styles.dim)}>· {roleLabel(item.role)}</span>
              </div>
              {item.state === 'failed' ? (
                <div {...stylex.props(styles.err)}>실패 — 원인: {item.reason ?? '알 수 없는 오류'}</div>
              ) : null}
            </div>
            <div {...stylex.props(styles.act)}>
              {item.state === 'running' ? <span {...stylex.props(styles.running)}>이어하는 중…</span> : null}
              {item.state === 'done' ? <span {...stylex.props(styles.done)}>완료</span> : null}
              {item.state === 'failed' ? (
                <Button
                  label="재시도"
                  size="sm"
                  isDisabled={retrying === item.sessionId}
                  onClick={() => {
                    void retry(item);
                  }}
                />
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
