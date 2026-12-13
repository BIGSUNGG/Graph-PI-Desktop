/**
 * 오케스트레이션 화면 — Orca 스냅샷의 run·task·worker·gate 를 **읽기 전용**으로 보여준다.
 * 목업 `renderOrch`(mock/index.html:2111-2155) 구조를 따르되 쓰기 버튼은 두지 않는다.
 * 스냅샷은 store(`state.orca`)가 `orca:snapshot` 호출과 `evt:push` 로 이미 채운 값을 쓴다.
 */
import { Selector } from '@astryxdesign/core';
import { colorVars } from '@astryxdesign/core/theme/tokens.stylex';
import * as stylex from '@stylexjs/stylex';
import { useState, type ReactElement } from 'react';
import type { OrcaTask, OrcaWorker } from '../../../shared/contract/index.ts';
import { useApp } from '../state/hooks.ts';
import { orcaConnected } from '../state/orca-connected.ts';
import { cx } from '../styles/cx.ts';
import { pillClassName, pillDotClassName } from '../styles/pill.stylex.ts';
import { atoms } from '../styles/atoms.stylex.ts';

const styles = stylex.create({
  chk: {
    width: 13,
    height: 13,
    flexShrink: 0,
    stroke: 'var(--color-success)',
    strokeWidth: 2,
    fill: 'none',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    strokeDasharray: '16',
    animationName: stylex.keyframes({ from: { strokeDashoffset: 16 } }),
    animationDuration: '0.6s',
    animationTimingFunction: 'ease-out',
    animationFillMode: 'both',
  },
  panel: {
    border: '1px solid var(--color-border)',
    borderRadius: 12,
    backgroundColor: 'var(--color-background-card)',
    boxShadow: 'var(--shadow-low)',
    padding: 12,
    overflow: 'auto',
  },
  panelTitle: {
    margin: '0 0 8px',
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--color-text-disabled)',
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
  },
  orch: { display: 'flex', flexDirection: 'column', gap: 10, height: '100%' },
  head: { display: 'flex', alignItems: 'center', gap: 8 },
  grid: {
    display: 'grid',
    gridTemplateColumns: '1.25fr 1fr 1.1fr',
    gap: 10,
    flex: 1,
    minHeight: 0,
  },
  task: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 9,
    paddingBlock: 8,
    paddingInline: 9,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colorVars['--color-border'],
    borderRadius: 9,
    backgroundColor: 'color-mix(in srgb, var(--color-text-primary) 3%, transparent)',
    marginBottom: 6,
  },
  taskBlocked: {
    opacity: 0.9,
    borderColor: 'color-mix(in srgb, var(--color-text-warning) 30%, transparent)',
  },
  taskDone: { opacity: 0.7 },
  tMain: { minWidth: 0 },
  tTitle: { fontSize: 12 },
  deps: { marginTop: 3, fontSize: 10, color: colorVars['--color-text-disabled'] },
  worker: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    paddingBlock: 8,
    paddingInline: 9,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colorVars['--color-border'],
    borderRadius: 9,
    backgroundColor: 'color-mix(in srgb, var(--color-text-primary) 3%, transparent)',
    marginBottom: 6,
    cursor: 'pointer',
    fontSize: 11.5,
    transitionProperty: 'background-color, border-color',
    transitionDuration: '.12s',
    ':hover': { backgroundColor: 'color-mix(in srgb, var(--color-text-primary) 6%, transparent)' },
  },
  wMeta: {
    marginLeft: 'auto',
    display: 'flex',
    gap: 6,
    alignItems: 'center',
    fontSize: 10,
    color: colorVars['--color-text-disabled'],
  },
  gate: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    paddingBlock: 6,
    paddingInline: 9,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: colorVars['--color-border'],
    borderRadius: 8,
    fontSize: 11.5,
    marginBottom: 5,
  },
  progressRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 10.5,
    color: colorVars['--color-text-disabled'],
    marginBottom: 8,
  },
  track: {
    flex: 1,
    height: 4,
    borderRadius: 999,
    backgroundColor: 'color-mix(in srgb, var(--color-text-primary) 8%, transparent)',
    overflow: 'hidden',
  },
});

/** task 상태 → `.pill` 변형(목업 :2136). queued 는 상태색 없이 기본 pill 이다. */
const TASK_PILL: Record<OrcaTask['state'], string> = {
  running: 'running',
  done: 'done',
  blocked: 'idle',
  queued: '',
};

/** worker 상태 → `.pill` 변형(목업 :2144). `working` 은 running 색이다. */
function workerPill(state: OrcaWorker['state']): string {
  if (state === 'done') return 'done';
  if (state === 'waiting') return 'idle';
  return 'running';
}

function pillClass(variant: string): string {
  return pillClassName(variant);
}

/** 목업은 `HH:MM` 문자열을 그대로 썼다(:715). 계약은 ISO 이므로 화면에서 `MM-DD HH:MM` 으로 자른다. */
function stampOf(iso: string | null): string {
  if (iso === null) return '미확인';
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '미확인';
  const date = new Date(at);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${month}-${day} ${hours}:${minutes}`;
}

export function OrchestrationView(): ReactElement {
  const { orca, status } = useApp();
  const [runId, setRunId] = useState<string | null>(null);
  const { runs, tasks, workers, gates } = orca.orchestration;

  // Orca 오프라인이면 표를 그리지 않는다(목업 :1216-1219 의 `setOrca` 와 같은 문구).
  if (!orcaConnected(status, orca)) {
    return <div className={cx('empty', atoms.empty)}>{status === null ? 'Orca 연결 확인 중…' : 'Orca 연결 없음'}</div>;
  }

  // 선택이 없거나 사라진 run 이면 첫 run 을 쓴다(목업 :2113-2114 와 같은 기본값).
  const run = runs.find((entry) => entry.id === runId) ?? runs[0] ?? null;
  const runTasks = run === null ? [] : tasks.filter((task) => task.runId === run.id);
  const runWorkers = run === null ? [] : workers.filter((worker) => worker.runId === run.id);
  const runGates = run === null ? [] : gates.filter((gate) => gate.runId === run.id);
  const doneCount = runTasks.filter((task) => task.state === 'done').length;
  const percent = runTasks.length === 0 ? 0 : Math.round((doneCount / runTasks.length) * 100);

  return (
    <div className={cx('orch', styles.orch)}>
      <div className={cx('orch-head', styles.head)}>
        <Selector
          label="실행 선택"
          isLabelHidden
          size="sm"
          width={280}
          value={run === null ? '' : run.id}
          onChange={(next) => {
            setRunId(next === null || next === '' ? null : next);
          }}
          options={
            runs.length === 0
              ? [{ value: '', label: '실행 없음' }]
              : runs.map((entry) => ({ value: entry.id, label: `${entry.id} — 목적: ${entry.goal}` }))
          }
        />
        <span className={pillClassName('readonly')}>읽기 전용</span>
        <span className={cx('muted', atoms.muted)}>
          {run === null
            ? '실행 없음'
            : `목적: ${run.goal} · 상태 ${run.status} · 시작 ${stampOf(run.startedAt)} · task ${runTasks.length}개`}
        </span>
        {orca.stale ? <span className={pillClassName('idle')}>지난 값</span> : null}
      </div>

      <div {...stylex.props(styles.grid)}>
        <section className={cx('panel', styles.panel)} aria-label="Task">
          <h3 className={cx('', styles.panelTitle)}>Task</h3>
          {runTasks.length === 0 ? (
            <p className={cx('empty', atoms.empty)}>{run === null ? '실행 없음' : 'Task 없음'}</p>
          ) : (
            <>
              <div className={cx('progress-row', styles.progressRow)}>
                <span>
                  완료 {doneCount}/{runTasks.length}
                </span>
                <div className={cx('track', styles.track)}>
                  <i style={{ width: `${percent}%` }} />
                </div>
              </div>
              {runTasks.map((task) => (
                <div
                  key={task.id}
                  {...stylex.props(
                    styles.task,
                    task.state === 'blocked' && styles.taskBlocked,
                    task.state === 'done' && styles.taskDone,
                  )}
                >
                  <span className={pillClass(TASK_PILL[task.state])}>
                    <span className={pillDotClassName()} />
                    {task.state}
                  </span>
                  <div {...stylex.props(styles.tMain)}>
                    <div {...stylex.props(styles.tTitle)}>
                      {task.id} · {task.title}
                    </div>
                    <div {...stylex.props(styles.deps)}>
                      {(task.dependsOn ?? []).length === 0
                        ? 'deps 없음'
                        : `deps ${(task.dependsOn ?? []).join(', ')}`}
                    </div>
                  </div>
                </div>
              ))}
            </>
          )}
        </section>

        <section className={cx('panel', styles.panel)} aria-label="Worker">
          <h3 className={cx('', styles.panelTitle)}>Worker</h3>
          {runWorkers.length === 0 ? (
            <p className={cx('empty', atoms.empty)}>{run === null ? '실행 없음' : 'Worker 없음'}</p>
          ) : (
            runWorkers.map((worker) => (
              <div key={worker.id} className={cx('worker', styles.worker)}>
                <span>
                  {worker.id} · {worker.taskId}
                </span>
                <span {...stylex.props(styles.wMeta)}>
                  <span className={pillClassName()}>{worker.host}</span>
                  {worker.attention ? <span className={pillClassName('attention')}>주의</span> : null}
                  <span className={pillClassName()}>{worker.terminalState}</span>
                  <span className={pillClass(workerPill(worker.state))}>
                    <span className={pillDotClassName()} />
                    {worker.state}
                  </span>
                </span>
              </div>
            ))
          )}
        </section>

        <section className={cx('panel', styles.panel)} aria-label="Gate">
          <h3 className={cx('', styles.panelTitle)}>Gate</h3>
          {runGates.length === 0 ? (
            <p className={cx('empty', atoms.empty)}>{run === null ? '실행 없음' : 'Gate 없음'}</p>
          ) : (
            runGates.map((gate) => (
              <div key={gate.id} className={cx('gate', styles.gate)}>
                {gate.state === 'passed' ? (
                  <svg className={cx('chk', styles.chk)} viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M3 8.5 6.5 12 13 4.5" />
                  </svg>
                ) : null}
                <span>{gate.name}</span>
                <span className={pillClass(gate.state === 'passed' ? 'done' : 'idle')}>
                  <span className={pillDotClassName()} />
                  {gate.state}
                </span>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
