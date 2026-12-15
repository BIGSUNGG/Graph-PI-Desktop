/**
 * 프로젝트 만들기·편집 대화상자(시안 B, 폭 760; 목업 `ProjectCreate`·`ProjectEdit`, SPEC-bots §프로젝트 대화상자).
 * 이름과 프로젝트 경로(만들기만), 저장소 표를 받는다.
 *  - 저장소는 '저장소 추가' 메뉴로 폴더 찾아보기(기존 폴더)·URL에서 복제·새 프로젝트 만들기로 추가한다.
 *  - 프로젝트 경로·저장소 목적지의 즉시 검사는 main 의 확인 채널이 한다.
 *  - 만들기·저장은 `project:create` / `project:update` 로 보내고 진행은 `project-progress` 로 받는다.
 *    실행 중 [취소]·Esc·배경 클릭은 팝업을 닫지 않고 취소로 동작한다(실행 중 git 을 멈추고 되돌린다).
 * 만들기가 성공하면 그 프로젝트를 고르고 대화 화면의 `전체` 를 연다(토스트는 없다, 결정 25). 봇을 시작하지 못했으면 그 방의 배너가 알린다.
 */
import { Button, TextInput } from '@astryxdesign/core';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import * as stylex from '@stylexjs/stylex';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { ProjectRepoInput, ProjectRepoPhase } from '../../../shared/contract/index.ts';
import { useApp, useDispatch } from '../state/hooks.ts';
import { dlg } from '../styles/dialog.stylex.ts';
import { openProjectDialog } from './DialogHost.tsx';
import { REQUEST_FAILED_MESSAGE, baseName, invokeApi, subscribePush } from './invoke.ts';
import { atoms } from '../styles/atoms.stylex.ts';
import { cx } from '../styles/cx.ts';

export const NAME_EMPTY_MESSAGE = '프로젝트 이름을 입력하세요.';
export const REPOS_EMPTY_CREATE_MESSAGE = '저장소를 하나 이상 추가하세요.';
export const REPOS_EMPTY_EDIT_MESSAGE = '저장소를 하나 이상 남기세요.';
export const PATH_WARN = '폴더 경로에 쓰기 적절하지 않은 문자가 있습니다. 경로를 수정하는 것을 권장합니다.';
export const CLONE_EMPTY_URL_MESSAGE = 'Git URL을 입력하세요.';
export const FOLDER_NAME_EMPTY_MESSAGE = '폴더 이름을 입력하세요.';
export const NEW_REPO_NAME_EMPTY_MESSAGE = '이름을 입력하세요.';
export const PARENT_EMPTY_MESSAGE = '상위 폴더를 입력하세요.';
export const usedNote = (count: number): string => `워크트리 ${count}개가 사용 중이라 제거할 수 없습니다`;

/** 경로에 ASCII 영문·숫자·-_.공백·경로 구분자·드라이브 콜론 외 문자가 있으면 경고(만들기를 막지 않는다). */
export function badPathName(path: string): boolean {
  return /[^A-Za-z0-9_.\- /:\\]/.test(path.trim());
}

/** 기본 상위 폴더: `<프로젝트 경로>\root\repository`. 경로가 비면 빈 문자열. */
export function repoDefaultParent(projectPath: string): string {
  const trimmed = projectPath.trim().replace(/[\\/]+$/u, '');
  return trimmed === '' ? '' : `${trimmed}\\root\\repository`;
}

function joinPath(parent: string, leaf: string): string {
  const base = parent.trim().replace(/[\\/]+$/u, '');
  return base === '' ? leaf.trim() : `${base}\\${leaf.trim()}`;
}

/** Git URL 끝(…/repo.git, …:org/repo)에서 폴더 이름을 뽑는다. */
export function nameFromUrl(url: string): string {
  const trimmed = url.trim().replace(/\.git$/u, '').replace(/[\\/]+$/u, '');
  const last = trimmed.split(/[\\/:]/u).pop();
  return last ?? '';
}

type RepoKind = 'existing' | 'clone' | 'init';
type RepoStatus = 'existing' | 'planned-clone' | 'planned-init' | 'cloning' | 'creating' | 'done' | 'failed';
type RepoItem = {
  id: string;
  kind: RepoKind;
  path: string;
  status: RepoStatus;
  url?: string;
  /** 상위 폴더를 기본값으로 둔 예정 항목. 프로젝트 경로가 바뀌면 경로가 따라 바뀐다. */
  defaultLeaf?: string;
};

const STATUS_LABEL: Record<RepoStatus, string> = {
  existing: '기존 폴더',
  'planned-clone': '복제 예정',
  'planned-init': '만들기 예정',
  cloning: '복제 중…',
  creating: '만드는 중…',
  done: '완료',
  failed: '실패',
};

let repoSeq = 0;
function nextRepoId(): string {
  repoSeq += 1;
  return `r${repoSeq}`;
}

function newJobId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function isPlannedItem(item: RepoItem): boolean {
  return item.kind !== 'existing';
}

function plannedStatus(kind: RepoKind): RepoStatus {
  return kind === 'clone' ? 'planned-clone' : 'planned-init';
}

function toRepoInput(item: RepoItem): ProjectRepoInput {
  if (item.kind === 'existing') return { kind: 'existing', path: item.path };
  if (item.kind === 'clone') return { kind: 'clone', url: item.url ?? '', dest: item.path };
  return { kind: 'init', dest: item.path };
}

function progressStatus(kind: RepoKind, phase: ProjectRepoPhase): RepoStatus {
  if (phase === 'cloning') return kind === 'init' ? 'creating' : 'cloning';
  if (phase === 'creating') return 'creating';
  return phase;
}

/** 실행이 끝나거나 취소되면 진행 중·완료 항목을 예정 상태로 되돌린다(만든 것은 main 이 이미 되돌렸다). */
function resetAfterRun(items: readonly RepoItem[]): RepoItem[] {
  return items.map((item) => {
    if (!isPlannedItem(item)) return item;
    if (item.status === 'done' || item.status === 'cloning' || item.status === 'creating') {
      return { ...item, status: plannedStatus(item.kind) };
    }
    return item;
  });
}

type Props =
  | { mode: 'create'; onClose: () => void; registerCloseGuard?: (guard: (() => boolean) | null) => void }
  | {
      mode: 'edit';
      projectId: string;
      onClose: () => void;
      registerCloseGuard?: (guard: (() => boolean) | null) => void;
    };

function RepoMenu({ disabled, onPick }: { disabled: boolean; onPick: (id: 'browse' | 'clone' | 'new') => void }): ReactElement {
  return (
    <DropdownMenu
      button={{ label: '저장소 추가', variant: 'secondary', size: 'sm', isDisabled: disabled }}
      hasChevron
      menuWidth={200}
      items={[
        { id: 'browse', label: '폴더 찾아보기...', isDisabled: disabled, onClick: () => onPick('browse') },
        { id: 'clone', label: 'URL에서 복제...', isDisabled: disabled, onClick: () => onPick('clone') },
        { id: 'new', label: '새 프로젝트 만들기...', isDisabled: disabled, onClick: () => onPick('new') },
      ]}
    />
  );
}

function ParentFolderField({
  value,
  disabled,
  onChange,
  onPick,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onPick: () => void;
}): ReactElement {
  return (
    <div {...stylex.props(dlg.pdPath)}>
      <TextInput
        id="dlg-repo-parent"
        label="상위 폴더"
        size="sm"
        value={value}
        placeholder="예: C:\Users\me\work"
        isDisabled={disabled}
        containerXstyle={dlg.pdPathInput}
        onChange={onChange}
      />
      <Button variant="secondary" size="sm" label="폴더 선택" isDisabled={disabled} onClick={onPick} />
    </div>
  );
}

function CloneDialog({
  projectPath,
  onCancel,
  onAdd,
}: {
  projectPath: string;
  onCancel: () => void;
  onAdd: (url: string, parent: string, leaf: string, parentDefault: boolean) => void;
}): ReactElement {
  const [url, setUrl] = useState('');
  const [parent, setParent] = useState(() => repoDefaultParent(projectPath));
  const [parentTouched, setParentTouched] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const folder = typed ?? nameFromUrl(url);
  const valid = url.trim() !== '' && parent.trim() !== '' && folder.trim() !== '';
  const pick = async (): Promise<void> => {
    const picked = await invokeApi('dialog:pick-folder', { defaultPath: parent.trim() === '' ? undefined : parent });
    if (picked === null || !picked.ok || picked.path === null) return;
    setParent(picked.path);
    setParentTouched(true);
  };
  return (
    <div
      className={cx('sub-backdrop', dlg.subBackdrop)}
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div className={cx('sub-dialog', dlg.subDialog)} role="dialog" aria-modal="true" aria-label="URL에서 복제">
        <h2 {...stylex.props(dlg.title)}>URL에서 복제</h2>
        <div {...stylex.props(dlg.body)}>
          <TextInput
            id="dlg-clone-url"
            label="Git URL"
            size="sm"
            isRequired
            value={url}
            placeholder="https://github.com/org/repo.git"
            hasAutoFocus
            onChange={(value) => {
              setUrl(value);
              setTyped(null);
            }}
          />
          <ParentFolderField
            value={parent}
            disabled={false}
            onChange={(value) => {
              setParent(value);
              setParentTouched(true);
            }}
            onPick={() => {
              void pick();
            }}
          />
          <TextInput
            id="dlg-clone-leaf"
            label="폴더 이름"
            size="sm"
            isRequired
            value={folder}
            placeholder="URL 끝에서 자동으로 채워집니다"
            onChange={setTyped}
          />
        </div>
        <div {...stylex.props(dlg.actions)}>
          <Button variant="ghost" size="sm" label="취소" onClick={onCancel} />
          <Button
            id="dlg-clone-add"
            variant="primary"
            size="sm"
            label="추가"
            isDisabled={!valid}
            onClick={() => {
              onAdd(url.trim(), parent, folder.trim(), !parentTouched);
            }}
          />
        </div>
      </div>
    </div>
  );
}

function NewRepoDialog({
  projectPath,
  onCancel,
  onAdd,
}: {
  projectPath: string;
  onCancel: () => void;
  onAdd: (parent: string, leaf: string, parentDefault: boolean) => void;
}): ReactElement {
  const [name, setName] = useState('');
  const [parent, setParent] = useState(() => repoDefaultParent(projectPath));
  const [parentTouched, setParentTouched] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const valid = name.trim() !== '' && parent.trim() !== '';
  const pick = async (): Promise<void> => {
    const picked = await invokeApi('dialog:pick-folder', { defaultPath: parent.trim() === '' ? undefined : parent });
    if (picked === null || !picked.ok || picked.path === null) return;
    setParent(picked.path);
    setParentTouched(true);
  };
  const add = (): void => {
    if (name.trim() === '') {
      setNameError(NEW_REPO_NAME_EMPTY_MESSAGE);
      return;
    }
    if (parent.trim() === '') {
      setNameError(PARENT_EMPTY_MESSAGE);
      return;
    }
    onAdd(parent, name.trim(), !parentTouched);
  };
  return (
    <div
      className={cx('sub-backdrop', dlg.subBackdrop)}
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div className={cx('sub-dialog', dlg.subDialog)} role="dialog" aria-modal="true" aria-label="새 프로젝트 만들기">
        <h2 {...stylex.props(dlg.title)}>새 프로젝트 만들기</h2>
        <div {...stylex.props(dlg.body)}>
          <TextInput
            id="dlg-newrepo-name"
            label="이름"
            size="sm"
            isRequired
            value={name}
            placeholder="예: nimbus-web"
            hasAutoFocus
            onChange={(value) => {
              setName(value);
              setNameError(null);
            }}
          />
          <ParentFolderField
            value={parent}
            disabled={false}
            onChange={(value) => {
              setParent(value);
              setParentTouched(true);
              setNameError(null);
            }}
            onPick={() => {
              void pick();
            }}
          />
          {nameError === null ? null : (
            <span className={cx('err-txt', dlg.errTxt)} role="alert">
              {nameError}
            </span>
          )}
        </div>
        <div {...stylex.props(dlg.actions)}>
          <Button variant="ghost" size="sm" label="취소" onClick={onCancel} />
          <Button id="dlg-newrepo-add" variant="primary" size="sm" label="추가" isDisabled={!valid} onClick={add} />
        </div>
      </div>
    </div>
  );
}

export function ProjectDialog(props: Props): ReactElement {
  const { status } = useApp();
  const actions = useDispatch();
  const projects = status?.projects ?? [];
  const editing = props.mode === 'edit';
  const projectId = props.mode === 'edit' ? props.projectId : null;
  const project = projectId === null ? null : (projects.find((entry) => entry.id === projectId) ?? null);

  const [name, setName] = useState(project?.name ?? '');
  const [path, setPath] = useState(project?.folder ?? '');
  const [pathTouched, setPathTouched] = useState(editing);
  // 응답이 도착했을 때 "그새 사용자가 입력했는지" 를 리렌더를 기다리지 않고 확인한다.
  const pathTouchedRef = useRef(editing);
  const pathRef = useRef(project?.folder ?? '');
  const nameRef = useRef(name);
  const [items, setItems] = useState<RepoItem[]>(() =>
    project?.repos.map((repo) => ({ id: nextRepoId(), kind: 'existing', path: repo.path, status: 'existing' })) ?? [],
  );
  const [sub, setSub] = useState<null | 'clone' | 'new'>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [usage, setUsage] = useState<ReadonlyMap<string, number>>(new Map());
  const [usageError, setUsageError] = useState<string | null>(null);
  const [saved] = useState<ReadonlySet<string>>(() => new Set(project?.repos.map((repo) => repo.path) ?? []));

  const jobRef = useRef<string | null>(null);
  const cancelRequestedRef = useRef(false);
  /** 하위 대화상자(복제·새 저장소)가 열려 있으면 Esc 는 그쪽만 닫는다. */
  const subRef = useRef<null | 'clone' | 'new'>(sub);
  subRef.current = sub;

  const requestCancel = useCallback((): void => {
    const jobId = jobRef.current;
    if (jobId === null) return;
    cancelRequestedRef.current = true;
    void invokeApi('project:cancel', { jobId });
  }, []);

  // 실행 중에 팝업을 닫으려 하면(×·Esc·배경 클릭) 닫지 않고 취소로 동작한다(입력 유지).
  useEffect(() => {
    const register = props.registerCloseGuard;
    if (register === undefined) return;
    register(() => {
      if (jobRef.current === null) return false;
      requestCancel();
      return true;
    });
    return () => {
      register(null);
    };
  }, [props.registerCloseGuard, requestCancel]);

  // 실행 중에 다른 대화상자로 덮이거나 호스트가 사라져 언마운트되면 서버 쪽 작업을 취소한다.
  useEffect(
    () => () => {
      const jobId = jobRef.current;
      if (jobId === null) return;
      jobRef.current = null;
      cancelRequestedRef.current = true;
      void invokeApi('project:cancel', { jobId });
    },
    [],
  );

  // 하위 대화상자는 Esc 를 캡처 단계에서 소비해 DialogHost 가 팝업을 닫지 않게 한다.
  useEffect(() => {
    if (sub === null) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setSub(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [sub]);

  // 편집: 저장소 사용 수(워크트리가 쓰는 저장소는 제거할 수 없다).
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

  // 만들기: 사용자가 경로를 고치기 전까지 이름을 따라 기본 경로를 다시 받아온다.
  useEffect(() => {
    if (editing || pathTouched) return;
    let alive = true;
    void invokeApi('project:default-folder', { name }).then((result) => {
      if (!alive || result === null || pathTouchedRef.current || nameRef.current !== name) return;
      pathRef.current = result.path;
      setPath(result.path);
    });
    return () => {
      alive = false;
    };
  }, [editing, pathTouched, name]);

  // 만들기: 프로젝트 폴더 검사(비어 있지 않은 기존 폴더·다른 프로젝트와 겹침).
  useEffect(() => {
    if (editing) return;
    const trimmed = path.trim();
    // 이름도 경로도 없을 때의 기본값은 데이터 폴더의 projects 루트(이미 파일이 있음)라 오류를 띄우지 않는다.
    if (trimmed === '' || (!pathTouched && name.trim() === '')) {
      setFolderError(null);
      return;
    }
    let alive = true;
    void invokeApi('project:check-folder', { folder: trimmed }).then((result) => {
      if (!alive || result === null || pathRef.current.trim() !== trimmed) return;
      setFolderError(result.ok ? null : result.error);
    });
    return () => {
      alive = false;
    };
  }, [editing, path, pathTouched, name]);

  if (editing && project === null) {
    return (
      <>
        <div className={cx('dlg-body', dlg.body)}>
          <p className={cx('muted', atoms.muted, dlg.text)}>프로젝트를 찾을 수 없습니다.</p>
        </div>
        <div className={cx('dlg-actions', dlg.actions)}>
          <Button variant="ghost" size="sm" label="닫기" onClick={props.onClose}>
            닫기
          </Button>
        </div>
      </>
    );
  }

  const applyPath = (next: string): void => {
    pathRef.current = next;
    pathTouchedRef.current = true;
    setPath(next);
    setItems((rs) =>
      rs.map((item) =>
        item.defaultLeaf === undefined ? item : { ...item, path: joinPath(repoDefaultParent(next), item.defaultLeaf) },
      ),
    );
  };

  const changeName = (value: string): void => {
    nameRef.current = value;
    setName(value);
    setNameError(null);
    setFormError(null);
  };

  const pathPick = async (): Promise<void> => {
    if (running) return;
    const picked = await invokeApi('dialog:pick-folder', { defaultPath: path.trim() === '' ? undefined : path });
    if (picked === null) {
      setFolderError(REQUEST_FAILED_MESSAGE);
      return;
    }
    if (!picked.ok) {
      setFolderError(picked.error);
      return;
    }
    if (picked.path === null) return;
    setPathTouched(true);
    pathTouchedRef.current = true;
    applyPath(picked.path);
  };

  const browse = async (): Promise<void> => {
    if (running) return;
    setListError(null);
    const picked = await invokeApi('dialog:pick-folder', { defaultPath: repoDefaultParent(path).trim() === '' ? undefined : repoDefaultParent(path) });
    if (picked === null) {
      setListError(REQUEST_FAILED_MESSAGE);
      return;
    }
    if (!picked.ok) {
      setListError(picked.error);
      return;
    }
    if (picked.path === null) return;
    const check = await invokeApi('project:check-repo', { path: picked.path, repos: items.map((item) => item.path) });
    if (check === null) {
      setListError(REQUEST_FAILED_MESSAGE);
      return;
    }
    if (!check.ok) {
      setListError(check.error);
      return;
    }
    setItems((rs) => [...rs, { id: nextRepoId(), kind: 'existing', path: check.path, status: 'existing' }]);
  };

  const addPlanned = (kind: 'clone' | 'init', url: string, parent: string, leaf: string, parentDefault: boolean): void => {
    const dest = joinPath(parent, leaf);
    setListError(null);
    const duplicate = items.some((item) => item.path.toLowerCase() === dest.toLowerCase());
    if (duplicate) {
      setListError('이미 추가한 저장소입니다.');
      return;
    }
    void invokeApi('project:check-repo-dest', { dest, repos: items.map((item) => item.path) }).then((result) => {
      if (result === null) {
        setListError(REQUEST_FAILED_MESSAGE);
        return;
      }
      if (!result.ok) {
        setListError(result.error);
        return;
      }
      setItems((rs) => [
        ...rs,
        {
          id: nextRepoId(),
          kind,
          path: result.path,
          status: kind === 'clone' ? 'planned-clone' : 'planned-init',
          ...(kind === 'clone' ? { url } : {}),
          ...(parentDefault ? { defaultLeaf: leaf } : {}),
        },
      ]);
    });
  };

  const pickMenu = (id: 'browse' | 'clone' | 'new'): void => {
    if (running) return;
    setListError(null);
    if (id === 'browse') {
      void browse();
      return;
    }
    setSub(id);
  };

  const removeItem = (id: string): void => {
    if (running) return;
    setItems((rs) => rs.filter((item) => item.id !== id));
    setListError(null);
    setFormError(null);
  };

  const submit = async (): Promise<void> => {
    if (running) return;
    setFormError(null);
    const trimmedName = name.trim();
    const emptyName = trimmedName === '';
    const emptyList = items.length === 0;
    setNameError(emptyName ? NAME_EMPTY_MESSAGE : null);
    setListError(emptyList ? (editing ? REPOS_EMPTY_EDIT_MESSAGE : REPOS_EMPTY_CREATE_MESSAGE) : null);
    if (emptyName || emptyList) return;
    if (!editing && path.trim() !== '' && folderError !== null) return;

    const jobId = newJobId();
    jobRef.current = jobId;
    cancelRequestedRef.current = false;
    setRunning(true);
    const unsubscribe = subscribePush((event) => {
      if (event.type !== 'project-progress' || event.progress.jobId !== jobId) return;
      const { index, status: phase } = event.progress;
      setItems((rs) =>
        rs.map((item, position) =>
          position === index && isPlannedItem(item) ? { ...item, status: progressStatus(item.kind, phase) } : item,
        ),
      );
    });

    let result: { ok: boolean; error: string | null; projectId?: string | null; botError?: string | null } | null = null;
    let canceled = false;
    try {
      result = editing
        ? await invokeApi('project:update', {
            projectId: props.projectId,
            name: trimmedName,
            repos: items.map(toRepoInput),
            jobId,
          })
        : await invokeApi('project:create', {
            name: trimmedName,
            repos: items.map(toRepoInput),
            folder: path.trim(),
            jobId,
          });
    } finally {
      unsubscribe();
      canceled = cancelRequestedRef.current;
      cancelRequestedRef.current = false;
      jobRef.current = null;
      setRunning(false);
    }

    if (canceled) {
      setItems(resetAfterRun);
      return;
    }
    if (result === null) {
      setFormError(REQUEST_FAILED_MESSAGE);
      setItems(resetAfterRun);
      return;
    }
    if (!result.ok) {
      setFormError(result.error ?? (editing ? '프로젝트를 저장하지 못했습니다.' : '프로젝트를 만들지 못했습니다.'));
      setItems(resetAfterRun);
      return;
    }
    if (!editing) {
      const createdId = result.projectId ?? null;
      if (createdId === null) {
        setFormError('프로젝트를 만들지 못했습니다.');
        return;
      }
      actions.selectProject(createdId);
      actions.openRoom();
    }
    props.onClose();
  };

  const closeOrCancel = (): void => {
    if (jobRef.current !== null) {
      requestCancel();
      return;
    }
    props.onClose();
  };

  const nameWarn = !editing && badPathName(path) ? PATH_WARN : null;
  const repoTable = (
    <div className={cx('pd-panel', dlg.pdPanel)}>
      <table className={cx('pd-table', dlg.pdTable)}>
        <thead>
          <tr>
            <th {...stylex.props(dlg.pdTh, dlg.pdColName)}>이름</th>
            <th {...stylex.props(dlg.pdTh)}>경로</th>
            <th {...stylex.props(dlg.pdTh, dlg.pdColStatus)}>상태</th>
            <th {...stylex.props(dlg.pdTh, dlg.pdColAct)} aria-label="동작" />
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td colSpan={4} {...stylex.props(dlg.pdTd, dlg.pdEmptyCell)}>
                {editing ? REPOS_EMPTY_EDIT_MESSAGE : '추가한 저장소가 없습니다. 오른쪽 위 ‘저장소 추가’를 누르세요.'}
              </td>
            </tr>
          ) : (
            items.map((item) => {
              const used = usage.get(item.path) ?? 0;
              const unknown = usageError !== null && saved.has(item.path);
              const locked = editing && item.kind === 'existing' && (used > 0 || unknown);
              const statusText = locked ? (unknown ? (usageError ?? '') : usedNote(used)) : STATUS_LABEL[item.status];
              return (
                <tr key={item.id} data-repo={item.path}>
                  <td {...stylex.props(dlg.pdTd)}>
                    <b>{baseName(item.path)}</b>
                  </td>
                  <td {...stylex.props(dlg.pdTd, dlg.pdTdMono)} className={cx('mono', atoms.mono, atoms.muted)}>
                    {item.path}
                  </td>
                  <td {...stylex.props(dlg.pdTd, locked ? dlg.pdTdDim : undefined)}>{statusText}</td>
                  <td {...stylex.props(dlg.pdTd, dlg.pdTdAct)}>
                    <Button
                      variant="secondary"
                      size="sm"
                      label={`${baseName(item.path)} 삭제`}
                      isDisabled={running || locked}
                      onClick={() => {
                        removeItem(item.id);
                      }}
                    >
                      삭제
                    </Button>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );

  const formBody = (
    <div {...stylex.props(dlg.body)}>
      {formError === null ? null : (
        <div id="dlg-pform-error" role="alert" {...stylex.props(dlg.errTxt)}>
          {formError}
        </div>
      )}
      <TextInput
        id="dlg-pname"
        label="프로젝트 이름"
        size="sm"
        value={name}
        placeholder="예: Nimbus"
        autoComplete="off"
        isDisabled={running}
        aria-invalid={nameError === null ? undefined : true}
        onChange={changeName}
      />
      {nameError === null ? null : (
        <span className={cx('err-txt', dlg.errTxt)} role="alert">
          {nameError}
        </span>
      )}
      <div {...stylex.props(dlg.pdField)}>
        <div {...stylex.props(dlg.pdPath)}>
          <TextInput
            id="dlg-pfolder"
            label="프로젝트 경로"
            size="sm"
            value={editing ? (project?.folder ?? '') : path}
            placeholder="비워 두면 기본 경로를 씁니다"
            isReadOnly={editing}
            isDisabled={running}
            containerXstyle={dlg.pdPathInput}
            onChange={(value) => {
              setFormError(null);
              setPathTouched(true);
              applyPath(value);
            }}
          />
          {editing ? null : (
            <Button
              id="dlg-pfolder-pick"
              variant="secondary"
              size="sm"
              label="폴더 선택"
              isDisabled={running}
              onClick={() => {
                void pathPick();
              }}
            />
          )}
        </div>
        {nameWarn === null ? null : <div {...stylex.props(dlg.pdWarnTxt)}>{nameWarn}</div>}
        {!editing && folderError !== null ? (
          <span className={cx('err-txt', dlg.errTxt)} role="alert">
            {folderError}
          </span>
        ) : null}
      </div>
      <div {...stylex.props(dlg.pdToolbar)}>
        <div {...stylex.props(dlg.pdTitleWrap)}>
          <span {...stylex.props(dlg.pdSectionTitle)}>저장소</span>
          <span {...stylex.props(dlg.pdCount)}>{`${items.length}개`}</span>
        </div>
        <RepoMenu disabled={running} onPick={pickMenu} />
      </div>
      {repoTable}
      {listError === null ? null : (
        <span className={cx('err-txt', dlg.errTxt)} role="alert">
          {listError}
        </span>
      )}
      {editing ? (
        <div {...stylex.props(dlg.pdDimNote)}>목록에서 빼도 폴더는 지우지 않습니다.</div>
      ) : null}
    </div>
  );

  return (
    <>
      {formBody}
      <div className="dlg-actions" {...stylex.props(dlg.actions)}>
        {editing && project !== null ? (
          <Button
            variant="destructive"
            size="sm"
            id="dlg-pedit-delete"
            label="프로젝트 삭제"
            isDisabled={running}
            onClick={() => {
              openProjectDialog('project-delete', project.id);
            }}
          />
        ) : null}
        <span {...stylex.props(dlg.pdPathInput)} />
        <Button
          id="dlg-cancel"
          variant="ghost"
          size="sm"
          label="취소"
          onClick={closeOrCancel}
        />
        <Button
          id="dlg-ok"
          variant="primary"
          size="sm"
          label={running ? (editing ? '저장 중…' : '만드는 중…') : editing ? '저장' : '프로젝트 만들기'}
          isDisabled={running || (!editing && folderError !== null && name.trim() !== '')}
          onClick={() => {
            void submit();
          }}
        />
      </div>
      {sub === 'clone' ? (
        <CloneDialog
          projectPath={path}
          onCancel={() => {
            setSub(null);
          }}
          onAdd={(url, parent, leaf, parentDefault) => {
            addPlanned('clone', url, parent, leaf, parentDefault);
            setSub(null);
          }}
        />
      ) : null}
      {sub === 'new' ? (
        <NewRepoDialog
          projectPath={path}
          onCancel={() => {
            setSub(null);
          }}
          onAdd={(parent, leaf, parentDefault) => {
            addPlanned('init', '', parent, leaf, parentDefault);
            setSub(null);
          }}
        />
      ) : null}
    </>
  );
}
