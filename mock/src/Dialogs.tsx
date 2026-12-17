// 대화상자 11종. 틀은 Astryx Dialog·DialogHeader, 입력은 TextInput·TextArea·Selector 를 쓴다.
// 열릴 때만 마운트하므로 입력 상태는 열 때마다 새로 시작한다.
import { useEffect, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { Btn } from './ui';
import { LAUNCH_ERR, LaunchError } from './LaunchError';
import { LoginPanel, RoleResourcesPanel, applyCloseChoice } from './S2S3';
import {
  M, ui, emit, closeDialog, openDialog, projOf, groupsOf, grp, wtsOf, wtOf, sessOfGroup, hubOf,
  selectGroup, hubRecreate, sendEnded, sess, now, modelsFail, dockPrune,
} from './store';
import type { Dialog as DialogState, SettingsTab } from './store';

// Selector 는 빈 문자열을 값으로 받지 않으므로 빈 선택지는 이 표식으로 옮긴다.
const NONE = '__none__';

function Shell({ title, children, foot, width = 420, className, onClose = closeDialog }: { title: string; children: ReactNode; foot: ReactNode; width?: number; className?: string; onClose?: () => void }) {
  return (
    <Dialog isOpen onOpenChange={(open) => { if (!open) onClose(); }} width={width} purpose="form" className={className}>
      <DialogHeader title={title} onOpenChange={() => onClose()} />
      <div className="dlg-body">{children}</div>
      <div className="dlg-foot">{foot}</div>
    </Dialog>
  );
}

const Cancel = () => <Btn label="취소" onClick={() => closeDialog()} />;
const Err = ({ msg }: { msg: string }) => (msg ? <div className="err-txt" role="alert">{msg}</div> : null);

// ---------- 프로젝트 ----------
const BOT = (id: string, now_: string) => ({
  id: 's-bot-' + id, groupId: null, worktreeId: null, title: 'Bot', role: '봇', status: 'idle' as const, model: 'pi 기본값',
  started: now_, last: now_, tokens: '0k', lastTool: '', parentId: null, audit: false, external: false, querier: false,
  questions: 0, slots: [] as string[], terminal: 'exited' as const,
});

const PROJECT_PATH_BASE = 'C:\\Users\\me\\.graph-pi\\data\\projects';
const defaultProjectPath = (name: string) => (name.trim() ? `${PROJECT_PATH_BASE}\\${name.trim()}` : PROJECT_PATH_BASE);
const repoDefaultParent = (projectPath: string) => {
  const b = projectPath.trim().replace(/[\\/]+$/, '');
  return b ? `${b}\\repository` : '';
};
const PATH_WARN = '폴더 경로에 쓰기 적절하지 않은 문자가 있습니다. 경로를 수정하는 것을 권장합니다.';
// ASCII 영문·숫자·-_.공백만 허용. 경로에 못 쓰는 \ / : * ? " < > | 도 여기서 걸린다.
const badPathName = (name: string) => /[^A-Za-z0-9_.\- ]/.test(name.trim());
const isExistingPath = (p: string) => /(^|[\\/])existing$/i.test(p.trim().replace(/[\\/]+$/, ''));

type RepoKind = 'existing' | 'clone' | 'new';
type RepoStatus = 'existing' | 'planned-clone' | 'planned-new' | 'cloning' | 'creating' | 'done' | 'failed';
type RepoItem = {
  id: string;
  kind: RepoKind;
  path: string;
  status: RepoStatus;
  url?: string;
  // 상위 폴더를 기본값(<프로젝트 경로>\repository) 그대로 둔 예정 항목. 프로젝트 경로를 바꾸면 경로도 따라 바꾼다.
  defaultLeaf?: string;
};
type RepoSub = null | 'clone' | 'new';

const STATUS_LABEL: Record<RepoStatus, string> = {
  existing: '기존 폴더', 'planned-clone': '복제 예정', 'planned-new': '만들기 예정',
  cloning: '복제 중…', creating: '만드는 중…', done: '완료', failed: '실패',
};

let repoSeq = 0;
const nextRepoId = () => `r${++repoSeq}`;
const fakeFolder = () => `C:\\Users\\me\\work\\${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
const RUN_MS = 1000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const isRunnable = (it: RepoItem) => it.status === 'planned-clone' || it.status === 'planned-new' || it.status === 'failed';

const repoNames = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p;
const joinPath = (parent: string, leaf: string) => `${parent.trim().replace(/[\\/]+$/, '')}\\${leaf.trim()}`;
// Git URL 끝(…/repo.git, …:org/repo)에서 폴더 이름을 뽑는다.
const nameFromUrl = (url: string) => url.trim().replace(/[\\/]+$/, '').replace(/\.git$/, '').split(/[\\/:]/).pop() ?? '';
// 폴더 선택도 목업이라 창 없이 가짜 상위 폴더를 채운다.
const FAKE_PARENT = 'C:\\Users\\me\\work';

// [프로젝트 만들기]·[저장] 때 예정 항목을 차례로 '중…' → '완료' 로 흉내 낸다.
// Git URL 에 fail 이 있으면 그 항목을 '실패'로 하고, 이번에 '완료'가 된 항목은 되돌린다(만든 폴더를 되돌렸다는 흉내).
async function runPlanned(items: RepoItem[], setItems: Dispatch<SetStateAction<RepoItem[]>>, setFail: (msg: string) => void) {
  for (const it of items.filter(isRunnable)) {
    setItems((rs) => rs.map((r) => (r.id === it.id ? { ...r, status: it.kind === 'clone' ? 'cloning' : 'creating' } : r)));
    await sleep(RUN_MS);
    if (it.kind === 'clone' && (it.url ?? '').includes('fail')) {
      setItems((rs) => rs.map((r) => (
        r.id === it.id ? { ...r, status: 'failed' }
          : r.status === 'done' ? { ...r, status: r.kind === 'clone' ? 'planned-clone' : 'planned-new' } : r
      )));
      setFail(`복제하지 못했습니다: ${it.url ?? ''}. 만든 폴더는 모두 되돌렸습니다.`);
      return false;
    }
    setItems((rs) => rs.map((r) => (r.id === it.id ? { ...r, status: 'done' } : r)));
  }
  return true;
}

// 저장소 추가의 단일 진입점. 새 프로젝트·프로젝트 편집이 같은 메뉴와 표를 쓴다.
function RepoMenu({ onPick }: { onPick: (id: 'browse' | 'clone' | 'new') => void }) {
  return (
    <DropdownMenu
      button={{ label: '저장소 추가', variant: 'secondary', size: 'sm' }}
      hasChevron
      menuWidth={200}
      items={[
        { id: 'browse', label: '폴더 찾아보기...', onClick: () => onPick('browse') },
        { id: 'clone', label: 'URL에서 복제...', onClick: () => onPick('clone') },
        { id: 'new', label: '새 프로젝트 만들기...', onClick: () => onPick('new') },
      ]}
    />
  );
}

function ParentFolderField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="pd-path">
      <TextInput label="상위 폴더" value={value} onChange={onChange} placeholder="예: C:\\Users\\me\\work" />
      <Btn label="폴더 선택" onClick={() => onChange(FAKE_PARENT)} />
    </div>
  );
}

// 앱의 Clone from URL 과 같은 구성: Git URL, 상위 폴더, 폴더 이름.
function CloneDialog({ projectPath, onCancel, onAdd }: {
  projectPath: string;
  onCancel: () => void;
  onAdd: (url: string, parent: string, leaf: string, parentDefault: boolean) => void;
}) {
  const [url, setUrl] = useState('');
  const [parent, setParent] = useState(() => repoDefaultParent(projectPath));
  const [parentTouched, setParentTouched] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const folder = typed ?? nameFromUrl(url);
  const valid = !!url.trim() && !!parent.trim() && !!folder.trim();
  const add = () => onAdd(url.trim(), parent, folder, !parentTouched);
  return (
    <Shell
      title="URL에서 복제" width={480} className="dlg-sized" onClose={onCancel}
      foot={<><Btn label="취소" onClick={onCancel} /><Btn label="추가" variant="primary" disabled={!valid} onClick={add} /></>}
    >
      <TextInput label="Git URL" isRequired value={url} onChange={setUrl} placeholder="https://github.com/org/repo.git" hasAutoFocus />
      <ParentFolderField value={parent} onChange={(v) => { setParent(v); setParentTouched(true); }} />
      <TextInput label="폴더 이름" isRequired value={folder} onChange={setTyped} placeholder="URL 끝에서 자동으로 채워집니다" />
    </Shell>
  );
}

// 앱의 Create new project 와 같은 구성: 이름, 상위 폴더.
function NewRepoDialog({ projectPath, onCancel, onAdd }: {
  projectPath: string;
  onCancel: () => void;
  onAdd: (parent: string, leaf: string, parentDefault: boolean) => void;
}) {
  const [nm, setNm] = useState('');
  const [parent, setParent] = useState(() => repoDefaultParent(projectPath));
  const [parentTouched, setParentTouched] = useState(false);
  const valid = !!nm.trim() && !!parent.trim();
  const add = () => onAdd(parent, nm, !parentTouched);
  return (
    <Shell
      title="새 프로젝트 만들기" width={480} className="dlg-sized" onClose={onCancel}
      foot={<><Btn label="취소" onClick={onCancel} /><Btn label="추가" variant="primary" disabled={!valid} onClick={add} /></>}
    >
      <TextInput label="이름" isRequired value={nm} onChange={setNm} placeholder="예: nimbus-web" hasAutoFocus />
      <ParentFolderField value={parent} onChange={(v) => { setParent(v); setParentTouched(true); }} />
    </Shell>
  );
}

function RepoTable({ items, emptyText, disabled, lock, onRemove }: {
  items: RepoItem[];
  emptyText: string;
  disabled: boolean;
  lock?: (it: RepoItem) => string;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="pd-panel">
      <table className="pd-table">
        <thead>
          <tr><th>이름</th><th>경로</th><th>상태</th><th aria-label="동작" /></tr>
        </thead>
        <tbody>
          {items.length ? items.map((it) => {
            const locked = lock?.(it) ?? '';
            return (
              <tr key={it.id}>
                <td><b>{repoNames(it.path)}</b></td>
                <td className="mono dim">{it.path}</td>
                <td>{locked ? <span className="dim">{locked}</span> : STATUS_LABEL[it.status]}</td>
                <td className="pd-td-act"><Btn label="삭제" size="sm" disabled={disabled || !!locked} onClick={() => onRemove(it.id)} /></td>
              </tr>
            );
          }) : (
            <tr>
              <td colSpan={4} className="pd-empty-cell">{emptyText}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function useProjectCreate() {
  const [name, setName] = useState('');
  const [path, setPath] = useState(() => defaultProjectPath(''));
  const [pathTouched, setPathTouched] = useState(false);
  const [items, setItems] = useState<RepoItem[]>([]);
  const [sub, setSub] = useState<RepoSub>(null);
  const [err, setErr] = useState('');
  const [fail, setFail] = useState('');
  const [running, setRunning] = useState(false);

  const applyPath = (next: string) => {
    setPath(next);
    setItems((rs) => rs.map((r) => (r.defaultLeaf ? { ...r, path: joinPath(repoDefaultParent(next), r.defaultLeaf) } : r)));
  };
  const changeName = (v: string) => {
    setName(v);
    if (!pathTouched) applyPath(defaultProjectPath(v));
  };
  const changePath = (v: string) => { setPathTouched(true); applyPath(v); };
  const pickPath = () => {
    if (running) return;
    setPathTouched(true);
    applyPath(`${PROJECT_PATH_BASE}\\${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`);
  };
  const browse = () => {
    if (running) return;
    setItems((rs) => [...rs, { id: nextRepoId(), kind: 'existing', path: fakeFolder(), status: 'existing' }]);
    setErr(''); setFail('');
  };
  const remove = (id: string) => { if (!running) setItems((rs) => rs.filter((r) => r.id !== id)); };
  const addPlanned = (kind: 'clone' | 'new', url: string, parent: string, leaf: string, parentDefault: boolean) => {
    setItems((rs) => [...rs, {
      id: nextRepoId(), kind, path: joinPath(parent, leaf),
      status: kind === 'clone' ? 'planned-clone' : 'planned-new', url: url || undefined,
      defaultLeaf: parentDefault ? leaf : undefined,
    }]);
    setErr(''); setFail('');
  };
  const pick = (id: 'browse' | 'clone' | 'new') => {
    if (running) return;
    if (id === 'browse') browse(); else setSub(id);
  };
  const pathError = isExistingPath(path) ? '이미 파일이 있는 폴더입니다. 빈 폴더나 새 경로를 고르세요.' : '';
  const nameWarn = badPathName(name) ? PATH_WARN : '';
  const ok = async () => {
    if (running) return;
    if (!name.trim()) return setErr('프로젝트 이름을 입력하세요.');
    if (!items.length) return setErr('저장소를 하나 이상 추가하세요.');
    if (pathError) return;
    setErr(''); setFail(''); setRunning(true);
    const done = await runPlanned(items, setItems, setFail);
    setRunning(false);
    if (!done) return;
    const id = 'p-' + Date.now().toString(36);
    M.projects.push({ id, name: name.trim(), folder: path.trim(), repos: items.map((r) => r.path), bot: 's-bot-' + id, selected: false });
    M.sessions.push(BOT(id, now()) as never);
    ui.projectId = id;
    ui.chat = { kind: 'room', id };
    closeDialog();
  };
  return { name, changeName, path, changePath, pickPath, pathError, nameWarn, items, running, sub, setSub, pick, remove, addPlanned, err, fail, ok };
}

function ProjectCreate() {
  const s = useProjectCreate();
  return (
    <>
      <Shell
        className="dlg-sized"
        width={760}
        title="새 프로젝트"
        foot={<><Cancel /><Btn label={s.running ? '만드는 중…' : '프로젝트 만들기'} variant="primary" disabled={s.running || !!s.pathError} onClick={s.ok} /></>}
      >
        {s.fail && <div className="err-txt" role="alert">{s.fail}</div>}
        <TextInput label="프로젝트 이름" value={s.name} onChange={s.changeName} placeholder="예: Nimbus" isDisabled={s.running} />
        <div className="pd-field">
          <div className="pd-path">
            <TextInput label="프로젝트 경로" value={s.path} onChange={s.changePath} isDisabled={s.running} />
            <Btn label="폴더 선택" onClick={s.pickPath} disabled={s.running} />
          </div>
          {s.nameWarn && <div className="warn-txt">{s.nameWarn}</div>}
          {s.pathError && <div className="err-txt" role="alert">{s.pathError}</div>}
        </div>
        <div className="pd-b-toolbar">
          <div className="pd-b-title">
            <span className="pd-section-title">저장소</span>
            <span className="pd-count">{`${s.items.length}개`}</span>
          </div>
          <RepoMenu onPick={s.pick} />
        </div>
        <RepoTable
          items={s.items}
          emptyText="추가한 저장소가 없습니다. 오른쪽 위 ‘저장소 추가’를 누르세요."
          disabled={s.running}
          onRemove={s.remove}
        />
        <Err msg={s.err} />
      </Shell>
      {s.sub === 'clone' && (
        <CloneDialog
          projectPath={s.path}
          onCancel={() => s.setSub(null)}
          onAdd={(url, parent, leaf, parentDefault) => { s.addPlanned('clone', url, parent, leaf, parentDefault); s.setSub(null); }}
        />
      )}
      {s.sub === 'new' && (
        <NewRepoDialog
          projectPath={s.path}
          onCancel={() => s.setSub(null)}
          onAdd={(parent, leaf, parentDefault) => { s.addPlanned('new', '', parent, leaf, parentDefault); s.setSub(null); }}
        />
      )}
    </>
  );
}

function ProjectEdit({ id }: { id: string }) {
  const p = projOf(id);
  const [name, setName] = useState(p.name);
  const [items, setItems] = useState<RepoItem[]>(() => p.repos.map((r) => ({ id: nextRepoId(), kind: 'existing', path: r, status: 'existing' })));
  const [sub, setSub] = useState<RepoSub>(null);
  const [warn, setWarn] = useState('');
  const [fail, setFail] = useState('');
  const [running, setRunning] = useState(false);
  const used = (r: string) => M.worktrees.some((w) => w.repo === r && groupsOf(p.id).some((g) => g.id === w.groupId));
  const browse = () => {
    if (running) return;
    setItems((rs) => [...rs, { id: nextRepoId(), kind: 'existing', path: fakeFolder(), status: 'existing' }]);
    setFail('');
  };
  const remove = (itemId: string) => { if (!running) setItems((rs) => rs.filter((r) => r.id !== itemId)); };
  const addPlanned = (kind: 'clone' | 'new', url: string, parent: string, leaf: string) => {
    setItems((rs) => [...rs, {
      id: nextRepoId(), kind, path: joinPath(parent, leaf),
      status: kind === 'clone' ? 'planned-clone' : 'planned-new', url: url || undefined,
    }]);
    setFail('');
  };
  const pick = (pid: 'browse' | 'clone' | 'new') => {
    if (running) return;
    if (pid === 'browse') browse(); else setSub(pid);
  };
  const ok = async () => {
    if (running) return;
    if (!items.length) return setWarn('저장소를 하나 이상 남기세요.');
    setWarn(''); setFail(''); setRunning(true);
    const done = await runPlanned(items, setItems, setFail);
    setRunning(false);
    if (!done) return;
    p.name = name.trim() || p.name;
    p.repos = items.map((r) => r.path);
    closeDialog();
  };
  return (
    <>
      <Shell
        className="dlg-sized"
        width={760}
        title="프로젝트 편집"
        foot={<>
          <Btn label="프로젝트 삭제" variant="destructive" disabled={running} onClick={() => openDialog({ kind: 'project-delete', id: p.id })} />
          <span style={{ flex: 1 }} />
          <Cancel /><Btn label={running ? '저장 중…' : '저장'} variant="primary" disabled={running} onClick={ok} />
        </>}
      >
        {fail && <div className="err-txt" role="alert">{fail}</div>}
        <TextInput label="프로젝트 이름" value={name} onChange={setName} isDisabled={running} />
        <TextInput label="프로젝트 경로" value={p.folder} isReadOnly />
        <div className="pd-b-toolbar">
          <div className="pd-b-title">
            <span className="pd-section-title">저장소</span>
            <span className="pd-count">{`${items.length}개`}</span>
          </div>
          <RepoMenu onPick={pick} />
        </div>
        <RepoTable
          items={items}
          emptyText="저장소를 하나 이상 남기세요."
          disabled={running}
          lock={(it) => (it.kind === 'existing' && used(it.path) ? '워크트리가 사용 중' : '')}
          onRemove={remove}
        />
        <div className="dim" style={{ fontSize: 12 }}>목록에서 빼도 폴더는 지우지 않습니다.</div>
        {warn && <div className="warn-txt" role="alert">{warn}</div>}
      </Shell>
      {sub === 'clone' && (
        <CloneDialog
          projectPath={p.folder}
          onCancel={() => setSub(null)}
          onAdd={(url, parent, leaf) => { addPlanned('clone', url, parent, leaf); setSub(null); }}
        />
      )}
      {sub === 'new' && (
        <NewRepoDialog
          projectPath={p.folder}
          onCancel={() => setSub(null)}
          onAdd={(parent, leaf) => { addPlanned('new', '', parent, leaf); setSub(null); }}
        />
      )}
    </>
  );
}

function ProjectDelete({ id }: { id: string }) {
  const p = projOf(id);
  const gs = groupsOf(id);
  const wts = M.worktrees.filter((w) => gs.some((g) => g.id === w.groupId));
  const dirty = wts.filter((w) => w.dirty).length;
  const [typed, setTyped] = useState('');
  const ok = () => {
    const gids = gs.map((g) => g.id);
    M.sessions = M.sessions.filter((s) => !gids.includes(s.groupId ?? '') && s.id !== p.bot);
    M.worktrees = M.worktrees.filter((w) => !gids.includes(w.groupId));
    M.groups = M.groups.filter((g) => g.projectId !== id);
    M.projects = M.projects.filter((x) => x.id !== id);
    ui.projectId = M.projects[0].id;
    ui.groupId = groupsOf(ui.projectId)[0].id;
    ui.sel = { kind: 'hub', id: grp(ui.groupId).hub };
    dockPrune();
    closeDialog();
  };
  return (
    <Shell title="프로젝트 삭제" foot={<><Cancel /><Btn label="삭제" variant="destructive" disabled={typed !== p.name} onClick={ok} /></>}>
      <div className="danger-box">이 삭제는 되돌릴 수 없습니다. 세션 기록(JSONL)·하네스 상태 파일·프로젝트 작업 폴더·워크트리 브랜치가 함께 지워집니다.<br />삭제를 누르면 봇·허브·세션을 먼저 멈추고 목록을 다시 확인합니다.</div>
      <div className="warn-txt">
        {`그룹 ${gs.length}개와 워크트리 ${wts.length}개가 함께 삭제되고 봇·허브·질의자·세션이 끝납니다.`}<br />
        {dirty > 0 && <>{`미커밋 변경이 있는 워크트리 ${dirty}개. 삭제하면 변경 내용이 사라집니다.`}<br /></>}
        {M.deletePreview.unmerged.length > 0 && `병합되지 않은 브랜치 ${M.deletePreview.unmerged.length}개가 삭제됩니다. 변경 내용이 사라집니다.`}
      </div>
      <TextInput label="프로젝트 이름을 입력하세요" value={typed} onChange={setTyped} />
    </Shell>
  );
}

// ---------- 그룹 ----------
function GroupEdit({ id }: { id: string }) {
  const g = grp(id);
  const [name, setName] = useState(g.name);
  const [note, setNote] = useState(g.note || '');
  const ok = () => {
    g.name = name.trim() || g.name;
    g.note = note;
    closeDialog();
  };
  return (
    <Shell title="그룹 편집" foot={<>
      <Btn label="그룹 삭제" variant="destructive" onClick={() => openDialog({ kind: 'group-delete', id })} />
      <span style={{ flex: 1 }} />
      <Cancel /><Btn label="저장" variant="primary" onClick={ok} />
    </>}>
      <TextInput label="그룹 이름" value={name} onChange={setName} />
      <TextInput label="메모" value={note} onChange={setNote} />
      <div className="field">폴더 <span className="dim">{g.folder}</span></div>
    </Shell>
  );
}

function GroupDelete({ id }: { id: string }) {
  const g = grp(id);
  const wc = wtsOf(id).filter((w) => !w.root).length;
  const [typed, setTyped] = useState('');
  const ok = () => {
    M.sessions = M.sessions.filter((s) => s.groupId !== id);
    M.worktrees = M.worktrees.filter((w) => w.groupId !== id);
    M.groups = M.groups.filter((x) => x.id !== id);
    const next = M.groups.find((x) => x.projectId === ui.projectId) || M.groups[0];
    ui.groupId = next.id;
    ui.sel = { kind: 'hub', id: next.hub };
    dockPrune();
    closeDialog();
  };
  return (
    <Shell title="그룹 삭제" foot={<><Cancel /><Btn label="삭제" variant="destructive" disabled={typed !== g.name} onClick={ok} /></>}>
      <div className="danger-box">{`${g.name} 그룹을 삭제합니다. 이 그룹의 워크트리 ${wc}개가 함께 삭제됩니다. 세션과 질의자 세션 기록은 로컬에 남습니다.`}</div>
      <TextInput label="그룹 이름을 입력하세요" value={typed} onChange={setTyped} />
    </Shell>
  );
}

// ---------- 워크트리 ----------
function WorktreeCreate() {
  const g = grp(ui.groupId);
  const p = projOf(g.projectId);
  const [repo, setRepo] = useState(p.repos[0] ?? '');
  const [base, setBase] = useState('main');
  const [name, setName] = useState('');
  const [parent, setParent] = useState(wtsOf(g.id)[0]?.id ?? '');
  const [status, setStatus] = useState('');
  const ok = () => {
    if (!repo) return setStatus('레포지토리를 선택하세요.');
    const nm = name.trim();
    const id = 'wt-' + (nm || Date.now().toString(36));
    M.worktrees.push({ id, groupId: g.id, repo, branch: 'feature/' + (nm || 'new'), root: false, dirty: false, base });
    ui.sel = { kind: 'wt', id };
    closeDialog();
  };
  return (
    <Shell title="워크트리 생성" foot={<><Cancel /><Btn label="워크트리 생성" variant="primary" onClick={ok} /></>}>
      <Selector label="레포지토리" options={p.repos} value={repo} onChange={(v) => setRepo(v ?? '')} />
      <Selector label="베이스 브랜치" options={['main', 'develop']} value={base} onChange={(v) => setBase(v ?? 'main')} />
      <TextInput label="이름" value={name} onChange={setName} placeholder="비우면 feature/<이름>" />
      <Selector label="부모 워크트리" options={wtsOf(g.id).map((w) => ({ value: w.id, label: `${w.repo} · ${w.branch}` }))} value={parent} onChange={(v) => setParent(v ?? '')} />
      {status && <div className="status" role="status">{status}</div>}
    </Shell>
  );
}

function WorktreeDelete({ id }: { id: string }) {
  const w = wtOf(id);
  const sc = sessOfGroup(w.groupId).filter((s) => s.worktreeId === id).length;
  const [typed, setTyped] = useState('');
  const ok = () => {
    M.sessions = M.sessions.filter((s) => s.worktreeId !== id);
    M.worktrees = M.worktrees.filter((x) => x.id !== id);
    ui.sel = { kind: 'hub', id: hubOf(ui.groupId).id };
    dockPrune();
    closeDialog();
  };
  return (
    <Shell title="워크트리 삭제" foot={<><Cancel /><Btn label="삭제" variant="destructive" disabled={typed !== w.branch} onClick={ok} /></>}>
      <div className="danger-box">{`${w.repo} · ${w.branch} 워크트리를 삭제합니다. 이 동작은 되돌릴 수 없습니다.`}</div>
      <div className="dim" style={{ fontSize: 12 }}>{`이 워크트리의 세션 ${sc}개도 함께 정리됩니다. 세션 기록은 로컬에 남습니다.`}</div>
      {w.dirty && <div className="warn-txt">미커밋 변경이 있습니다. 삭제하면 변경 내용이 사라집니다.</div>}
      {M.deletePreview.unmerged.includes(w.branch) && <div className="warn-txt">병합되지 않은 브랜치입니다.</div>}
      <TextInput label="워크트리 이름을 입력하세요" value={typed} onChange={setTyped} />
    </Shell>
  );
}

// ---------- 새 세션 ----------
function SessionNew() {
  const [gid, setGid] = useState(ui.groupId);
  const wts = gid && gid !== NONE ? wtsOf(gid) : [];
  const [wt, setWt] = useState(wts[0]?.id ?? NONE);
  const [title, setTitle] = useState('');
  const [model, setModel] = useState('pi 기본값');
  const [prompt, setPrompt] = useState('');
  const [status, setStatus] = useState('');
  const pickGroup = (v: string | null) => {
    const next = v ?? NONE;
    setGid(next);
    setWt(next !== NONE && wtsOf(next)[0] ? wtsOf(next)[0].id : NONE);
  };
  const ok = () => {
    if (gid === NONE) return setStatus('그룹을 먼저 선택하세요.');
    if (wt === NONE) return setStatus('워크트리를 선택하세요.');
    if (ui.launchFail) return setStatus(LAUNCH_ERR);
    const id = 's-new-' + Date.now().toString(36);
    M.sessions.push({
      id, groupId: gid, worktreeId: wt, title: title.trim() || '새 세션', role: '구현자', status: 'running', model,
      started: now(), last: now(), tokens: '0k', lastTool: '', parentId: grp(gid).hub, audit: false, external: false,
      querier: false, questions: 0, slots: [], terminal: 'live',
    });
    M.messages[id] = prompt.trim() ? [{ t: now(), who: 'user', text: prompt.trim() }] : [];
    closeDialog();
    selectGroup(gid);
    ui.sel = { kind: 'session', id };
  };
  return (
    <Shell title="새 세션" width={460} foot={<><Cancel /><Btn label="시작" variant="primary" onClick={ok} /></>}>
      <Selector label="워크스페이스" options={[{ value: NONE, label: '선택 · 입력하면 세션도 함께 만듭니다' }, ...M.groups.map((g) => ({ value: g.id, label: g.name }))]} value={gid} onChange={pickGroup} />
      <Selector label="워크트리" options={wts.length ? wts.map((w) => ({ value: w.id, label: `${w.repo} · ${w.branch}` })) : [{ value: NONE, label: '워크트리 없음' }]} value={wt} onChange={(v) => setWt(v ?? NONE)} />
      <TextInput label="제목" value={title} onChange={setTitle} placeholder="선택" />
      <Selector label="모델" options={M.models.map((m) => ({ value: m, label: m }))} value={model} onChange={(v) => setModel(v ?? 'pi 기본값')} />
      <TextArea label="첫 프롬프트 (선택)" value={prompt} onChange={setPrompt} description="비우면 새 세션" />
      {status === LAUNCH_ERR ? <LaunchError msg={status} /> : status && <div className="status" role="status">{status}</div>}
    </Shell>
  );
}

// ---------- 앱 설정 ----------
function Settings({ initialTab = 'models' }: { initialTab?: SettingsTab }) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [loaded, setLoaded] = useState(false);
  const failed = modelsFail();
  const models = failed ? ['pi 기본값'] : M.models;
  const [rows, setRows] = useState<Record<string, [string, string]>>(() => ({ ...M.roleModels }));
  useEffect(() => { const t = setTimeout(() => setLoaded(true), 600); return () => clearTimeout(t); }, []);
  const val = (r: string, k: 0 | 1) => rows[r]?.[k] ?? '';
  const set = (r: string, k: 0 | 1, v: string) => setRows({ ...rows, [r]: k === 0 ? [v, val(r, 1)] : [val(r, 0), v] });
  const ok = () => {
    M.roleModels = { ...M.roleModels, ...Object.fromEntries(M.roles.map((r) => [r, [val(r, 0), val(r, 1) || '기본값']])) } as never;
    closeDialog();
  };
  const dflt = (s: string) => (s === '' || s === '기본값' ? NONE : s);
  const TABS: { id: SettingsTab; label: string }[] = [
    { id: 'models', label: '역할별 모델' },
    { id: 'login', label: '로그인' },
    { id: 'resources', label: '역할별 스킬·확장·MCP' },
  ];
  return (
    <Shell title="앱 설정" width={tab === 'models' ? 560 : 760}
      foot={tab === 'models'
        ? <><Cancel /><Btn label="저장" variant="primary" disabled={!loaded} onClick={ok} /></>
        : <Btn label="닫기" onClick={() => closeDialog()} />}>
      <div className="copy-tabs" role="tablist" aria-label="앱 설정 탭">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} data-settings-tab={t.id}
            className={`copy-tab${tab === t.id ? ' is-active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'models' && (
        <>
          <div className="dim" style={{ fontSize: 12 }}>역할별 모델</div>
          <div className="dim" style={{ fontSize: 12 }}>비워 두면 pi 기본 모델을 씁니다. 변경은 새로 시작하는 세션부터 적용됩니다.</div>
          {!loaded && <div className="warn-txt">모델 목록을 읽는 중입니다…</div>}
          {failed && loaded && <div className="err-txt" role="alert">모델 목록을 불러오지 못했습니다: pi 실행 실패</div>}
          {loaded && (
            <table className="roles">
              <thead><tr><th>역할</th><th>모델</th><th>사고 수준</th></tr></thead>
              <tbody>
                {M.roles.map((r) => (
                  <tr key={r}>
                    <td>{r}</td>
                    <td>
                      <Selector label={`${r} 모델`} isLabelHidden size="sm" placeholder="pi 기본값"
                        options={models.map((m) => ({ value: m === 'pi 기본값' ? NONE : m, label: m }))}
                        value={dflt(val(r, 0))} onChange={(v) => set(r, 0, v === NONE ? '' : (v ?? ''))} />
                    </td>
                    <td>
                      <Selector label={`${r} 사고 수준`} isLabelHidden size="sm"
                        options={M.thinking.map((t) => ({ value: t === '기본값' ? NONE : t, label: t }))}
                        value={dflt(val(r, 1))} onChange={(v) => set(r, 1, v === NONE ? '' : (v ?? ''))} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      {tab === 'login' && <LoginPanel />}
      {tab === 'resources' && <RoleResourcesPanel />}
    </Shell>
  );
}

function CloseWindow() {
  const [dontAsk, setDontAsk] = useState(false);
  return (
    <Shell title="창을 닫을까요?"
      foot={<>
        <Btn label="취소" onClick={() => closeDialog()} />
        <Btn label="종료" variant="destructive" onClick={() => applyCloseChoice('quit', dontAsk, closeDialog)} />
        <Btn label="트레이로 숨기기" variant="primary" onClick={() => applyCloseChoice('tray', dontAsk, closeDialog)} />
      </>}>
      <div className="dim" style={{ fontSize: 12 }}>트레이로 숨기면 실행 중인 세션이 백그라운드에서 계속됩니다.</div>
      <label className="s2-chk"><input type="checkbox" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} /> 다시 묻지 않기</label>
      <div className="dim" style={{ fontSize: 11 }}>다시 묻지 않기를 고르면 설정에 저장되고, 설정에서 다시 묻도록 되돌릴 수 있습니다.</div>
    </Shell>
  );
}

function SendEnded({ dkey }: { dkey: string }) {
  const s = sess(dkey.slice(5));
  return (
    <Shell title="세션이 실행 중이 아닙니다" foot={<>
      <Cancel />
      <Btn label="터미널에 그대로 보내기" onClick={() => sendEnded(dkey, false)} />
      <Btn label="재개하고 보내기" variant="primary" onClick={() => sendEnded(dkey, true)} />
    </>}>
      <div className="dim" style={{ fontSize: 12 }}>{`${s.title} 세션이 실행 중이 아닙니다. 재개하면 같은 세션을 새 터미널에서 이어 받습니다.`}</div>
      <div className="warn-txt">터미널에 그대로 보내면 셸 명령으로 실행될 수 있습니다.</div>
    </Shell>
  );
}

function HubRecreate() {
  return (
    <Shell title="허브 세션 제거" foot={<><Cancel /><Btn label="허브 제거하고 재생성" variant="destructive" onClick={() => hubRecreate()} /></>}>
      <div className="dim" style={{ fontSize: 12 }}>허브를 제거하면 그룹 관리용 허브를 새로 만듭니다. 새 허브는 그룹 폴더에서 시작하며 첫 프롬프트가 없습니다.</div>
    </Shell>
  );
}

function body(d: DialogState): ReactNode {
  switch (d.kind) {
    case 'project-create': return <ProjectCreate />;
    case 'project-edit': return <ProjectEdit id={d.id} />;
    case 'project-delete': return <ProjectDelete id={d.id} />;
    case 'group-edit': return <GroupEdit id={d.id} />;
    case 'group-delete': return <GroupDelete id={d.id} />;
    case 'worktree': return <WorktreeCreate />;
    case 'worktree-delete': return <WorktreeDelete id={d.id} />;
    case 'session': return <SessionNew />;
    case 'settings': return <Settings initialTab={d.tab} />;
    case 'close': return <CloseWindow />;
    case 'send-ended': return <SendEnded dkey={d.key} />;
    case 'hub-recreate': return <HubRecreate />;
  }
}

// 열린 대화상자 하나만 그린다. kind 와 id 가 바뀌면 key 가 달라 상태가 새로 시작한다.
export function Dialogs() {
  const d = ui.dialog;
  if (!d) return null;
  const key = JSON.stringify(d) + ':' + (d.kind === 'session' ? '' : '');
  return <div key={key} data-dialog={d.kind}>{body(d)}</div>;
}

export { emit };
