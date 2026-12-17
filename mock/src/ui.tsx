// 여러 화면이 함께 쓰는 작은 조각. 버튼·배지·질문 카드는 Astryx 컴포넌트를 감싼다.
import { Fragment, type ReactNode } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { M, STATUS_LABEL, ui, pendingQ, answerQ } from './store';
import type { Question, Status } from './types';

type Variant = 'primary' | 'secondary' | 'ghost' | 'destructive';

// vanilla 의 .btn / .btn.primary / .btn.danger / .btn.sm 을 Astryx Button 으로 옮긴다.
export function Btn(props: { label: string; onClick?: () => void; variant?: Variant; size?: 'sm' | 'md'; disabled?: boolean }) {
  return <Button label={props.label} variant={props.variant ?? 'secondary'} size={props.size ?? 'md'} isDisabled={props.disabled} onClick={props.onClick} />;
}

const STATUS_VARIANT: Record<Status, 'success' | 'warning' | 'error' | 'info' | 'neutral'> = {
  running: 'success', waiting: 'warning', failed: 'error', done: 'info', idle: 'neutral',
};
export function Pill({ status }: { status: string }) {
  return <Badge label={STATUS_LABEL[status] ?? status} variant={STATUS_VARIANT[status as Status] ?? 'neutral'} />;
}

export function Dot({ status }: { status: string }) {
  return <i className={'dot ' + status} />;
}

// 세션·워크트리 표식(Audit, 외부, 질의자, 미커밋, 루트)
export function Tag({ variant, children }: { variant: 'error' | 'neutral' | 'purple' | 'warning'; children: ReactNode }) {
  return <Badge label={children} variant={variant} />;
}

// 질문한 세션의 역할. 프로젝트 봇·그룹 허브·역할 세션 순으로 찾고, 모르면 null(에이전트).
export function askerRoleLabel(q: Question): string | null {
  if (q.scope === 'room') return '봇';
  if (!q.sessionId) return null;
  const s = M.sessions.find((x) => x.id === q.sessionId);
  if (!s || s.role === '사용자') return null;
  if (M.projects.some((p) => p.bot === s.id)) return '봇';
  if (M.groups.some((g) => g.hub === s.id)) return '허브';
  return s.role;
}

// 답을 기다리는 질문 카드. 선택지를 누르면 응답이 기록된다.
export function QCard({ q, askerLabel, onPick }: { q: Question; askerLabel?: string | null; onPick?: (option: string) => void }) {
  const role = askerLabel === undefined ? askerRoleLabel(q) : askerLabel;
  return (
    <div className="q-card">
      <div className="q-head">{`? ${role ?? '에이전트'} 질문 · ${q.header}`}</div>
      <div className="q-sub"><b>{q.from}</b> · {q.text}</div>
      <div className="opts">
        {q.options.map((o) => <Btn key={o} label={o} size="sm" onClick={() => (onPick ? onPick(o) : answerQ(q, o))} />)}
      </div>
    </div>
  );
}

// 질문 개수 배지: 답을 기다리는 질문 수가 0 이면 그리지 않는다.
export function QCount({ sid, n }: { sid?: string; n?: number }) {
  const count = n ?? (sid ? pendingQ(sid) : 0);
  if (count <= 0) return null;
  return <span className="q-count" data-question-count={count}><Badge label={`질문 ${count}`} variant="warning" /></span>;
}

export function KV({ pairs }: { pairs: [string, string][] }) {
  return (
    <div className="kv">
      {pairs.map(([k, v]) => <Fragment key={k}><span>{k}</span><span>{v}</span></Fragment>)}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty-note">{children}</div>;
}

// 저장 화면 키 외에 현재 선택 상태를 한 곳에서 읽는다.
export const isSelected = (kind: string, id: string) => ui.sel.kind === kind && ui.sel.id === id;
