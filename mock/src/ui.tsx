// 여러 화면이 함께 쓰는 작은 조각. 버튼·배지·질문 카드는 Astryx 컴포넌트를 감싼다.
import { Fragment, type ReactNode } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { STATUS_LABEL, ui, pendingQ, answerQ } from './store';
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

// 답을 기다리는 질문 카드. 선택지를 누르면 응답이 기록된다.
export function QCard({ q }: { q: Question }) {
  return (
    <div className="q-card">
      <div><b>{q.from}</b> · {q.text}</div>
      <div className="opts">
        {q.options.map((o) => <Btn key={o} label={o} size="sm" onClick={() => answerQ(q, o)} />)}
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
