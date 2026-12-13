/**
 * 프로젝트 삭제 대화상자(목업 `projectDeleteDialog`, 결정 16·21·33).
 * 열릴 때 `project:delete-preview` 로 목록을 받아 그룹·워크트리 수, 미커밋 워크트리, 병합되지 않은 브랜치,
 * 확인 불가·제외·남겨 둘 항목을 보인다. 프로젝트 이름을 그대로 입력해야 `삭제` 가 켜진다.
 * `삭제` 는 main 이 먼저 봇·허브·세션을 멈추고 목록을 다시 만든다. 달라졌으면(`changed`) 닫지 않고 새 목록과 알림을 보이고 입력을 비운다.
 * 앱이 만들지 않은 항목이 남으면 성공으로 끝나며 이 대화상자가 남긴 경로를 알린다(결정 33).
 */
import { Button, TextInput } from '@astryxdesign/core';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { ProjectDeletePreview } from '../../../shared/contract/bots.ts';
import { useApp } from '../state/hooks.ts';
import { dlg } from '../styles/dialog.stylex.ts';
import { REQUEST_FAILED_MESSAGE, baseName, invokeApi } from './invoke.ts';
import { pillClassName, pillDotClassName } from '../styles/pill.stylex.ts';
import { atoms } from '../styles/atoms.stylex.ts';
import { cx } from '../styles/cx.ts';

export const CHANGED_ALERT = '삭제 대상이 바뀌었습니다. 새 목록을 확인하고 이름을 다시 입력하세요.';
export const PREVIEW_FAILED_PREFIX = '삭제 목록을 만들지 못했습니다: ';

function Rows(props: { empty: string; rows: { key: string; node: ReactElement }[] }): ReactElement {
  if (props.rows.length === 0) return <span className={cx('muted', atoms.muted)}>{props.empty}</span>;
  return (
    <div className={cx('del-list', dlg.delList)}>
      {props.rows.map((row) => (
        <div className={cx('del-item', dlg.delItem)} key={row.key}>
          {row.node}
        </div>
      ))}
    </div>
  );
}

/** 다른 그룹이 쓰는 폴더면 그 그룹 이름을 알리는 문구(결정 41). 아니면 null. */
function ownerLabel(owners: readonly { path: string; group: string }[] | undefined, path: string): string | null {
  const owner = owners?.find((item) => item.path === path);
  return owner === undefined ? null : `다른 그룹이 쓰는 폴더: ${owner.group}`;
}

function PreviewBody(props: { preview: ProjectDeletePreview }): ReactElement {
  const { preview } = props;
  return (
    <>
      <p {...stylex.props(dlg.text)}>
        그룹 {preview.groups}개와 워크트리 {preview.worktrees}개가 Orca에서 함께 삭제되고 봇·허브·질의자·세션이 끝납니다.
      </p>
      <div className={cx('stats', dlg.stats)}>
        <span className={pillClassName()}>
          <span className={pillDotClassName()} />
          그룹 {preview.groups}개
        </span>
        <span className={pillClassName()}>
          <span className={pillDotClassName()} />
          워크트리 {preview.worktrees}개
        </span>
        <span className={pillClassName()}>
          <span className={pillDotClassName()} />
          질의자 {preview.queriers}개
        </span>
        <span className={pillClassName('running')}>
          <span className={pillDotClassName()} />
          실행 중 세션 {preview.runningSessions}개
        </span>
      </div>
      <p {...stylex.props(dlg.delSub)}>
        미커밋 변경이 있는 워크트리
      </p>
      <Rows
        empty="없음"
        rows={preview.dirty.map((item) => ({
          key: item.path,
          node: (
            <>
              <span className={cx('d dirty', dlg.delDot, dlg.delDotDirty)} />
              <b>{item.name}</b>
              <span className={cx('mono muted', atoms.mono, atoms.muted)}>{item.branch}</span>
              <span className={pillClassName('dirty')}>
                <span className={pillDotClassName()} />
                미커밋
              </span>
            </>
          ),
        }))}
      />
      <p {...stylex.props(dlg.delSub)}>
        병합되지 않은 브랜치
      </p>
      <Rows
        empty="없음"
        rows={preview.unmerged.map((item) => ({
          key: `${item.repo}|${item.branch}`,
          node: (
            <>
              <span className={cx('d dirty', dlg.delDot, dlg.delDotDirty)} />
              <b>{item.repo}</b>
              <span className={cx('mono muted', atoms.mono, atoms.muted)}>{item.branch}</span>
            </>
          ),
        }))}
      />
      {preview.unchecked.length === 0 ? null : (
        <>
          <p id="dlg-pdel-unchecked" {...stylex.props(dlg.delSub)}>
            확인 불가 (변경 여부를 읽지 못했습니다)
          </p>
          <Rows
            empty="없음"
            rows={preview.unchecked.map((item) => ({
              key: `${item.kind}|${item.path}`,
              node: (
                <>
                  <span className={cx('d dirty', dlg.delDot, dlg.delDotDirty)} />
                  <b>{item.name}</b>
                  <span className={cx('mono muted', atoms.mono, atoms.muted)}>{item.reason}</span>
                </>
              ),
            }))}
          />
          <div className={cx('warn', dlg.warn)}>
            확인하지 못한 항목은 강제로 지우지 않습니다. 변경이 남아 있으면 그 단계에서 멈추고 <b>삭제 실패 · 다시 시도</b>로 보입니다.
          </div>
        </>
      )}
      <p id="dlg-pdel-excluded" {...stylex.props(dlg.delSub)}>
        제외한 항목 (지우지 않습니다)
      </p>
      <Rows
        empty="없음"
        rows={preview.excluded.map((item) => ({
          key: `${item.kind}|${item.name}`,
          node: (
            <>
              <span className={cx('d', dlg.delDot)} />
              <b>{item.name}</b>
              <span className={cx('mono muted', atoms.mono, atoms.muted)}>{item.kind === 'main-worktree' ? '메인 워크트리' : '현재 브랜치'}</span>
            </>
          ),
        }))}
      />
      <p id="dlg-pdel-kept" {...stylex.props(dlg.delSub)}>
        남겨 둘 항목 (앱이 만들지 않아 지우지 않습니다)
      </p>
      <Rows
        empty="없음"
        rows={preview.kept.map((path) => ({
          key: path,
          node: (
            <>
              <span className={cx('d', dlg.delDot)} />
              <b>{baseName(path)}</b>
              <span className={cx('mono muted', atoms.mono, atoms.muted)}>{path}</span>
              {ownerLabel(preview.keptOwners, path) === null ? null : <span className={cx('muted', atoms.muted)}>{ownerLabel(preview.keptOwners, path)}</span>}
            </>
          ),
        }))}
      />
      {preview.dirty.length === 0 ? null : (
        <div className={cx('warn', dlg.warn)}>미커밋 변경이 있는 워크트리 {preview.dirty.length}개. 삭제하면 변경 내용이 사라집니다.</div>
      )}
      {preview.unmerged.length === 0 ? null : (
        <div className={cx('warn', dlg.warn)}>병합되지 않은 브랜치 {preview.unmerged.length}개가 삭제됩니다. 변경 내용이 사라집니다.</div>
      )}
      <div className={cx('warn', dlg.warn)}>
        이 삭제는 되돌릴 수 없습니다. 세션 기록(JSONL)·하네스 상태 파일·프로젝트 작업 폴더·워크트리 브랜치가 함께 지워집니다.
      </div>
    </>
  );
}

export function ProjectDeleteDialog(props: {
  projectId: string;
  onClose: () => void;
  onTitle: (title: string | null) => void;
}): ReactElement {
  const { status } = useApp();
  const project = status?.projects.find((entry) => entry.id === props.projectId) ?? null;
  // 삭제가 끝나면 프로젝트 기록이 사라진다. 결과 문구에 쓸 이름은 처음 열 때 기억해 둔다.
  const [projectName] = useState(project?.name ?? '');
  const [preview, setPreview] = useState<ProjectDeletePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState<string[] | null>(null);
  const [keptOwners, setKeptOwners] = useState<{ path: string; group: string }[]>([]);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let alive = true;
    void invokeApi('project:delete-preview', { projectId: props.projectId }).then((result) => {
      if (!alive) return;
      if (result === null) setPreviewError(`${PREVIEW_FAILED_PREFIX}${REQUEST_FAILED_MESSAGE}`);
      else if (result.ok) setPreview(result.preview);
      else setPreviewError(`${PREVIEW_FAILED_PREFIX}${result.error}`);
    });
    return () => {
      alive = false;
    };
  }, [props.projectId]);

  // 결과 화면에서는 `삭제` 가 사라지므로 포커스를 `닫기` 로 옮긴다(포커스가 body 로 떨어지지 않게).
  useEffect(() => {
    if (kept !== null) closeRef.current?.focus();
  }, [kept]);

  const confirmDelete = async (): Promise<void> => {
    if (preview === null) return;
    setBusy(true);
    setError(null);
    const result = await invokeApi('project:delete', { projectId: props.projectId, confirmName: typed, confirmedPreview: preview });
    setBusy(false);
    if (result === null) {
      setError(REQUEST_FAILED_MESSAGE);
      return;
    }
    if ('changed' in result) {
      // 멈추는 사이 목록이 달라졌다. 지운 것은 없다: 새 목록으로 다시 확인하게 한다(결정 21).
      setPreview(result.preview);
      setChanged(true);
      setTyped('');
      return;
    }
    if (!result.ok) {
      setError(result.error ?? '프로젝트를 삭제하지 못했습니다.');
      return;
    }
    if ('kept' in result && result.kept.length > 0) {
      props.onTitle('프로젝트 삭제 완료');
      setKeptOwners(result.keptOwners ?? []);
      setKept(result.kept);
      return;
    }
    props.onClose();
  };

  if (kept !== null) {
    return (
      <>
        <div className={cx('dlg-body', dlg.body)}>
          <div className={cx('warn', dlg.warn)} role="status" id="dlg-pdel-result">
            {projectName} 프로젝트를 삭제했습니다. 앱이 만들지 않은 항목은 지우지 않고 남겼습니다:
            <ul className={cx('mono', atoms.mono)}>
              {kept.map((path) => (
                <li key={path}>
                  {path}
                  {ownerLabel(keptOwners, path) === null ? null : ` — ${ownerLabel(keptOwners, path)}`}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className={cx('dlg-actions', dlg.actions)}>
          <Button ref={closeRef} variant="ghost" size="sm" label="닫기" onClick={props.onClose} />
        </div>
      </>
    );
  }

  const name = project?.name ?? projectName;
  const lastError = project?.deleting?.lastError ?? null;
  const canDelete = preview !== null && !busy && typed === name && name !== '';

  return (
    <>
      <div className={cx('dlg-body', dlg.body)}>
        {changed ? (
          <div className={cx('warn', dlg.warn)} role="alert" id="dlg-pdel-changed">
            {CHANGED_ALERT}
          </div>
        ) : null}
        {lastError === null || lastError === error ? null : (
          <div className={cx('warn', dlg.warn)} id="dlg-pdel-last">
            {lastError} 남은 항목만 다시 지웁니다.
          </div>
        )}
        <p {...stylex.props(dlg.text)}>
          <b>{name}</b> 프로젝트를 삭제할까요?
        </p>
        {previewError !== null ? (
          <div className={cx('warn', dlg.warn)} role="alert" id="dlg-pdel-preview-error">
            {previewError}
          </div>
        ) : preview === null ? (
          <p className={cx('muted', atoms.muted)} role="status">
            삭제 목록을 만드는 중…
          </p>
        ) : (
          <PreviewBody preview={preview} />
        )}
        <p className="hintx" id="dlg-pdel-recheck">
          삭제를 누르면 봇·허브·질의자·세션을 먼저 멈추고 목록을 다시 확인합니다.
        </p>
        <div className={cx('field', atoms.field)}>
          <TextInput
            id="dlg-pdel-name"
            label={`삭제하려면 프로젝트 이름 "${name}"을 입력하세요.`}
            size="sm"
            value={typed}
            autoComplete="off"
            onChange={(value) => {
              setTyped(value);
            }}
          />
        </div>
        {error === null ? null : (
          <div className={cx('warn', dlg.warn)} role="alert">
            {error}
          </div>
        )}
      </div>

      <div className={cx('dlg-actions', dlg.actions)}>
        {/* 파괴 동작이므로 첫 포커스는 `취소` 에 둔다(DialogHost 의 focusInitial). */}
        <Button variant="ghost" size="sm" label="취소" data-initial-focus="" isDisabled={busy} onClick={props.onClose} />
        <Button
          variant="destructive"
          size="sm"
          id="dlg-ok"
          label={busy ? '삭제 중…' : '삭제'}
          isDisabled={!canDelete}
          onClick={() => {
            void confirmDelete();
          }}
        />
      </div>
    </>
  );
}
