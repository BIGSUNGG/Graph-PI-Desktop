/**
 * 프로젝트 설정 > 검증 명령 목록(목업 M8).
 * 봇이 등록한 명령과 사용자가 직접 추가한 명령을 보여 주고, 추가·삭제를 즉시 허용 목록 파일에 반영한다.
 */
import { Button } from '@astryxdesign/core';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useState, type ReactElement } from 'react';
import {
  VERIFY_CHANNELS,
  type VerifyAddResult,
  type VerifyEntry,
  type VerifyKind,
  type VerifyListResult,
  type VerifyRemoveResult,
} from '../../../shared/contract/harness.ts';
import { useApp } from '../state/hooks.ts';
import { selectedProjectId } from '../state/projects.ts';
import { verifyStyles as s } from './verify-commands.stylex.ts';

const KIND_LABELS: Record<VerifyKind, string> = {
  exact: '정확히 일치',
  prefix: '접두어',
};

type VerifyBridge = {
  invoke(channel: string, request?: unknown): Promise<unknown>;
};

function bridge(): VerifyBridge | null {
  // SAFETY: preload exposes window.api with invoke(channel, request); only the verify channels are used here.
  const candidate = (window as unknown as { api?: VerifyBridge }).api;
  return candidate ?? null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function VerifyCommandsPanel(): ReactElement {
  const { status, settings } = useApp();
  const projects = status?.projects ?? [];
  const projectId = selectedProjectId(projects, settings.lastProjectId);
  const project = projects.find((item) => item.id === projectId) ?? null;

  const [entries, setEntries] = useState<VerifyEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [command, setCommand] = useState('');
  const [kind, setKind] = useState<VerifyKind>('exact');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setEntries(null);
    setLoadError(null);
    setMutationError(null);
    setCommand('');
    if (projectId === null) return;
    const api = bridge();
    if (api === null) {
      setLoadError('앱 연결을 찾지 못했습니다.');
      return;
    }
    let live = true;
    void api
      .invoke(VERIFY_CHANNELS.list, { projectId })
      .then((raw) => {
        if (!live) return;
        const result = raw as VerifyListResult;
        if (!result.ok) {
          setLoadError(result.error);
          return;
        }
        setEntries(result.entries);
      })
      .catch((error: unknown) => {
        if (live) setLoadError(errorText(error));
      });
    return () => {
      live = false;
    };
  }, [projectId]);

  const add = (): void => {
    const trimmed = command.trim();
    if (projectId === null || trimmed === '' || busy) return;
    const api = bridge();
    if (api === null) {
      setMutationError('앱 연결을 찾지 못했습니다.');
      return;
    }
    setBusy(true);
    setMutationError(null);
    void api
      .invoke(VERIFY_CHANNELS.add, { projectId, command: trimmed, kind })
      .then((raw) => {
        const result = raw as VerifyAddResult;
        if (!result.ok) {
          setMutationError(result.error);
          return;
        }
        setEntries(result.entries);
        setCommand('');
      })
      .catch((error: unknown) => {
        setMutationError(errorText(error));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const remove = (target: string): void => {
    if (projectId === null || busy) return;
    const api = bridge();
    if (api === null) {
      setMutationError('앱 연결을 찾지 못했습니다.');
      return;
    }
    setBusy(true);
    setMutationError(null);
    void api
      .invoke(VERIFY_CHANNELS.remove, { projectId, command: target })
      .then((raw) => {
        const result = raw as VerifyRemoveResult;
        if (!result.ok) {
          setMutationError(result.error);
          return;
        }
        setEntries(result.entries);
      })
      .catch((error: unknown) => {
        setMutationError(errorText(error));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  if (projectId === null) {
    return (
      <div {...stylex.props(s.panel)} data-panel="verify-commands">
        <p {...stylex.props(s.note)}>프로젝트를 먼저 만들어 주세요. 검증 명령은 프로젝트별로 등록합니다.</p>
      </div>
    );
  }

  return (
    <div {...stylex.props(s.panel)} data-panel="verify-commands">
      <h2 {...stylex.props(s.heading)}>프로젝트 설정 · 검증 명령 — {project?.name ?? projectId}</h2>
      <p {...stylex.props(s.note)}>
        검증 명령은 프로젝트별 허용 목록에 저장되며, 리뷰어·감사자가 이 목록에 있는 명령만 실행할 수 있습니다.
      </p>

      <form
        {...stylex.props(s.form)}
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <label {...stylex.props(s.field)}>
          <span>검증 명령</span>
          <input
            {...stylex.props(s.input)}
            type="text"
            aria-label="검증 명령"
            placeholder="예: npm test"
            value={command}
            onChange={(event) => setCommand(event.target.value)}
          />
        </label>
        <label {...stylex.props(s.field)}>
          <span>일치 방식</span>
          <select
            {...stylex.props(s.kind)}
            aria-label="일치 방식"
            value={kind}
            onChange={(event) => setKind(event.target.value === 'prefix' ? 'prefix' : 'exact')}
          >
            <option value="exact">정확히 일치</option>
            <option value="prefix">접두어</option>
          </select>
        </label>
        <Button type="submit" variant="primary" size="sm" label="추가" isDisabled={busy || command.trim() === ''} />
      </form>

      {loadError !== null ? (
        <p {...stylex.props(s.error)} role="alert">
          검증 명령을 불러오지 못했습니다: {loadError}
        </p>
      ) : entries === null ? (
        <p {...stylex.props(s.status)} role="status">
          검증 명령을 읽는 중입니다…
        </p>
      ) : entries.length === 0 ? (
        <p {...stylex.props(s.empty)}>등록된 검증 명령이 없습니다.</p>
      ) : (
        <table {...stylex.props(s.table)} aria-label="검증 명령 목록">
          <thead>
            <tr>
              <th {...stylex.props(s.th)}>명령</th>
              <th {...stylex.props(s.th)}>종류</th>
              <th {...stylex.props(s.th)}>추가한 주체</th>
              <th {...stylex.props(s.th)}>사유</th>
              <th {...stylex.props(s.th)} aria-label="동작" />
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.command} data-verify-command={entry.command}>
                <td {...stylex.props(s.td, s.command)}>{entry.command}</td>
                <td {...stylex.props(s.td)}>{KIND_LABELS[entry.kind]}</td>
                <td {...stylex.props(s.td)}>{entry.addedBy === 'bot' ? 'Bot' : '사용자'}</td>
                <td {...stylex.props(s.td, entry.reason === '' && s.dim)}>{entry.reason === '' ? '—' : entry.reason}</td>
                <td {...stylex.props(s.td)}>
                  <Button
                    variant="ghost"
                    size="sm"
                    label="삭제"
                    isDisabled={busy}
                    onClick={() => remove(entry.command)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {mutationError !== null ? (
        <p {...stylex.props(s.error)} role="alert">
          저장하지 못했습니다: {mutationError}
        </p>
      ) : null}
    </div>
  );
}
