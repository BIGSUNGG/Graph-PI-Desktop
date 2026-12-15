// 대화상자 11종. 틀은 Astryx Dialog·DialogHeader, 입력은 TextInput·TextArea·Selector 를 쓴다.
// 열릴 때만 마운트하므로 입력 상태는 열 때마다 새로 시작한다.
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { Btn } from './ui';
import {
  M, ui, emit, closeDialog, openDialog, projOf, groupsOf, grp, wtsOf, wtOf, sessOfGroup, hubOf,
  selectGroup, hubRecreate, sendEnded, sess, now, modelsFail,
} from './store';
import type { Dialog as DialogState } from './store';

// Selector 는 빈 문자열을 값으로 받지 않으므로 빈 선택지는 이 표식으로 옮긴다.
const NONE = '__none__';

function Shell({ title, children, foot, width = 420 }: { title: string; children: ReactNode; foot: ReactNode; width?: number }) {
  return (
    <Dialog isOpen onOpenChange={(open) => { if (!open) closeDialog(); }} width={width} purpose="form" padding={0}>
      <DialogHeader title={title} onOpenChange={() => closeDialog()} />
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

function ProjectCreate() {
  const [name, setName] = useState('');
  const [repo, setRepo] = useState('');
  const [repos, setRepos] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const add = () => { const v = repo.trim(); if (v) { setRepos([...repos, v]); setRepo(''); } };
  const ok = () => {
    if (!name.trim()) return setErr('프로젝트 이름을 입력하세요.');
    if (!repos.length) return setErr('저장소를 하나 이상 추가하세요.');
    const id = 'p-' + Date.now().toString(36);
    M.projects.push({ id, name: name.trim(), folder: '', repos: repos.slice(), bot: 's-bot-' + id, selected: false });
    M.sessions.push(BOT(id, now()) as never);
    ui.projectId = id;
    ui.chat = { kind: 'room', id };
    closeDialog();
  };
  return (
    <Shell title="새 프로젝트" foot={<><Cancel /><Btn label="프로젝트 만들기" variant="primary" onClick={ok} /></>}>
      <TextInput label="프로젝트 이름" value={name} onChange={setName} placeholder="예: Nimbus" />
      <div className="inline">
        <TextInput label="저장소 경로" value={repo} onChange={setRepo} placeholder="예: C:\Users\me\work\web" />
        <Btn label="저장소 추가" size="sm" onClick={add} />
      </div>
      <div className="list">
        {repos.length
          ? repos.map((r, i) => <div key={r + i}>{r} <Btn label="제거" size="sm" onClick={() => setRepos(repos.filter((_, j) => j !== i))} /></div>)
          : <div className="dim">저장소를 하나 이상 추가하세요.</div>}
      </div>
      <Err msg={err} />
    </Shell>
  );
}

function ProjectEdit({ id }: { id: string }) {
  const p = projOf(id);
  const [name, setName] = useState(p.name);
  const [repo, setRepo] = useState('');
  const [repos, setRepos] = useState<string[]>(p.repos.slice());
  const [warn, setWarn] = useState('');
  const used = (r: string) => M.worktrees.some((w) => w.repo === r && groupsOf(p.id).some((g) => g.id === w.groupId));
  const ok = () => {
    if (!repos.length) return setWarn('저장소를 하나 이상 남기세요.');
    p.name = name.trim() || p.name;
    p.repos = repos.slice();
    closeDialog();
  };
  return (
    <Shell title="프로젝트 편집" foot={<>
      <Btn label="프로젝트 삭제" variant="destructive" onClick={() => openDialog({ kind: 'project-delete', id: p.id })} />
      <span style={{ flex: 1 }} />
      <Cancel /><Btn label="저장" variant="primary" onClick={ok} />
    </>}>
      <TextInput label="프로젝트 이름" value={name} onChange={setName} />
      <div className="field">저장소
        <div className="list">
          {repos.length
            ? repos.map((r, i) => (
              <div key={r + i}>{r}{' '}
                <Btn label="제거" size="sm" disabled={used(r)} onClick={() => setRepos(repos.filter((_, j) => j !== i))} />
                {used(r) && <span className="dim"> 워크트리가 사용 중</span>}
              </div>
            ))
            : <div className="dim">저장소를 하나 이상 남기세요.</div>}
        </div>
      </div>
      <div className="inline">
        <TextInput label="저장소 경로" value={repo} onChange={setRepo} placeholder="저장소 경로" />
        <Btn label="저장소 추가" size="sm" onClick={() => { const v = repo.trim(); if (v) { setRepos([...repos, v]); setRepo(''); } }} />
      </div>
      {warn && <div className="warn-txt" role="alert">{warn}</div>}
    </Shell>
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
    closeDialog();
  };
  return (
    <Shell title="프로젝트 삭제" foot={<><Cancel /><Btn label="삭제" variant="destructive" disabled={typed !== p.name} onClick={ok} /></>}>
      <div className="danger-box">이 삭제는 되돌릴 수 없습니다. 세션 기록(JSONL)·하네스 상태 파일·프로젝트 작업 폴더·워크트리 브랜치가 함께 지워집니다.<br />삭제를 누르면 봇·허브·세션을 먼저 멈추고 목록을 다시 확인합니다.</div>
      <div className="warn-txt">
        {`그룹 ${gs.length}개 · 워크트리 ${wts.length}개 삭제`}<br />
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
  const sc = sessOfGroup(id).length;
  const wc = wtsOf(id).filter((w) => !w.root).length;
  const [typed, setTyped] = useState('');
  const ok = () => {
    M.sessions = M.sessions.filter((s) => s.groupId !== id);
    M.worktrees = M.worktrees.filter((w) => w.groupId !== id);
    M.groups = M.groups.filter((x) => x.id !== id);
    const next = M.groups.find((x) => x.projectId === ui.projectId) || M.groups[0];
    ui.groupId = next.id;
    ui.sel = { kind: 'hub', id: next.hub };
    closeDialog();
  };
  return (
    <Shell title="그룹 삭제" foot={<><Cancel /><Btn label="삭제" variant="destructive" disabled={typed !== g.name} onClick={ok} /></>}>
      <div className="danger-box">{`${g.name} 그룹의 세션 ${sc}개와 워크트리 ${wc}개가 삭제됩니다. 이 삭제는 되돌릴 수 없습니다. 미커밋 변경이 있으면 사라집니다.`}</div>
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
    closeDialog();
  };
  return (
    <Shell title="워크트리 삭제" foot={<><Cancel /><Btn label="삭제" variant="destructive" disabled={typed !== w.branch} onClick={ok} /></>}>
      <div className="danger-box">{`${w.repo} · ${w.branch}을 삭제합니다. 이 워크트리의 세션 ${sc}개도 함께 정리됩니다.`}</div>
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
      {status && <div className="status" role="status">{status}</div>}
    </Shell>
  );
}

// ---------- 앱 설정 ----------
function Settings() {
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
  return (
    <Shell title="앱 설정" width={560} foot={<><Cancel /><Btn label="저장" variant="primary" disabled={!loaded} onClick={ok} /></>}>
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
    </Shell>
  );
}

// ---------- 전송 막힘·허브 ----------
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
    case 'settings': return <Settings />;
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
