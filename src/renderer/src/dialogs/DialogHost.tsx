/**
 * 다이얼로그 호스트 — 어떤 다이얼로그를 열지 **로컬 상태**로만 관리한다(전역 상태를 만들지 않는다).
 * 열림 트리거는 window 커스텀 이벤트다:
 *   window.dispatchEvent(new CustomEvent('graph-pi:dialog', { detail: { kind: 'worktree' | 'session' | 'settings' | 'project-create' } }))
 *   window.dispatchEvent(new CustomEvent('graph-pi:dialog', { detail: { kind: 'worktree-delete', worktreeId } }))
 *   window.dispatchEvent(new CustomEvent('graph-pi:dialog', { detail: { kind: 'project-edit' | 'project-delete', projectId } }))
 *   window.dispatchEvent(new CustomEvent('graph-pi:dialog', { detail: { kind: 'group-edit' | 'group-delete', groupId } }))
 *   window.dispatchEvent(new CustomEvent('graph-pi:dialog', { detail: { kind: 'send-ended', needs, onChoice } })) — `openSendEndedDialog()` 를 쓴다.
 * 닫기는 배경 클릭과 Esc. 목업 골격 `#dialog.backdrop > .dialog`(mock/index.html:689-698)를 그대로 쓴다.
 * CSS 의 다이얼로그 규칙이 `#dialog …` 로 스코프돼 있으므로 컨테이너 id 는 반드시 `dialog` 다.
 *
 * 포커스(WAI-ARIA APG Dialog(Modal)): 진입·순환·복귀를 **이 파일 한 곳**에서 처리한다.
 *   - 열릴 때 첫 입력(없으면 첫 포커스 가능 요소)으로 포커스를 넣는다.
 *   - Tab/Shift+Tab 은 카드(`.dialog`) 안에서만 돈다(끝 → 처음, 처음 → 끝).
 *   - 닫히면 연 요소로 되돌린다. 연 요소가 DOM 에서 사라졌으면(예: 삭제 확인 뒤 사라진 사이드바 행)
 *     열 때 기록한 조상 사슬에서 아직 연결된 가장 가까운 조상 안의 첫 포커스 가능 요소로 보내고,
 *     그것도 없으면 아무것도 하지 않는다(임의 대상 없음). 고르는 로직은 `focus.ts` 의 순수 함수다.
 *
 * Esc 는 **먼저 처리한 쪽이 이긴다**. 카드 안의 위젯(예: `ComboSelect` 팝업)이 Esc 를
 * `preventDefault()` 로 소비하면 여기서는 다이얼로그를 닫지 않는다. React 합성 이벤트는 루트
 * 컨테이너(`#root`)에서 돌아 window 리스너보다 먼저 실행되므로 이 순서가 성립한다
 * (실제 순서는 `e2e/dialog-focus.spec.ts` 가 확인한다).
 *
 * 배경 차단(APG Dialog(Modal) · `aria-modal` 과 동작 일치): 열려 있는 동안 `#dialog` 의 형제
 * (`.app` 안의 `.titlebar`·`.workspace`)에 `inert` 를 준다. 이 요소들은 React 가 `inert` 를
 * 렌더하지 않으므로 DOM 으로 직접 만져도 덮어쓰기 충돌이 없다. 열 때 이미 inert 였던 요소는
 * 건드리지 않고(목록에서 빼 둔다) 닫을 때도 그 요소의 inert 를 지우지 않는다(원래 상태 보존).
 *
 * 첫 포커스: `data-initial-focus` 를 둔 요소가 있으면 그것을 먼저 고른다(파괴 동작 다이얼로그는
 * `취소` 에 준다 — DOM 순서에 기대지 않는다). 없으면 예전처럼 첫 입력 → 첫 포커스 가능 요소.
 *
 * 삭제 성공처럼 **닫힌 뒤에** 복귀 대상이 사라지는 경우: 목록 갱신이 한 박자 늦어 행이 나중에
 * 빠지면 포커스가 body 로 떨어진다. 그래서 닫힌 뒤 짧은 구간(`RECLAIM_WINDOW_MS`)만
 * `MutationObserver` 로 지켜보다가, 대상이 빠지고 포커스가 body 로 떨어졌을 때만 기록해 둔 사슬로
 * 다시 고른다(`returnFocusWatch.ts`). 관찰은 재선택·타임아웃·다음 열림 중 먼저 온 하나에서 끊긴다.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import * as stylex from '@stylexjs/stylex';
import { cx } from '../styles/cx.ts';
import { dlg } from '../styles/dialog.stylex.ts';
import type { SendNeedsResume } from '../../../shared/contract/index.ts';
import { FOCUSABLE_SELECTOR, isRendered, openerChain, pickReturnFocus, type FocusNode } from './focus.ts';
import { watchDetachedTarget } from './returnFocusWatch.ts';
import { DeleteWorktreeDialog } from './DeleteWorktreeDialog.tsx';
import { SendEndedDialog, type SendEndedChoice } from './SendEndedDialog.tsx';
import { GroupDeleteDialog } from './GroupDeleteDialog.tsx';
import { GroupEditDialog } from './GroupEditDialog.tsx';
import { ProjectDeleteDialog } from './ProjectDeleteDialog.tsx';
import { ProjectDialog } from './ProjectDialog.tsx';
import { SessionDialog } from './SessionDialog.tsx';
import { SettingsDialog, type SettingsTab } from './SettingsDialog.tsx';
import { WorktreeDialog } from './WorktreeDialog.tsx';
import { CloseDialog } from './CloseDialog.tsx';
import { subscribePush } from './invoke.ts';

/** 추가 인자 없이 여는 다이얼로그 종류. */
export type PlainDialogKind = 'worktree' | 'session' | 'settings' | 'project-create' | 'close-ask';

/** 대상 프로젝트 id 가 필요한 종류. */
export type ProjectDialogKind = 'project-edit' | 'project-delete';

/** 대상 그룹 id 가 필요한 종류. */
export type GroupDialogKind = 'group-edit' | 'group-delete';

/** 열 수 있는 다이얼로그 종류 전부. */
export type DialogKind = PlainDialogKind | ProjectDialogKind | GroupDialogKind | 'worktree-delete' | 'send-ended';

/**
 * 열림 이벤트의 detail. 삭제·편집 다이얼로그는 대상 id 가 필요하고,
 * `send-ended` 는 결과를 돌려줄 콜백을 같은 객체로 넘긴다(같은 창 안이므로 직렬화하지 않는다).
 */
export type DialogRequest =
  | { kind: Exclude<PlainDialogKind, 'settings'> }
  | { kind: 'settings'; tab?: SettingsTab }
  | { kind: 'worktree-delete'; worktreeId: string }
  | { kind: ProjectDialogKind; projectId: string }
  | { kind: GroupDialogKind; groupId: string }
  | { kind: 'send-ended'; needs: SendNeedsResume; onChoice: (choice: SendEndedChoice) => void };

/** 열림 이벤트 채널 이름. 호출부는 `openDialog()` 를 쓰면 문자열을 몰라도 된다. */
export const DIALOG_EVENT = 'graph-pi:dialog';

/** 어디서든 다이얼로그를 연다. 이벤트를 받는 곳은 `DialogHost` 하나다. 설정은 열 탭을 고를 수 있다. */
export function openDialog(kind: PlainDialogKind, options?: { tab?: SettingsTab }): void {
  if (typeof window === 'undefined') return;
  const detail: DialogRequest = kind === 'settings' ? { kind, tab: options?.tab } : { kind };
  window.dispatchEvent(new CustomEvent<DialogRequest>(DIALOG_EVENT, { detail }));
}

/** 워크트리 삭제는 대상 id 가 필요하므로 별도 진입점을 둔다(확인 다이얼로그를 거친다). */
export function openWorktreeDeleteDialog(worktreeId: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<DialogRequest>(DIALOG_EVENT, { detail: { kind: 'worktree-delete', worktreeId } }),
  );
}

/** 프로젝트 편집·삭제 대화상자를 연다(사이드바 `⋯`·`삭제 실패 · 다시 시도`). */
export function openProjectDialog(kind: ProjectDialogKind, projectId: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<DialogRequest>(DIALOG_EVENT, { detail: { kind, projectId } }));
}

/** 그룹 편집·삭제 대화상자를 연다(사이드바 그룹 `⋯`). */
export function openGroupDialog(kind: GroupDialogKind, groupId: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<DialogRequest>(DIALOG_EVENT, { detail: { kind, groupId } }));
}

/**
 * 세션이 실행 중이 아닐 때의 확인. 고른 방식으로 resolve 되고, 배경 클릭·Esc 는 `cancel` 이다
 * (부르는 쪽은 `cancel` 을 '보내지 않음'으로 읽는다).
 */
export function openSendEndedDialog(needs: SendNeedsResume): Promise<SendEndedChoice> {
  if (typeof window === 'undefined') return Promise.resolve('cancel');
  return new Promise<SendEndedChoice>((resolve) => {
    window.dispatchEvent(
      new CustomEvent<DialogRequest>(DIALOG_EVENT, {
        detail: { kind: 'send-ended', needs, onChoice: resolve },
      }),
    );
  });
}

/** 목업 `openDialog` 의 title·size(목업 :2331-2336, :2345, :2537, :2300, :2665). */
const DIALOG_META: Record<DialogKind, { title: string; size: string }> = {
  worktree: { title: '워크트리 추가', size: 'dialog-wide' },
  session: { title: '새 Pi 세션', size: '' },
  settings: { title: '앱 설정', size: 'dialog-wide' },
  'worktree-delete': { title: '워크트리 삭제', size: '' },
  'project-create': { title: '새 프로젝트', size: 'dialog-project' },
  'project-edit': { title: '프로젝트 편집', size: 'dialog-project' },
  'project-delete': { title: '프로젝트 삭제', size: 'dialog-wide' },
  'group-edit': { title: '그룹 편집', size: '' },
  'group-delete': { title: '그룹 삭제', size: 'dialog-wide' },
  'send-ended': { title: '세션이 실행 중이 아닙니다', size: '' },
  'close-ask': { title: '창을 닫을까요?', size: '' },
};

/** 제목 요소 id. 다이얼로그는 한 번에 하나만 열리므로 고정 id 로 충분하다(aria-labelledby 대상). */
const TITLE_ID = 'dialog-title';

/** 열릴 때 먼저 노리는 '첫 입력'. 없으면 첫 포커스 가능 요소로 떨어진다. */
const FIRST_INPUT_SELECTOR =
  'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

/**
 * 명시적 첫 포커스 표시. 파괴 동작 다이얼로그는 `취소` 에 준다(DOM 순서에 기대지 않는다).
 * 속성 이름은 문자열로 조립해 `querySelector` 에 넣는다(값은 비워 두고 존재만 본다).
 */
const INITIAL_FOCUS_ATTRIBUTE = 'data-initial-focus';

/** 다이얼로그 안에서 Tab 이 도는 순서(문서 순서). */
function focusablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isRendered);
}

/** 열릴 때 포커스 진입: `data-initial-focus` → 첫 입력 → 첫 포커스 가능 요소 → 카드 자체. */
function focusInitial(card: HTMLElement): void {
  const marked = card.querySelector<HTMLElement>(`[${INITIAL_FOCUS_ATTRIBUTE}]:not([disabled])`);
  if (marked !== null && isRendered(marked)) {
    marked.focus();
    return;
  }
  const input = card.querySelector<HTMLElement>(FIRST_INPUT_SELECTOR);
  if (input !== null && isRendered(input)) {
    input.focus();
    return;
  }
  const [first] = focusablesIn(card);
  if (first !== undefined) {
    first.focus();
    return;
  }
  card.focus();
}

/**
 * Tab/Shift+Tab 을 카드 안에서 순환시킨다. 끝·시작(또는 카드 밖 포커스)이면 직접 옮기고 true,
 * 중간 이동은 브라우저 기본 동작에 맡기고 false 를 돌려준다.
 */
function cycleFocus(card: HTMLElement, backwards: boolean): boolean {
  const list = focusablesIn(card);
  const first = list[0];
  const last = list[list.length - 1];
  if (first === undefined || last === undefined) {
    // 포커스 가능한 것이 없으면 카드가 포커스를 잡는다(뒤 화면으로 새지 않게).
    card.focus();
    return true;
  }
  const active: Element | null = document.activeElement;
  const inside = active !== null && active !== card && card.contains(active);
  if (!inside) {
    (backwards ? last : first).focus();
    return true;
  }
  if (backwards) {
    if (active !== first) return false;
    last.focus();
    return true;
  }
  if (active !== last) return false;
  first.focus();
  return true;
}

function isPlainDialogKind(value: unknown): value is PlainDialogKind {
  return value === 'worktree' || value === 'session' || value === 'settings' || value === 'project-create' || value === 'close-ask';
}

/**
 * 닫힌 뒤 복귀 대상이 **늦게** 사라지는지 짧은 구간만 지켜본다(삭제 성공 → 목록 갱신).
 * MutationObserver·타이머는 `returnFocusWatch.ts` 가 의존성으로 받아 수명을 관리하고,
 * 여기서는 실제 DOM·window 를 꽃아 준다. 돌려주는 함수는 정리(취소)다.
 */
function watchReturnTarget(chain: readonly FocusNode[], target: FocusNode): () => void {
  return watchDetachedTarget(chain, target, {
    createObserver: (onChange) => {
      const observer = new MutationObserver(onChange);
      return {
        observe: (options) => {
          observer.observe(document.body, options);
        },
        disconnect: () => {
          observer.disconnect();
        },
      };
    },
    setTimer: (onTimeout, ms) => window.setTimeout(onTimeout, ms),
    clearTimer: (handle) => {
      window.clearTimeout(handle);
    },
    // 포커스가 body(=포커스 없음)로 떨어졌을 때만 다시 고른다(사용자가 이미 움직였으면 뺏지 않는다).
    focusLost: () => {
      const active: Element | null = document.activeElement;
      return active === null || active === document.body;
    },
    focus: (node) => {
      node.focus();
    },
  });
}

/** 이벤트 detail 을 검증해 연다. 알 수 없는 값은 무시한다(다이얼로그를 열지 않는다). */
function toDialogRequest(detail: unknown): DialogRequest | null {
  // 이전 호출부 호환: detail 이 종류 문자열이면 그대로 쓴다.
  if (isPlainDialogKind(detail)) return detail === 'settings' ? { kind: 'settings' } : { kind: detail };
  if (typeof detail !== 'object' || detail === null) return null;
  // SAFETY: 이벤트 detail 은 unknown 이다. 필드 존재를 런타임에 확인한 뒤에만 좁힌다.
  const record = detail as {
    kind?: unknown;
    worktreeId?: unknown;
    projectId?: unknown;
    groupId?: unknown;
    needs?: unknown;
    onChoice?: unknown;
    tab?: unknown;
  };
  if (record.kind === 'settings') {
    const tab =
      record.tab === 'roles' || record.tab === 'login' || record.tab === 'resources' || record.tab === 'verify'
        ? record.tab
        : undefined;
    return tab === undefined ? { kind: 'settings' } : { kind: 'settings', tab };
  }
  // 세션 종료 확인: 콜백이 결과를 돌려주므로 존재까지 확인한다(없으면 열지 않는다).
  if (record.kind === 'send-ended' && typeof record.onChoice === 'function') {
    const needs = record.needs;
    if (typeof needs === 'object' && needs !== null) {
      const { canDeliver, canResume } = needs as { canDeliver?: unknown; canResume?: unknown };
      if (typeof canDeliver === 'boolean' && typeof canResume === 'boolean') {
        // SAFETY: kind 와 콜백을 방금 확인했고 needs 는 boolean 두 개로 좁혔다.
        return {
          kind: 'send-ended',
          needs: { canDeliver, canResume },
          onChoice: record.onChoice as (choice: SendEndedChoice) => void,
        };
      }
    }
  }
  if (
    record.kind === 'worktree-delete' &&
    typeof record.worktreeId === 'string' &&
    record.worktreeId !== ''
  ) {
    return { kind: 'worktree-delete', worktreeId: record.worktreeId };
  }
  if ((record.kind === 'project-edit' || record.kind === 'project-delete') && typeof record.projectId === 'string' && record.projectId !== '') {
    return { kind: record.kind, projectId: record.projectId };
  }
  if ((record.kind === 'group-edit' || record.kind === 'group-delete') && typeof record.groupId === 'string' && record.groupId !== '') {
    return { kind: record.kind, groupId: record.groupId };
  }
  if (isPlainDialogKind(record.kind)) return record.kind === 'settings' ? { kind: 'settings' } : { kind: record.kind };
  return null;
}

export function DialogHost(): ReactElement {
  const [open, setOpen] = useState<DialogRequest | null>(null);
  /** 대화상자가 제목을 바꾸고 싶을 때(예: 프로젝트 삭제 완료). 다른 대화상자가 열리면 비운다. */
  const [titleOverride, setTitleOverride] = useState<string | null>(null);
  /** 포커스 순환 범위이자 진입점인 카드(`.dialog`). */
  const cardRef = useRef<HTMLDivElement | null>(null);
  /** 배경 차단 대상(`#dialog`) — 그 형제들을 inert 로 만든다. */
  const backdropRef = useRef<HTMLDivElement | null>(null);
  /** 다이얼로그를 연 요소의 조상 사슬(가까운 쪽 먼저). 닫힐 때 복귀 대상 고르는 데 쓴다. */
  const openerChainRef = useRef<readonly FocusNode[]>([]);
  /** 닫기 전에 막을 수 있는 대화상자 쪽 장치(실행 중 취소 등). true 를 돌려주면 닫지 않는다. */
  const closeGuardRef = useRef<(() => boolean) | null>(null);
  const registerCloseGuard = useCallback((guard: (() => boolean) | null): void => {
    closeGuardRef.current = guard;
  }, []);

  useEffect(() => {
    const onOpen = (event: Event): void => {
      // SAFETY: CustomEvent.detail 은 unknown 이다. 네 종류(대상 id 포함)일 때만 연다.
      const detail: unknown = (event as CustomEvent<unknown>).detail;
      const request = toDialogRequest(detail);
      if (request === null) return;
      // 열림 이벤트 시점에 포커스가 있던 요소가 '연 요소'다(클릭·키보드 활성화 모두).
      // 예: 워크트리 다이얼로그의 `삭제` → 삭제 확인 다이얼로그는 안쪽 버튼이 곧 사라지므로
      // 복귀 대상을 그 버튼으로 잡지 않고, 체인을 처음 연 요소(예: 상단 `워크트리` 버튼)를 유지한다.
      const active: Element | null = document.activeElement;
      const card = cardRef.current;
      const insideDialog = card !== null && active !== null && card.contains(active);
      if (!insideDialog) {
        // body/html 이 활성 요소면 '연 요소'가 없다(프로그램적으로 연 경우) → 사슬을 비워 둔다.
        const usable =
          active instanceof HTMLElement && active !== document.body && active !== document.documentElement;
        openerChainRef.current = usable ? openerChain(active) : [];
      }
      setTitleOverride(null);
      setOpen(request);
    };
    window.addEventListener(DIALOG_EVENT, onOpen);
    const unsubscribePush = subscribePush((event) => {
      if (event.type !== 'app-close-ask') return;
      window.dispatchEvent(new CustomEvent<DialogRequest>(DIALOG_EVENT, { detail: { kind: 'close-ask' } }));
    });
    return () => {
      window.removeEventListener(DIALOG_EVENT, onOpen);
      unsubscribePush();
    };
  }, []);

  useEffect(() => {
    if (open === null) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // 카드 안의 위젯(ComboSelect 팝업 등)이 먼저 처리했으면 그쪽이 이긴다(팝업만 닫힌다).
      if (event.defaultPrevented) return;
      if (closeGuardRef.current?.() === true) return;
      setOpen(null);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // 열릴 때(그리고 다른 다이얼로그로 바뀔 때) 포커스를 안으로 넣는다. 본문이 그려진 뒤여야 첫 입력을 찾는다.
  useEffect(() => {
    if (open === null) return;
    const card = cardRef.current;
    if (card !== null) focusInitial(card);
  }, [open]);

  // 닫힐 때(Esc·배경 클릭·취소·완료 모두 open → null 로 모인다) 연 요소로 되돌린다.
  // 연 요소가 DOM 에서 사라졌으면(예: 삭제된 워크트리 행) 열 때 기록한 사슬에서 아직 연결된
  // 가장 가까운 조상 안의 첫 포커스 가능 요소로 보낸다. 그것도 없으면 아무것도 하지 않는다.
  // 삭제 성공처럼 목록 갱신이 늦어 **닫힌 뒤에** 행이 빠지면, 그 짧은 구간만 관찰해 다시 고른다.
  useEffect(() => {
    if (open !== null) return;
    const chain = openerChainRef.current;
    openerChainRef.current = [];
    const target = pickReturnFocus(chain);
    if (target === null) return;
    target.focus();
    const stop = watchReturnTarget(chain, target);
    return () => {
      stop();
    };
  }, [open]);

  // 배경 차단: 열려 있는 동안 `#dialog` 의 형제에 inert 를 주고, 닫힐 때 우리가 준 것만 지운다.
  // 열 때 이미 inert 였던 요소는 목록에서 빼 두므로 닫을 때 그 요소의 inert 는 그대로 남는다.
  useEffect(() => {
    const backdrop = backdropRef.current;
    const parent = backdrop === null ? null : backdrop.parentElement;
    if (open === null || backdrop === null || parent === null) return;
    const applied: Element[] = [];
    for (const sibling of Array.from(parent.children)) {
      if (sibling === backdrop || sibling.hasAttribute('inert')) continue;
      sibling.setAttribute('inert', '');
      applied.push(sibling);
    }
    return () => {
      for (const element of applied) element.removeAttribute('inert');
    };
  }, [open]);

  // 호스트가 사라질 때는 위 닫힘 효과의 정리 함수가 관찰을 끊는다(관찰은 닫힐 때만 걸린다).

  // 세션 종료 확인은 **어떻게** 닫히든(Esc·다른 대화상자가 덮어씀·호스트 언마운트) `cancel` 로 result promise 를 푼다.
  // 선택으로 이미 푼 promise 는 다시 풀어도 무시되므로 선택이 이긴다 — 그래서 닫기 경로마다 따로 다룰 필요가 없다.
  useEffect(() => {
    if (open === null || open.kind !== 'send-ended') return;
    const onChoice = open.onChoice;
    return () => {
      onChoice('cancel');
    };
  }, [open]);

  /**
   * 닫기. 세션 종료 확인의 `cancel` 은 위 정리 함수가 돌려준다.
   */
  const close = (): void => {
    if (closeGuardRef.current?.() === true) return;
    setOpen(null);
  };

  /** 세션 종료 확인의 선택 처리(고른 뒤 닫는다). */
  const chooseSendEnded = (choice: SendEndedChoice): void => {
    if (open !== null && open.kind === 'send-ended') open.onChoice(choice);
    setOpen(null);
  };

  /** Tab/Shift+Tab 을 카드 안에서만 돌린다(APG Dialog(Modal) 의 포커스 순환). */
  const onCardKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Tab') return;
    const card = cardRef.current;
    if (card === null) return;
    if (cycleFocus(card, event.shiftKey)) event.preventDefault();
  };

  if (open === null) return <></>;

  const meta = DIALOG_META[open.kind];

  return (
    <div
      id="dialog"
      className={cx('backdrop', dlg.backdrop)}
      ref={backdropRef}
      onClick={(event) => {
        // 배경(카드 바깥) 클릭만 닫는다.
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={cardRef}
        className={cx(
          'dialog',
          dlg.dialog,
          meta.size === 'dialog-wide' && dlg.dialogWide,
          meta.size === 'dialog-xl' && dlg.dialogXl,
          meta.size === 'dialog-project' && dlg.dialogProject,
        )}
        role="dialog"
        aria-modal="true"
        aria-labelledby={TITLE_ID}
        // 포커스 가능한 자식이 없을 때의 대체 포커스 대상(tabindex=-1 이라 Tab 순서에는 끼지 않는다).
        tabIndex={-1}
        onKeyDown={onCardKeyDown}
      >
        <h2 id={TITLE_ID} {...stylex.props(dlg.title)}>
          {titleOverride ?? meta.title}
        </h2>
        {open.kind === 'worktree' ? <WorktreeDialog onClose={close} /> : null}
        {open.kind === 'project-create' ? (
          <ProjectDialog key="project-create" mode="create" onClose={close} registerCloseGuard={registerCloseGuard} />
        ) : null}
        {open.kind === 'project-edit' ? (
          <ProjectDialog
            key={`project-edit-${open.projectId}`}
            mode="edit"
            projectId={open.projectId}
            onClose={close}
            registerCloseGuard={registerCloseGuard}
          />
        ) : null}
        {open.kind === 'project-delete' ? <ProjectDeleteDialog projectId={open.projectId} onClose={close} onTitle={setTitleOverride} /> : null}
        {open.kind === 'group-edit' ? <GroupEditDialog groupId={open.groupId} onClose={close} /> : null}
        {open.kind === 'group-delete' ? <GroupDeleteDialog groupId={open.groupId} onClose={close} /> : null}
        {open.kind === 'session' ? <SessionDialog onClose={close} /> : null}
        {open.kind === 'settings' ? <SettingsDialog onClose={close} initialTab={open.tab} /> : null}
        {open.kind === 'worktree-delete' ? (
          <DeleteWorktreeDialog key={open.worktreeId} worktreeId={open.worktreeId} onClose={close} />
        ) : null}
        {open.kind === 'send-ended' ? (
          <SendEndedDialog needs={open.needs} onChoice={chooseSendEnded} />
        ) : null}
        {open.kind === 'close-ask' ? <CloseDialog onClose={close} /> : null}
      </div>
    </div>
  );
}
