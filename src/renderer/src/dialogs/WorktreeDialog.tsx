/**
 * 워크트리 추가 다이얼로그. 목업 `worktreeDialog` 의 "새 워크트리" 탭(mock/index.html:2537-2639)을 옮겼다.
 * 저장소·이름·브랜치·베이스·모델·첫 프롬프트 → `worktree:create`.
 * 첫 프롬프트를 적으면 main 이 워크트리를 만든 뒤 그 워크트리에서 pi 를 시작하고, 성공하면 그 워크트리를 선택한 채 닫는다.
 * 워크트리는 만들었는데 pi 를 시작하지 못하면 대화상자를 열어 두고 `닫기` 만 남긴다(재제출을 막는다).
 * 목업의 "기존 불러오기" 탭은 계약에 해당 IPC 가 없어 넣지 않는다.
 * 대신 목업 인스펙터의 `삭제`(mock/index.html:1778, 2663-2690)를 이 다이얼로그에 모아,
 * 워크트리 삭제는 항상 확인 다이얼로그(`worktree-delete`)를 거치게 한다.
 */
import { Button, TextArea, TextInput } from '@astryxdesign/core';
import * as stylex from '@stylexjs/stylex';
import { useState, type ReactElement } from 'react';
import type { GraphPiApi, IpcChannel, IpcRequest, IpcResult, SelectOption } from '../../../shared/contract/index.ts';
import { useApp, useDispatch, useSelectedGroup, useVisibleWorktrees } from '../state/hooks.ts';
import { ComboSelect } from './ComboSelect.tsx';
// 순환 import 처럼 보이지만, 이 함수는 클릭 시점에만 쓰인다(모듈 평가 중에는 접근하지 않는다).
import { openWorktreeDeleteDialog } from './DialogHost.tsx';
import { usePiModels } from './use-pi-models.ts';
import { useAuthProviders } from './auth-client.ts';
import { hasUnloggedModels, isUnloggedModel, modelOptionLabel } from './auth-models.ts';
import { UnloggedModelConfirm } from './UnloggedModelConfirm.tsx';
import { dlg } from '../styles/dialog.stylex.ts';
import { pillClassName } from '../styles/pill.stylex.ts';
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

export function WorktreeDialog(props: { onClose: () => void }): ReactElement {
  const { selection, status } = useApp();
  const dispatch = useDispatch();
  const group = useSelectedGroup();
  const worktrees = useVisibleWorktrees();
  const repos = (status?.projects ?? []).flatMap((project) =>
    project.repos.map((repo) => ({ value: repo.path, label: `${project.name} · ${repo.path}` })),
  );
  const [repo, setRepo] = useState<string>(repos[0]?.value ?? '');
  const [name, setName] = useState('');
  const [branch, setBranch] = useState('');
  const [base, setBase] = useState('main');
  const [model, setModel] = useState<string>('');
  // 모델 목록은 앱 설정·새 세션 다이얼로그와 같은 출처(`pi --list-models`)를 쓴다. 빈 값 = pi 기본값이라 목록을 읽는 중이거나 못 읽어도 만들기를 막지 않는다.
  const models = usePiModels();
  const { state: authState } = useAuthProviders();
  const providers = authState.kind === 'ready' ? authState.providers : [];
  const [pendingModel, setPendingModel] = useState<string | null>(null);
  // 프롬프트가 있으면 main 이 워크트리를 만든 뒤 그 워크트리에서 pi 를 시작한다(빈 값이면 만들기만 한다).
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  // 워크트리는 만들었지만 pi 를 시작하지 못한 사유. 있으면 아래 버튼을 `닫기` 하나로 바꿔 재제출을 막는다.
  const [piFailure, setPiFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (): Promise<void> => {
    if (group === null) {
      setError('그룹을 먼저 선택하세요.');
      return;
    }
    const trimmedName = name.trim();
    if (trimmedName === '') {
      setError('이름을 입력하세요.');
      return;
    }
    if (repo === '') {
      setError('레포지토리를 선택하세요.');
      return;
    }

    setBusy(true);
    setError(null);
    const trimmedBase = base.trim();
    const trimmedPrompt = prompt.trim();
    const result = await invoke('worktree:create', {
      groupId: group.id,
      repo,
      name: trimmedName,
      // 비우면 목업과 같이 `feature/<이름>` 을 쓴다(mock/index.html:2618).
      branch: branch.trim() === '' ? `feature/${trimmedName}` : branch.trim(),
      base: trimmedBase === '' ? 'main' : trimmedBase,
      model: model === '' ? null : model,
      prompt: trimmedPrompt === '' ? null : trimmedPrompt,
    });
    setBusy(false);

    if (result === null) {
      setError('요청을 보내지 못했습니다. 앱 연결을 확인하세요.');
      return;
    }
    if (!result.ok) {
      setError(result.error === null ? '워크트리를 만들지 못했습니다.' : result.error);
      return;
    }
    if (result.piError !== null) {
      // 워크트리는 이미 있으므로 다시 제출하지 않도록 대화상자를 열어 두고 사유만 알린다.
      setPiFailure(`워크트리는 만들었지만 pi 를 시작하지 못했습니다: ${result.piError}`);
      return;
    }
    // 첫 프롬프트로 세션까지 만들었을 때만 그 워크트리를 선택한다. 프롬프트가 없으면 지금처럼 닫기만 한다.
    if (trimmedPrompt !== '' && result.worktreeId !== null) {
      dispatch.select({ kind: 'worktree', worktreeId: result.worktreeId });
    }
    props.onClose();
  };

  // 베이스 브랜치 후보: 지금 보이는 워크트리 브랜치 + main. 없는 값은 목록에 없다(직접 입력은 못 한다).
  const baseOptions: SelectOption[] = [...new Set(['main', ...worktrees.map((entry) => entry.branch)])].map(
    (branch) => ({ value: branch, label: branch }),
  );

  const requestCreate = (): void => {
    if (isUnloggedModel(model, providers)) {
      setPendingModel(model);
      return;
    }
    void submit();
  };

  return (
    <>
      <div className={cx('dlg-body', dlg.body)}>
        {group === null ? (
          <p className={cx('muted', atoms.muted, dlg.text)}>그룹이 없습니다. 먼저 그룹을 만드세요.</p>
        ) : (
          <p className={cx('muted', atoms.muted, dlg.text)}>{group.name} 그룹에 추가합니다.</p>
        )}
        <div className="form">
          <div className={cx('grid2', dlg.grid2)}>
            {/* ComboSelect 는 버튼(`.combo-btn`)이 컨트롤이라 label 로 감싸면 잘못된 짝이 된다.
                SessionDialog 처럼 span.lbl 로 보이고 이름은 버튼의 aria-label 이 제공한다. */}
            <div className={cx('field', atoms.field)}>
              <span className="lbl">레포지토리</span>
              <ComboSelect
                label="레포지토리"
                value={repo}
                options={repos}
                placeholder={repos.length === 0 ? '저장소 없음' : '저장소 선택'}
                onChange={(next) => {
                  setRepo(next);
                  setError(null);
                }}
              />
            </div>
            <div className={cx('field', atoms.field)}>
              <TextInput
                label="이름"
                size="sm"
                value={name}
                placeholder="예: billing-api"
                autoComplete="off"
                onChange={(value) => {
                  setName(value);
                  setError(null);
                }}
              />
            </div>
          </div>

          <div className={cx('grid2', dlg.grid2)}>
            <div className={cx('field', atoms.field)}>
              <TextInput
                label="브랜치"
                size="sm"
                value={branch}
                placeholder={'비우면 feature/<이름>'}
                autoComplete="off"
                onChange={(value) => {
                  setBranch(value);
                }}
              />
            </div>
            <div className={cx('field', atoms.field)}>
              <span className="lbl">베이스 브랜치</span>
              <ComboSelect
                label="베이스 브랜치"
                value={base}
                options={baseOptions}
                placeholder="main"
                onChange={(next) => {
                  setBase(next);
                }}
              />
            </div>
          </div>

          <div className={cx('grid2', dlg.grid2)}>
            <div className={cx('field', atoms.field)}>
              <span className="lbl">모델</span>
              <ComboSelect
                label="모델"
                value={model}
                options={
                  models.kind === 'ready'
                    ? models.ids.map((id) => ({ value: id, label: modelOptionLabel(id, providers) }))
                    : []
                }
                placeholder="pi 기본값"
                emptyLabel="pi 기본값"
                describedBy="dlg-wt-models-status dlg-wt-models-error dlg-wt-models-unlogged"
                onChange={(next) => {
                  setModel(next);
                }}
              />
              {/* 읽는 중 안내(role="status")는 자리를 항상 두고 문구만 바꾼다(SessionDialog 와 같다). */}
              <p className="hintx" id="dlg-wt-models-status" role="status">
                {models.kind === 'loading' ? '모델 목록을 읽는 중입니다…' : ''}
              </p>
              {models.kind === 'failed' ? (
                <p {...stylex.props(dlg.moveErr)} id="dlg-wt-models-error" role="alert">
                  모델 목록을 불러오지 못했습니다: {models.error}
                </p>
              ) : null}
              {models.kind === 'ready' && hasUnloggedModels(models.ids, providers) ? (
                <p className="hintx" id="dlg-wt-models-unlogged">
                  ⚠ 표시는 로그인되지 않은 제공자의 모델입니다. 선택하면 경고를 확인한 뒤 진행할 수 있습니다.
                </p>
              ) : null}
            </div>
          </div>

          <div className={cx('field', atoms.field)}>
            <TextArea
              id="dlg-wt-prompt"
              label="첫 프롬프트"
              size="sm"
              rows={4}
              value={prompt}
              placeholder="선택 · 입력하면 세션도 함께 만듭니다"
              onChange={(value) => {
                setPrompt(value);
                setError(null);
              }}
            />
          </div>

          {piFailure === null && error === null ? null : (
            <div className={cx('field err', atoms.field)}>
              <span className="err-txt" role="alert">
                {piFailure ?? error}
              </span>
            </div>
          )}
        </div>

        <div className="card-h">기존 워크트리 삭제</div>
        {worktrees.length === 0 ? (
          <p className={cx('muted', atoms.muted, dlg.text)}>워크트리 없음</p>
        ) : (
          <div className={cx('dlg-list', dlg.dlgList)}>
            {worktrees.map((worktree) => {
              const isSelected =
                selection.kind === 'worktree' && selection.worktreeId === worktree.id;
              return (
                <div className={cx('dlg-row', dlg.dlgRow)} key={worktree.id}>
                  <span className={cx('grow', dlg.grow)}>
                    {worktree.name} · {worktree.branch}
                  </span>
                  {isSelected ? <span className={pillClassName()}>선택</span> : null}
                  <Button
                    variant="destructive"
                    size="sm"
                    label={`${worktree.name} 삭제`}
                    isDisabled={busy}
                    onClick={() => {
                      // 확인 다이얼로그가 열리고, 실제 삭제는 그 창의 `삭제` 클릭 뒤에만 실행된다.
                      openWorktreeDeleteDialog(worktree.id);
                    }}
                  >
                    삭제
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className={cx('dlg-actions', dlg.actions)}>
        {piFailure === null ? (
          <>
            <Button variant="ghost" size="sm" label="취소" isDisabled={busy} onClick={props.onClose} />
            <Button
              variant="primary"
              size="sm"
              label={busy ? '추가 중…' : '추가'}
              isDisabled={busy}
              onClick={requestCreate}
            />
          </>
        ) : (
          // 워크트리는 이미 만들어졌다. 다시 누르면 같은 워크트리를 또 만들 수 있으니 닫기만 둔다.
          <Button variant="primary" size="sm" label="닫기" onClick={props.onClose} />
        )}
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
