/**
 * 새 Pi 세션 다이얼로그. 목업 `newSessionDialog`(mock/index.html:2300-2330) 의 필드를 계약에 맞춘다.
 * 제목·모델·첫 프롬프트(선택) → `pi:start`. 대상이 허브(그룹 폴더)면 `worktreeId: null` 이다.
 * 대상 워크트리는 현재 선택에서 온다 — 워크트리가 선택돼 있으면 그 워크트리, 아니면 허브 세션.
 */
import { Button, Selector, TextArea, TextInput } from '@astryxdesign/core';
import * as stylex from '@stylexjs/stylex';
import { useState, type ReactElement } from 'react';
import type { GraphPiApi, IpcChannel, IpcRequest, IpcResult } from '../../../shared/contract/index.ts';
import { useApp, useDispatch, useSelectedGroup, useVisibleWorktrees } from '../state/hooks.ts';
import { dlg } from '../styles/dialog.stylex.ts';
import { usePiModels } from './use-pi-models.ts';
import { useAuthProviders } from './auth-client.ts';
import { hasUnloggedModels, isUnloggedModel, modelOptionLabel } from './auth-models.ts';
import { UnloggedModelConfirm } from './UnloggedModelConfirm.tsx';
import { atoms } from '../styles/atoms.stylex.ts';
import { cx } from '../styles/cx.ts';

/** `window.api` 는 preload 없이 렌더되는 단위 환경에서 undefined 일 수 있다. */
function readApi(): GraphPiApi | null {
  if (typeof window === 'undefined') return null;
  // SAFETY: Window.api 는 필수 필드로 선언돼 있어 부재를 타입으로 표현할 수 없다. 런타임에만 확인한다.
  const candidate: unknown = (window as unknown as { api?: GraphPiApi }).api;
  if (typeof candidate !== 'object' || candidate === null) return null;
  return candidate as GraphPiApi;
}

async function invoke<K extends IpcChannel>(
  channel: K,
  request: IpcRequest<K>,
): Promise<IpcResult<K> | null> {
  const client = readApi();
  if (client === null) return null;
  try {
    return await client.invoke(channel, request);
  } catch {
    // IPC 실패는 다이얼로그 안 오류 문구로 바꾼다.
    return null;
  }
}

export function SessionDialog(props: { onClose: () => void }): ReactElement {
  const actions = useDispatch();
  const { selection } = useApp();
  const group = useSelectedGroup();
  const worktrees = useVisibleWorktrees();
  const selectedWorktreeId = selection.kind === 'worktree' ? selection.worktreeId : null;
  const worktree =
    selectedWorktreeId === null
      ? null
      : (worktrees.find((entry) => entry.id === selectedWorktreeId) ?? null);
  const [title, setTitle] = useState('');
  // 빈 값 = pi 기본값(`pi:start` 의 `model: null`). 모델 목록을 읽는 중이거나 못 읽어도 시작을 막지 않는다.
  const [model, setModel] = useState('');
  const models = usePiModels();
  const { state: authState } = useAuthProviders();
  const providers = authState.kind === 'ready' ? authState.providers : [];
  const [pendingModel, setPendingModel] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (): Promise<void> => {
    if (group === null) {
      setError('그룹을 먼저 선택하세요.');
      return;
    }

    setBusy(true);
    setError(null);
    const trimmedTitle = title.trim();
    const trimmedPrompt = prompt.trim();
    const result = await invoke('pi:start', {
      groupId: group.id,
      // 허브 세션은 그룹 폴더에서 시작하므로 worktreeId 가 null 이다(계약 StartSessionRequest).
      worktreeId: worktree === null ? null : worktree.id,
      title: trimmedTitle === '' ? '새 세션' : trimmedTitle,
      model: model === '' ? null : model,
      prompt: trimmedPrompt === '' ? null : trimmedPrompt,
    });
    setBusy(false);

    if (result === null) {
      setError('요청을 보내지 못했습니다. 앱 연결을 확인하세요.');
      return;
    }
    if (!result.ok) {
      if (result.sessionId !== null) {
        actions.viewTerminal(result.sessionId);
        props.onClose();
        return;
      }
      setError(result.error === null ? '세션을 시작하지 못했습니다.' : `세션을 시작하지 못했습니다: ${result.error}`);
      return;
    }
    props.onClose();
  };

  const requestStart = (): void => {
    if (isUnloggedModel(model, providers)) {
      setPendingModel(model);
      return;
    }
    void submit();
  };

  return (
    <>
      <div className={cx('dlg-body', dlg.body)}>
        <p className={cx('muted', atoms.muted, dlg.text)}>
          대상: {worktree === null ? '허브 세션 (그룹 폴더)' : `${worktree.repo} · ${worktree.name}`}
        </p>
        <div className="form">
          <div className={cx('field', atoms.field)}>
            <TextInput
              id="dlg-s-title"
              label="제목"
              size="sm"
              value={title}
              placeholder="비우면 새 세션"
              autoComplete="off"
              onChange={(value) => {
                setTitle(value);
                setError(null);
              }}
            />
          </div>

          <div className={cx('field', atoms.field)}>
            <Selector
              id="dlg-s-model"
              label="모델"
              size="sm"
              width="100%"
              aria-describedby="dlg-s-models-status dlg-s-models-error dlg-s-models-unlogged"
              value={model}
              onChange={(next) => {
                setModel(next ?? '');
              }}
              options={[
                { value: '', label: 'pi 기본값' },
                ...(models.kind === 'ready'
                  ? models.ids.map((id) => ({ value: id, label: modelOptionLabel(id, providers) }))
                  : []),
              ]}
            />
            {/* 읽는 중 안내(role="status")는 자리를 항상 두고 문구만 바꾼다 — 나중에 끼워 넣은 라이브 영역은 스크린리더가 놓칠 수 있다. */}
            <p className="hintx" id="dlg-s-models-status" role="status">
              {models.kind === 'loading' ? '모델 목록을 읽는 중입니다…' : ''}
            </p>
            {models.kind === 'failed' ? (
              <p {...stylex.props(dlg.moveErr)} id="dlg-s-models-error" role="alert">
                모델 목록을 불러오지 못했습니다: {models.error}
              </p>
            ) : null}
            {models.kind === 'ready' && hasUnloggedModels(models.ids, providers) ? (
              <p className="hintx" id="dlg-s-models-unlogged">
                ⚠ 표시는 로그인되지 않은 제공자의 모델입니다. 선택하면 경고를 확인한 뒤 진행할 수 있습니다.
              </p>
            ) : null}
          </div>

          <div className={cx('field', atoms.field)}>
            <TextArea
              id="dlg-s-prompt"
              label="첫 프롬프트 (선택)"
              size="sm"
              rows={3}
              value={prompt}
              placeholder="무엇을 할까요?"
              onChange={(value) => {
                setPrompt(value);
              }}
            />
          </div>

          {error === null ? null : (
            <div className={cx('field err', atoms.field)}>
              <span className="err-txt" role="alert">
                {error}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className={cx('dlg-actions', dlg.actions)}>
        <Button variant="ghost" size="sm" label="취소" isDisabled={busy} onClick={props.onClose} />
        <Button
          variant="primary"
          size="sm"
          label={busy ? '시작 중…' : '시작'}
          isDisabled={busy}
          onClick={requestStart}
        />
      </div>
      {pendingModel === null ? null : (
        <UnloggedModelConfirm
          modelId={pendingModel}
          onCancel={() => setPendingModel(null)}
          onProceed={() => {
            setPendingModel(null);
            void submit();
          }}
        />
      )}
    </>
  );
}
