/**
 * 프로젝트 만들기·편집 대화상자(목업 `projectCreateDialog`·`projectEditDialog`, SPEC-bots §프로젝트 대화상자).
 * 이름과 저장소(로컬 git 저장소를 하나씩 추가)를 받는다. 검사는 main 이 한다:
 *  - 저장소를 추가할 때마다 `project:check-repo`(경로 비었음·중복·git 아님·폴더 이름 충돌)로 즉시 오류를 보인다.
 *  - `project:create` / `project:update` 의 오류는 폼 아래에 role=alert 로 보인다.
 * 만들기가 성공하면 그 프로젝트를 고르고 대화 화면의 `전체` 를 연다(토스트는 없다, 결정 25). 봇을 시작하지 못했으면 그 방의 배너가 알린다.
 */
import { Button, TextInput } from '@astryxdesign/core';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useState, type ReactElement } from 'react';
import { slugify } from '../../../shared/slug.ts';
import { useApp, useDispatch } from '../state/hooks.ts';
import { botPill } from '../state/projects.ts';
import { dlg } from '../styles/dialog.stylex.ts';
import { openProjectDialog } from './DialogHost.tsx';
import { REQUEST_FAILED_MESSAGE, baseName, invokeApi } from './invoke.ts';
import { atoms } from '../styles/atoms.stylex.ts';
import { cx } from '../styles/cx.ts';

export const NAME_EMPTY_MESSAGE = '프로젝트 이름을 입력하세요.';
export const REPOS_EMPTY_CREATE_MESSAGE = '저장소를 하나 이상 추가하세요.';
export const REPOS_EMPTY_EDIT_MESSAGE = '저장소를 하나 이상 남기세요.';
export const usedNote = (count: number): string => `워크트리 ${count}개가 사용 중이라 제거할 수 없습니다`;

type Props = { mode: 'create'; onClose: () => void } | { mode: 'edit'; projectId: string; onClose: () => void };

/** 저장소 목록(추가한 것들과 `제거`). 경로 문자열은 main 이 정규화해 돌려준 값을 그대로 둔다. */
function RepoList(props: {
  repos: readonly string[];
  usage: ReadonlyMap<string, number>;
  /** 사용 수를 알 수 없을 때(Orca 연결 없음 등)의 사유. 있으면 저장된 저장소는 제거할 수 없다(결정 42). */
  usageError: string | null;
  /** 편집에서 처음 열렸을 때 이미 저장돼 있던 저장소(이번에 추가한 것은 언제든 뺄 수 있다). */
  saved: ReadonlySet<string>;
  onRemove: (path: string) => void;
}): ReactElement {
  return (
    <>
      <h3 className={cx('card-h', dlg.cardTitle)}>저장소 {props.repos.length}개</h3>
      {props.repos.length === 0 ? (
        <span className={cx('muted', atoms.muted)}>추가한 저장소가 없습니다.</span>
      ) : (
        <div className={cx('del-list', dlg.delList)} role="list" aria-label="프로젝트 저장소">
          {props.repos.map((path) => {
            const used = props.usage.get(path) ?? 0;
            const unknown = props.usageError !== null && props.saved.has(path);
            return (
              <div className={cx('del-item', dlg.delItem)} role="listitem" key={path} data-repo={path}>
                <b>{baseName(path)}</b>
                <span className={cx('mono muted', atoms.mono, atoms.muted)}>{path}</span>
                {used > 0 ? <span className={cx('muted', atoms.muted)}>{usedNote(used)}</span> : null}
                {unknown ? <span className={cx('muted', atoms.muted)}>{props.usageError}</span> : null}
                <Button
                  variant="secondary"
                  size="sm"
                  label={`${baseName(path)} 제거`}
                  isDisabled={used > 0 || unknown}
                  onClick={() => {
                    props.onRemove(path);
                  }}
                >
                  제거
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

export function ProjectDialog(props: Props): ReactElement {
  const { status } = useApp();
  const actions = useDispatch();
  const projects = status?.projects ?? [];
  const project = props.mode === 'edit' ? (projects.find((entry) => entry.id === props.projectId) ?? null) : null;
  const editing = props.mode === 'edit';

  const [name, setName] = useState(project?.name ?? '');
  const [repos, setRepos] = useState<string[]>(() => project?.repos.map((repo) => repo.path) ?? []);
  const [repoInput, setRepoInput] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  /** 저장소 경로 → 그 저장소를 쓰는 워크트리 수(편집에서 `제거` 를 막는 근거). */
  const [usage, setUsage] = useState<ReadonlyMap<string, number>>(new Map());
  const [usageError, setUsageError] = useState<string | null>(null);
  const [saved] = useState<ReadonlySet<string>>(() => new Set(project?.repos.map((repo) => repo.path) ?? []));

  const projectId = props.mode === 'edit' ? props.projectId : null;
  useEffect(() => {
    if (projectId === null) return;
    let alive = true;
    void invokeApi('project:repo-usage', { projectId }).then((result) => {
      if (!alive || result === null) return;
      if (!result.ok) {
        setUsageError(result.error);
        return;
      }
      setUsageError(null);
      setUsage(new Map(result.used.map((entry) => [entry.path, entry.count])));
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  if (editing && project === null) {
    return (
      <>
        <div className={cx('dlg-body', dlg.body)}>
          <p className={cx('muted', atoms.muted, dlg.text)}>프로젝트를 찾을 수 없습니다.</p>
        </div>
        <div className={cx('dlg-actions', dlg.actions)}>
          <Button className="btn ghost" variant="ghost" size="sm" label="닫기" onClick={props.onClose}>
            닫기
          </Button>
        </div>
      </>
    );
  }

  const addRepo = async (): Promise<void> => {
    if (checking) return;
    setChecking(true);
    setRepoError(null);
    setListError(null);
    const result = await invokeApi('project:check-repo', { path: repoInput, repos });
    setChecking(false);
    if (result === null) {
      setRepoError(REQUEST_FAILED_MESSAGE);
      return;
    }
    if (!result.ok) {
      setRepoError(result.error);
      return;
    }
    setRepos([...repos, result.path]);
    setRepoInput('');
  };

  const submit = async (): Promise<void> => {
    setFormError(null);
    const trimmed = name.trim();
    const emptyName = trimmed === '';
    const emptyRepos = repos.length === 0;
    setNameError(emptyName ? NAME_EMPTY_MESSAGE : null);
    setListError(emptyRepos ? (editing ? REPOS_EMPTY_EDIT_MESSAGE : REPOS_EMPTY_CREATE_MESSAGE) : null);
    if (emptyName || emptyRepos) return;
    setBusy(true);
    if (props.mode === 'create') {
      const result = await invokeApi('project:create', { name: trimmed, repos });
      setBusy(false);
      if (result === null) {
        setFormError(REQUEST_FAILED_MESSAGE);
        return;
      }
      if (!result.ok || result.projectId === null) {
        setFormError(result.error ?? '프로젝트를 만들지 못했습니다.');
        return;
      }
      // 만든 프로젝트의 방으로 간다. 봇을 시작하지 못했으면 그 방의 배너가 사유를 보인다.
      actions.selectProject(result.projectId);
      actions.openRoom();
      props.onClose();
      return;
    }
    const result = await invokeApi('project:update', { projectId: props.projectId, name: trimmed, repos });
    setBusy(false);
    if (result === null) {
      setFormError(REQUEST_FAILED_MESSAGE);
      return;
    }
    if (!result.ok) {
      setFormError(result.error ?? '프로젝트를 저장하지 못했습니다.');
      return;
    }
    props.onClose();
  };

  const folderRoot = projects[0] === undefined ? null : projects[0].folder.replace(/[\\/][^\\/]*$/u, '');
  const previewFolder = `${folderRoot ?? '<작업 폴더 루트>'}\\${slugify(name.trim()) || '<슬러그>'}`;

  const form = (
    <div className={cx('form', dlg.form)}>
      <div className={cx('field', atoms.field)}>
        <TextInput
          id="dlg-pname"
          label="프로젝트 이름"
          size="sm"
          value={name}
          placeholder="예: Nimbus 웹"
          autoComplete="off"
          aria-invalid={nameError === null ? undefined : true}
          onChange={(value) => {
            setName(value);
            setNameError(null);
            setFormError(null);
          }}
        />
        {nameError === null ? null : (
          <span className={cx('err-txt', dlg.errTxt)} role="alert">
            {nameError}
          </span>
        )}
      </div>
      <div className={cx('field', atoms.field)}>
        <label className={cx('lbl', dlg.label)} htmlFor="dlg-prepo">
          저장소 경로
        </label>
        <div {...stylex.props(dlg.addRow)}>
          <TextInput
            id="dlg-prepo"
            label="저장소 경로"
            isLabelHidden
            size="sm"
            value={repoInput}
            placeholder="예: C:\Users\me\work\web"
            autoComplete="off"
            containerXstyle={dlg.addRowInput}
            onChange={(value) => {
              setRepoInput(value);
              setRepoError(null);
            }}
            onEnter={() => {
              void addRepo();
            }}
          />
          <Button
            id="dlg-prepo-add"
            variant="secondary"
            size="sm"
            label="저장소 추가"
            isDisabled={checking}
            onClick={() => {
              void addRepo();
            }}
          />
        </div>
        {repoError === null ? null : (
          <span className={cx('err-txt', dlg.errTxt)} role="alert">
            {repoError}
          </span>
        )}
      </div>
      <RepoList
        repos={repos}
        usage={usage}
        usageError={usageError}
        saved={saved}
        onRemove={(path) => {
          setRepos(repos.filter((entry) => entry !== path));
          setListError(null);
        }}
      />
      {listError === null ? null : (
        <span className={cx('err-txt', dlg.errTxt)} role="alert">
          {listError}
        </span>
      )}
    </div>
  );

  return (
    <>
      <div className={cx('dlg-body', dlg.body)}>
        {editing && project !== null ? (
          <>
            {form}
            <dl className={cx('kv', dlg.kv)}>
              <dt className={cx('', dlg.kvDt)}>작업 폴더</dt>
              <dd className={cx('mono', atoms.mono)}>{project.folder}</dd>
              <dt className={cx('', dlg.kvDt)}>봇</dt>
              <dd className={cx('', dlg.kvDd)}>{botPill(project).label}</dd>
            </dl>
            <p className={cx('hintx', dlg.hintx)}>이름을 바꿔도 작업 폴더와 봇은 그대로입니다.</p>
          </>
        ) : (
          <div className={cx('wizard', dlg.wizard)}>
            <section className={cx('card', dlg.card)}>
              <h3 className={cx('card-h', dlg.cardTitle)}>프로젝트 정보</h3>
              {form}
            </section>
            <aside className={cx('panel', dlg.panel)} aria-label="미리보기">
              <h3 className={cx('', dlg.panelTitle)}>미리보기</h3>
              <dl className={cx('kv', dlg.kv)}>
                <dt className={cx('', dlg.kvDt)}>작업 폴더</dt>
                <dd className={cx('mono', atoms.mono)} id="dlg-pfolder">
                  {previewFolder}
                </dd>
                <dt className={cx('', dlg.kvDt)}>저장소</dt>
                <dd className={cx('', dlg.kvDd)}>{repos.length}개</dd>
                <dt className={cx('', dlg.kvDt)}>시작 상태</dt>
                <dd className={cx('', dlg.kvDd)}>봇 1개</dd>
              </dl>
              <p className={cx('hintx', dlg.hintx)}>저장소는 하나씩 추가합니다. 1개 이상 필요합니다. 만들면 봇이 바로 시작합니다.</p>
            </aside>
          </div>
        )}
        {formError === null ? null : (
          <div className={cx('warn', dlg.warn)} role="alert" id="dlg-pform-error">
            {formError}
          </div>
        )}
      </div>

      <div className={cx('dlg-actions', dlg.actions)}>
        {editing && project !== null ? (
          <Button
            variant="destructive"
            size="sm"
            id="dlg-pedit-delete"
            label="프로젝트 삭제"
            isDisabled={busy}
            onClick={() => {
              openProjectDialog('project-delete', project.id);
            }}
          />
        ) : null}
        <Button variant="ghost" size="sm" label="취소" isDisabled={busy} onClick={props.onClose} />
        <Button
          variant="primary"
          size="sm"
          id="dlg-ok"
          label={busy ? '저장 중…' : editing ? '저장' : '프로젝트 만들기'}
          isDisabled={busy}
          onClick={() => {
            void submit();
          }}
        />
      </div>
    </>
  );
}
