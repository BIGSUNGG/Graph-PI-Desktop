/**
 * 대화 입력. 목업 `#composer`(mock/index.html:649-654) 와 참조 메뉴(`showRefMenu`/`insertRef`,
 * mock/index.html:995-1025) 를 옮겼다. 전송 전 `refs:resolve` 로 참조를 검증하고,
 * 해석하지 못한 참조가 있으면 전송을 막는다(acceptance 29행). 없는 워크트리는 메뉴의 확인 항목을
 * 눌렀을 때만 `refs:create` 로 만든다(SPEC-hub-orchestration 587).
 *
 * 참조 메뉴 키보드는 WAI-ARIA APG Combobox(목록 자동완성) 패턴이다(AI-05). 포커스는 입력창에
 * 그대로 두고 `aria-activedescendant` 로 활성 후보를 가리킨다. 어떤 키를 가로채고 무엇을 할지는
 * 순수 함수 `refMenuKeyAction`(`refMenuKeys.ts`)이 정하고, 여기서는 그 결과만 적용한다.
 */
import { Button } from '@astryxdesign/core';
import {
  borderVars,
  colorVars,
  radiusVars,
  spacingVars,
  textSizeVars,
} from '@astryxdesign/core/theme/tokens.stylex';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import type { RefCandidate, RefKind, RefToken, RefValidation } from '../../../shared/contract/index.ts';
import { tokenAtCursor, tokenizeRefs } from '../../../shared/refs/tokenize.ts';
import { useSelectedGroup, useSessions, useVisibleWorktrees } from '../state/hooks.ts';
import { isExternalSession } from '../state/selectors.ts';
import { readApi } from './MessageStream.tsx';
import { openSendEndedDialog } from '../dialogs/DialogHost.tsx';
import { cx } from '../styles/cx.ts';
import { chatDrafts, useDraft } from './drafts.ts';
import { chatSendStatus, useSendStatus } from './send-status.ts';
import { refMenuKeyAction } from './refMenuKeys.ts';

/**
 * 목업 `.composer`·`#ref-menu`·`.ref-item`·`.hint`·`.status`
 * (mock/index.html:995-1025 의 같은 이름 규칙) 의 모양을 StyleX 로 옮긴 값.
 * 표식 클래스(`composer`·`ref-item`·`status`·`pill failed`·`btn primary`)는 e2e 선택자라 그대로 둔다.
 */
const styles = stylex.create({
  form: {
    position: 'relative',
    width: '100%',
    alignSelf: 'stretch',
    paddingBlock: '10px',
    paddingInline: spacingVars['--spacing-3'],
    backgroundColor: colorVars['--color-background-card'],
    borderTopWidth: borderVars['--border-width'],
    borderTopStyle: 'solid',
    borderTopColor: colorVars['--color-border'],
  },
  menu: {
    position: 'absolute',
    left: spacingVars['--spacing-2'],
    right: spacingVars['--spacing-2'],
    bottom: '100%',
    marginBottom: spacingVars['--spacing-1-5'],
    maxHeight: '220px',
    overflow: 'auto',
    padding: spacingVars['--spacing-1'],
    borderWidth: borderVars['--border-width'],
    borderStyle: 'solid',
    borderColor: colorVars['--color-border-control'],
    borderRadius: radiusVars['--radius-element'],
    backgroundColor: colorVars['--color-background-popover'],
    zIndex: 20,
    display: 'flex',
    flexDirection: 'column',
  },
  menuClosed: { display: 'none' },
  item: {
    display: 'flex',
    flexDirection: 'column',
    gap: '1px',
    width: '100%',
    paddingBlock: spacingVars['--spacing-1'],
    paddingInline: '7px',
    borderWidth: 0,
    borderRadius: radiusVars['--radius-inner'],
    textAlign: 'left',
    font: 'inherit',
    cursor: 'pointer',
    color: colorVars['--color-text-primary'],
    backgroundColor: {
      default: 'transparent',
      ':hover': colorVars['--color-overlay-hover'],
    },
  },
  itemActive: { backgroundColor: colorVars['--color-overlay-pressed'] },
  itemOff: { cursor: 'default', opacity: 0.65 },
  itemTitle: { fontSize: '10.5px' },
  itemDetail: { fontSize: '9px', color: colorVars['--color-text-secondary'] },
  textarea: {
    width: '100%',
    boxSizing: 'border-box',
    font: 'inherit',
    fontSize: '12.5px',
    color: colorVars['--color-text-primary'],
    borderWidth: borderVars['--border-width'],
    borderStyle: 'solid',
    borderColor: colorVars['--color-border-control'],
    borderRadius: 8,
    paddingBlock: 6,
    paddingInline: 9,
    outline: 'none',
    resize: 'none',
    minHeight: '46px',
    backgroundColor: colorVars['--color-overlay-hover'],
  },
  hint: {
    margin: 0,
    paddingInline: spacingVars['--spacing-1'],
    fontSize: textSizeVars['--font-size-xs'],
    lineHeight: 1.45,
    color: colorVars['--color-text-secondary'],
  },
  refTag: { color: colorVars['--color-text-accent'] },
  /** 해석하지 못한 참조 배지 — `pill failed` 는 e2e 표식이라 클래스로 남기고 모양만 StyleX 로 준다. */
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    paddingInline: '7px',
    borderWidth: borderVars['--border-width'],
    borderStyle: 'solid',
    borderColor: colorVars['--color-border-error'],
    borderRadius: radiusVars['--radius-full'],
    backgroundColor: colorVars['--color-error-muted'],
    color: colorVars['--color-text-error'],
    fontSize: textSizeVars['--font-size-xs'],
    lineHeight: '16px',
    whiteSpace: 'nowrap',
  },
  badgeDot: {
    width: '6px',
    height: '6px',
    borderRadius: '50%',
    backgroundColor: colorVars['--color-error'],
  },
  foot: {
    display: 'flex',
    alignItems: 'center',
    gap: spacingVars['--spacing-2'],
    marginTop: spacingVars['--spacing-2'],
  },
});

/**
 * 전송 상태 문구의 모양. e2e 가 `toHaveClass('status ok')` 처럼 클래스 문자열을 그대로 비교하므로
 * 색·크기는 클래스가 아니라 style 로 얹는다(클래스는 `status`·`status ok`·`status err` 뿐).
 */
const STATUS_STYLE: CSSProperties = { marginLeft: 'auto', fontSize: '11px', color: colorVars['--color-text-secondary'] };
const STATUS_STYLE_OK: CSSProperties = { ...STATUS_STYLE, color: colorVars['--color-text-green'] };
const STATUS_STYLE_ERR: CSSProperties = { ...STATUS_STYLE, color: colorVars['--color-text-error'] };

/** 참조 종류의 한국어 표기. 목업 메뉴의 `프로젝트`·`브랜치`·`파일 참조` 어휘를 따른다. */
const KIND_LABEL: Record<RefKind, string> = {
  project: '프로젝트',
  branch: '브랜치',
  worktree: '워크트리',
  path: '파일 참조',
};

/** 입력 후 참조 검증까지의 지연. 한 글자마다 IPC 를 부르지 않는다. */
const VALIDATE_DELAY_MS = 180;

/** 새 워크트리·브랜치 이름으로 쓸 수 있는 형태. git 이 거부하는 표기는 만들기 전에 막는다. */
const NEW_WORKTREE_PATTERN = /^[A-Za-z0-9가-힣][A-Za-z0-9가-힣._-]*$/u;

/**
 * 메뉴의 "워크트리 생성" 항목이 만들 이름. `@web/src` 처럼 `/` 뒤가 붙은 토큰은 자식 참조라
 * 대상이 아니고, 같은 handle 의 워크트리·프로젝트가 이미 있으면 null 이다(SPEC-hub-orchestration 587).
 */
function newWorktreeName(token: RefToken, candidates: readonly RefCandidate[]): string | null {
  const head = token.head;
  if (head === '' || token.rest !== '') return null;
  if (!NEW_WORKTREE_PATTERN.test(head)) return null;
  if (head.includes('..') || head.endsWith('.') || head.endsWith('.lock')) return null;
  const exists = candidates.some(
    (candidate) =>
      (candidate.kind === 'worktree' || candidate.kind === 'project') &&
      candidate.handle.toLowerCase() === head.toLowerCase(),
  );
  return exists ? null : head;
}

export function Composer(props: {
  sessionId: string | null;
  groupId: string | null;
  /** 전송에 성공하면 ChatView 가 메시지를 다시 읽는다. */
  onSent: () => void;
  /** 호출부가 이미 판정했으면 그 값을 쓴다. 없으면 Composer 가 스스로 판정한다(수용기준 11). */
  external?: boolean;
}): ReactElement {
  const [text, setText] = useDraft(chatDrafts, props.sessionId);
  /** 초안을 다시 여는 자리(화면 전환·세션 전환)는 끝이다 — 커서가 없으면 참조 메뉴가 저절로 열린다(결정 D5). */
  const [cursor, setCursor] = useState(() => text.length);
  const [focused, setFocused] = useState(false);
  /**
   * Escape 로 닫은 토큰의 head. 같은 head 를 다시 입력하면 다시 연다.
   * 처음 여는 초안이 `@이름` 으로 끝나도 메뉴가 저절로 열리지 않게 그 head 로 시작한다(결정 D5).
   */
  const [dismissedHead, setDismissedHead] = useState<string | null>(() => tokenAtCursor(text, text.length)?.head ?? null);
  const [candidates, setCandidates] = useState<RefCandidate[]>([]);
  /** 검증 결과와 그 결과를 만든 본문. 본문이 바뀌면 결과는 버린다. */
  const [checked, setChecked] = useState<{ source: string; validation: RefValidation } | null>(null);
  /** 지금 보고 있는 세션. 전송 결과가 도착했을 때 그 세션의 입력만 정리한다. */
  const viewingSessionId = useRef(props.sessionId);
  const sendStatus = useSendStatus(chatSendStatus, props.sessionId);
  /** 팝업의 생성 항목을 처리하는 동안. 연타로 워크트리를 두 번 만들지 않는다. */
  const [creating, setCreating] = useState(false);
  /** 같은 렌더의 연속 클릭을 막는 잠금. `creating` 상태보다 먼저 걸린다. */
  const creatingRef = useRef(false);
  /** 지금 `candidates` 를 만든 head. `activeHead` 와 다르면 목록은 아직 이 head 의 것이 아니다. */
  const [candidateHead, setCandidateHead] = useState<string | null>(null);
  /**
   * 키보드로 옮긴 활성 후보. `key` 는 그 인덱스를 만든 목록 서명이다 — 서명이 달라지면
   * (메뉴가 열리거나 후보 목록이 바뀌면) 첫 후보가 활성이다.
   */
  const [nav, setNav] = useState<{ key: string; index: number }>({ key: '', index: 0 });
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingCursor = useRef<number | null>(null);
  const sending = sendStatus.locked;

  useEffect(() => {
    viewingSessionId.current = props.sessionId;
    // 세션을 바꾸면 그 세션의 초안을 처음 여는 것과 같다 — 커서는 끝, @ 메뉴는 닫힌 채로(결정 D5).
    const draft = props.sessionId === null ? '' : chatDrafts.get(props.sessionId);
    setCursor(draft.length);
    setDismissedHead(tokenAtCursor(draft, draft.length)?.head ?? null);
  }, [props.sessionId]);

  // 수용기준 11: 선택된 그룹의 워크트리 경로에 없는 cwd 의 세션은 외부다. ChatView 를 고치지 않고
  // 여기서 스스로 판정한다(호출부가 `external` 을 주면 그 값을 우선한다).
  const group = useSelectedGroup();
  const worktrees = useVisibleWorktrees();
  const sessions = useSessions(group === null ? null : group.id);
  const selectedSession =
    props.sessionId === null
      ? null
      : (sessions.find((session) => session.id === props.sessionId) ?? null);
  const external = props.external ?? (selectedSession !== null && isExternalSession(selectedSession, worktrees));

  const disabled = props.sessionId === null || external;
  const tokens = tokenizeRefs(text);
  const activeToken = tokenAtCursor(text, cursor);
  const activeHead = activeToken === null ? null : activeToken.head;
  const menuOpen = focused && activeToken !== null && dismissedHead !== activeToken.head;
  const menuToken = menuOpen ? activeToken : null;
  /** 확인을 누르면 만들 새 워크트리 이름. 목록이 이 head 의 것이고 같은 이름이 없을 때만 값이 있다. */
  const creatable =
    menuToken !== null && candidateHead !== null && candidateHead === menuToken.head
      ? newWorktreeName(menuToken, candidates)
      : null;

  // 후보 팝오버 — 목업은 토큰의 프로젝트·브랜치·파일을 그 자리에서 나열했다.
  useEffect(() => {
    const groupId = props.groupId;
    if (activeHead === null || groupId === null || !focused) {
      setCandidates([]);
      setCandidateHead(null);
      return;
    }
    const client = readApi();
    if (client === null) {
      setCandidates([]);
      setCandidateHead(null);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const list = await client.invoke('refs:candidates', { groupId, head: activeHead });
        if (!alive) return;
        setCandidates(list);
        // 목록이 어느 head 의 것인지 함께 남긴다 — 다른 head 의 목록으로 생성 항목을 띄우지 않는다.
        setCandidateHead(activeHead);
      } catch {
        // 후보를 못 읽으면 생성 항목도 띄우지 않는다(이미 있는지 확인할 수 없다).
        if (!alive) return;
        setCandidates([]);
        setCandidateHead(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [activeHead, props.groupId, focused]);

  // 입력 중 참조 검증. 실패한 토큰은 아래에 빨간 배지로 남긴다.
  useEffect(() => {
    const groupId = props.groupId;
    const body = text.trim();
    const live = tokenizeRefs(body);
    if (live.length === 0 || groupId === null) {
      setChecked(null);
      return;
    }
    const client = readApi();
    if (client === null) {
      setChecked(null);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const validation = await client.invoke('refs:resolve', { groupId, tokens: live });
          if (alive) setChecked({ source: body, validation });
        } catch {
          if (alive) setChecked(null);
        }
      })();
    }, VALIDATE_DELAY_MS);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [text, props.groupId]);

  // 후보를 고르면 커서를 삽입 위치 뒤로 되돌린다.
  useEffect(() => {
    const target = pendingCursor.current;
    const input = inputRef.current;
    if (target === null || input === null) return;
    pendingCursor.current = null;
    input.focus();
    input.setSelectionRange(target, target);
    setCursor(target);
  }, [text]);

  const body = text.trim();
  const liveValidation = checked !== null && checked.source === body ? checked.validation : null;
  const unresolved: RefToken[] = liveValidation !== null && !liveValidation.ok ? liveValidation.unresolved : [];

  /** 목업 `insertRef`(mock/index.html:1015-1024): 토큰 전체를 `@handle ` 로 바꾼다. */
  const replaceToken = (token: RefToken, handle: string): void => {
    const inserted = `@${handle} `;
    setText(`${text.slice(0, token.start)}${inserted}${text.slice(token.end)}`);
    pendingCursor.current = token.start + inserted.length;
    setDismissedHead(token.head);
  };

  const insertHandle = (handle: string): void => {
    if (activeToken !== null) replaceToken(activeToken, handle);
  };

  /**
   * 없는 워크트리를 만든다(SPEC-hub-orchestration 587). 팝업의 생성 항목을 눌렀을 때만 불린다.
   * repo·base 는 main 이 그룹 레코드에서 고르므로(src/main/ipc.ts `refs:create`) handle 만 보낸다.
   * 성공하면 새 handle 을 입력창에 넣고, 실패하면 돌려받은 오류 문구를 그대로 보여준다.
   */
  const createWorktree = async (token: RefToken): Promise<void> => {
    const groupId = props.groupId;
    const sessionId = props.sessionId;
    const client = readApi();
    const handle = newWorktreeName(token, candidates);
    if (groupId === null || sessionId === null || client === null || handle === null || creatingRef.current) return;
    creatingRef.current = true;
    setCreating(true);
    try {
      const result = await client.invoke('refs:create', { groupId, kind: 'worktree', handle });
      if (result.candidate === null) {
        chatSendStatus.set(sessionId, {
          ...chatSendStatus.get(sessionId),
          text: result.error ?? '워크트리를 만들지 못했습니다. 다시 시도해 주세요.',
          kind: 'err',
        });
        return;
      }
      replaceToken(token, result.candidate.handle);
      // 만들어진 이름으로 다시 입력할 때 같은 이름을 또 만들자고 하지 않는다.
      setDismissedHead(result.candidate.handle);
      chatSendStatus.set(sessionId, {
        ...chatSendStatus.get(sessionId),
        text: `워크트리 생성 — @${result.candidate.handle}`,
        kind: 'ok',
      });
    } catch {
      chatSendStatus.set(sessionId, {
        ...chatSendStatus.get(sessionId),
        text: '워크트리를 만들지 못했습니다. 다시 시도해 주세요.',
        kind: 'err',
      });
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const submit = async (): Promise<void> => {
    const sessionId = props.sessionId;
    const groupId = props.groupId;
    // 보내는 동안 더 쓴 글이 있으면 지우지 않는다 — 성공했을 때 이 원문과 비교한다(결정 D4).
    const sentDraft = text;
    if (sessionId === null || external || body === '' || sending) return;
    const client = readApi();
    if (client === null) return;
    // 같은 렌더에서 Enter 가 두 번 처리돼도 저장소의 잠금이 먼저 막는다.
    if (chatSendStatus.get(sessionId).locked) return;

    const live = tokenizeRefs(body);
    chatSendStatus.set(sessionId, { text: '보내는 중…', kind: '', locked: true });
    try {
      if (live.length > 0 && groupId !== null) {
        // 방금 읽은 검증이 이 본문의 것이면 그대로 쓰고, 아니면 전송 직전에 다시 확인한다.
        let validation: RefValidation | null =
          checked !== null && checked.source === body ? checked.validation : null;
        if (validation === null) {
          validation = await client.invoke('refs:resolve', { groupId, tokens: live });
          setChecked({ source: body, validation });
        }
        if (!validation.ok) {
          chatSendStatus.set(sessionId, {
            text: '해석하지 못한 참조가 있습니다. 참조를 확인한 뒤 전송해 주세요.',
            kind: 'err',
            locked: false,
          });
          return;
        }
      }

      let result = await client.invoke('pi:send', { sessionId, text: body });
      // 세션이 실행 중이 아니면 보내지 않고 확인한다(SPEC-graph-pi-ade §3 채팅 5항, 목업 `confirmSendIfEnded`).
      let chosen: 'deliver' | 'resume' | null = null;
      if (!result.ok && result.needsResume !== undefined) {
        const choice = await openSendEndedDialog(result.needsResume);
        if (choice === 'cancel') {
          // 취소: 입력은 두고 `보내는 중…` 만 지운다(보내지 않은 것을 오류로 말하지 않는다).
          chatSendStatus.set(sessionId, { text: '', kind: '', locked: false });
          return;
        }
        chosen = choice;
        result = await client.invoke('pi:send', { sessionId, text: body, mode: choice });
      }
      if (!result.ok) {
        const reason = result.error ?? '전송하지 못했습니다.';
        chatSendStatus.set(sessionId, {
          text: chosen === 'resume' ? `재개 실패 · ${reason}` : reason,
          kind: 'err',
          locked: false,
        });
        return;
      }
      // 보낸 세션의 초안은 보는 중이 아니어도 지운다. 보내는 중에 더 쓴 글은 두고 손대지 않는다(결정 D4).
      chatDrafts.clearIf(sessionId, sentDraft);
      if (viewingSessionId.current === sessionId) {
        if (chatDrafts.get(sessionId) === '') {
          setChecked(null);
          setDismissedHead(null);
          setCursor(0);
        }
        props.onSent();
      }
      chatSendStatus.set(sessionId, {
        // 재개 성공만 다른 문구다(목업 `sendPrompt` 와 같다). `resumed:false` 는 이미 pi 였던 터미널로 갔다.
        text: result.resumed === true ? '재개함 · 새 터미널에서 이어 갑니다' : '전달됨 · 터미널 입력 대기',
        kind: 'ok',
        locked: false,
      });
    } catch {
      chatSendStatus.set(sessionId, { text: '전송하지 못했습니다.', kind: 'err', locked: false });
    } finally {
      const current = chatSendStatus.get(sessionId);
      if (current.locked) chatSendStatus.set(sessionId, { ...current, locked: false });
    }
  };

  /** 후보 id — `aria-activedescendant` 가 가리킨다. `#ref-menu` 안에서만 쓰므로 인덱스로 유일하다. */
  const optionId = (index: number): string => `ref-menu-option-${index}`;
  /**
   * 후보 목록이 지금 토큰 head 의 것인가. 조회가 끝나기 전(이전 head 의 목록)에는 키보드 후보로 쓰지
   * 않는다 — 다른 head 의 후보를 Enter 로 입력에 넣지 않기 위해서다(`aria-activedescendant` 에서도 뺀다).
   */
  const listReady = menuToken !== null && candidateHead === menuToken.head;
  /**
   * 키보드로 고를 수 있는 항목 — 후보들 뒤에 '만들기' 항목. '일치하는 참조 없음' 안내 행은
   * 고를 수 없으므로 여기 넣지 않는다(키보드 이동에서 빠진다). `choose` 는 클릭과 같은 동작이다.
   */
  const choices: Array<{ id: string; kind: 'candidate' | 'create'; choose: () => void }> = [];
  if (listReady && menuToken !== null) {
    const token = menuToken;
    candidates.forEach((candidate, index) => {
      choices.push({
        id: optionId(index),
        kind: 'candidate',
        choose: () => {
          insertHandle(candidate.handle);
        },
      });
    });
    if (creatable !== null) {
      choices.push({
        id: optionId(candidates.length),
        kind: 'create',
        choose: () => {
          void createWorktree(token);
        },
      });
    }
  }
  /**
   * 기본 활성 항목 = 첫 '실제 후보'. '워크트리 생성' 행은 기본 후보가 아니다 —
   * 만들기 행만 있는 목록에는 활성 항목이 없다(-1, `aria-activedescendant` 없음).
   */
  const defaultChoice = choices.length > 0 && choices[0]?.kind === 'candidate' ? 0 : -1;
  /**
   * 후보 목록 서명 — 목업(`showRefMenu` 의 `refSignature`)과 같게 **옵션 목록**만 센다:
   * 후보 id(`종류:handle`)와 '만들기' 행(`creatable`). 메뉴가 다시 열리면 처음으로 돌아가지만,
   * 입력(head)만 바뀌고 목록이 같으면 활성 인덱스를 유지한다 — 입력마다 리셋하지 않는다.
   * `listReady=false`(이전 head 의 목록) 구간에는 `choices` 가 비어 `activeChoice` 가 -1 이고,
   * 새 목록이 도착해 서명이 달라질 때만 첫 후보로 돌아간다(`nav.index` 는 그 구간에 보존된다).
   */
  const listKey = `${menuOpen ? 'open' : 'closed'}|${candidates
    .map((candidate) => `${candidate.kind}:${candidate.handle}`)
    .join(',')}|${creatable ?? ''}`;
  const navIndex = nav.key === listKey ? nav.index : defaultChoice;
  const activeChoice = navIndex >= 0 && navIndex < choices.length ? navIndex : -1;
  const activeChoiceId = activeChoice >= 0 ? choices[activeChoice]?.id : undefined;
  const activeIsCreate = activeChoice >= 0 && choices[activeChoice]?.kind === 'create';

  // 활성 후보가 바뀌면 목록 안에서만 스크롤한다(`nearest` — 페이지·포커스는 건드리지 않는다).
  useEffect(() => {
    if (activeChoiceId === undefined) return;
    document.getElementById(activeChoiceId)?.scrollIntoView({ block: 'nearest' });
  }, [activeChoiceId]);

  let placeholder = '프롬프트를 입력하세요 (Enter 전송 · Shift+Enter 줄바꿈 · @로 참조)';
  if (external) placeholder = '외부 세션에는 보낼 수 없습니다';
  else if (disabled) placeholder = '세션이 없습니다 — 프롬프트를 보낼 수 없습니다';

  return (
    <form
      className={cx('composer', styles.form)}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div
        id="ref-menu"
        role="listbox"
        aria-label="참조 후보"
        {...stylex.props(styles.menu, !menuOpen && styles.menuClosed)}
      >
        {menuToken === null ? null : (
          <>
            {candidates.length === 0 && creatable === null ? (
              // 고를 수 없는 안내 행 — listbox 안에 두되 `aria-disabled` 로 표시하고 키보드 이동에서 뺐다.
              <div className={cx('ref-item', styles.item, styles.itemOff)} role="option" aria-disabled="true" id="ref-menu-empty">
                <span {...stylex.props(styles.itemTitle)}>일치하는 참조 없음</span>
                <span {...stylex.props(styles.itemDetail)}>@{menuToken.head}</span>
              </div>
            ) : null}
            {candidates.map((candidate, index) => (
              <button
                key={`${candidate.kind}:${candidate.handle}`}
                type="button"
                role="option"
                id={optionId(index)}
                aria-selected={index === activeChoice}
                tabIndex={-1}
                className={cx('ref-item', styles.item, index === activeChoice && styles.itemActive)}
                // 클릭 전에 textarea 포커스를 잃으면 메뉴가 먼저 닫힌다. mousedown 기본 동작을 막는다.
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  // 목록이 아직 이 head 의 것이 아니면(listReady=false) 클릭도 무시한다 —
                  // 키보드와 같은 규칙으로 낡은 후보를 현재 토큰에 넣지 않는다.
                  if (!listReady) return;
                  insertHandle(candidate.handle);
                }}
              >
                <span {...stylex.props(styles.itemTitle)}>
                  {candidate.label} · {KIND_LABEL[candidate.kind]}
                </span>
                <span {...stylex.props(styles.itemDetail)}>
                  @{candidate.handle}
                  {candidate.detail === '' ? '' : ` · ${candidate.detail}`}
                </span>
              </button>
            ))}
            {creatable === null ? null : (
              <button
                type="button"
                role="option"
                id={optionId(candidates.length)}
                aria-selected={activeChoice === candidates.length}
                tabIndex={-1}
                className={cx('ref-item', styles.item, activeChoice === candidates.length && styles.itemActive, creating && styles.itemOff)}
                // 만드는 중에도 ARIA 트리에서 빼지 않는다(`aria-activedescendant` 대상이므로). 실행만 막는다.
                aria-disabled={creating}
                // 후보 항목과 같은 이유로 mousedown 을 막는다 — 클릭 전에 메뉴가 닫히면 안 된다.
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  if (menuToken === null) return;
                  void createWorktree(menuToken);
                }}
              >
                <span {...stylex.props(styles.itemTitle)}>
                  {creating ? '워크트리 생성 중…' : `워크트리 생성 · 확인 (@${creatable})`}
                </span>
                <span {...stylex.props(styles.itemDetail)}>
                  {creating
                    ? '브랜치와 워크트리를 만드는 중입니다.'
                    : '이 브랜치의 워크트리가 없습니다. 확인하면 브랜치와 워크트리를 만들고 참조를 넣습니다(세션은 만들지 않습니다).'}
                </span>
              </button>
            )}
          </>
        )}
      </div>

      <textarea
        ref={inputRef}
        rows={2}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        {...stylex.props(styles.textarea)}
        // WAI-ARIA APG Combobox — 포커스는 여기 두고 활성 후보만 `aria-activedescendant` 로 가리킨다.
        role="combobox"
        aria-autocomplete="list"
        aria-controls="ref-menu"
        aria-expanded={menuOpen ? 'true' : 'false'}
        aria-activedescendant={menuOpen ? activeChoiceId : undefined}
        onChange={(event) => {
          setText(event.target.value);
          setCursor(event.target.selectionStart);
        }}
        onSelect={(event) => {
          setCursor(event.currentTarget.selectionStart);
        }}
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
        }}
        onKeyDown={(event) => {
          // 한글 조합 중(`isComposing`/keyCode 229) 판정은 `refMenuKeyAction` 이 한다 — 그래야
          // 단위 테스트가 생산 경로(조합 중 Escape·Enter 미가로채기)를 그대로 덮는다.
          const composing = event.nativeEvent.isComposing || event.keyCode === 229;
          const action = refMenuKeyAction({
            key: event.key,
            shiftKey: event.shiftKey,
            composing,
            open: menuOpen,
            activeIndex: activeChoice,
            activeIsCreate,
            count: choices.length,
          });
          if (action.type === 'move') {
            // 활성 후보만 옮기고 포커스는 입력창에 그대로 둔다.
            event.preventDefault();
            setNav({ key: listKey, index: action.index });
            return;
          }
          if (action.type === 'select') {
            const choice = choices[action.index];
            if (choice === undefined) return;
            // 만드는 중인 '만들기' 항목은 실행하지 않는다. 키는 소비한다 — Enter 기본 동작
            // (textarea 줄바꿈)이 끼어들어 입력에 `\n` 이 남으면 안 된다.
            if (choice.kind === 'create' && creating) {
              event.preventDefault();
              return;
            }
            // Enter·Tab 은 클릭과 같은 동작이다 — 메시지를 보내지 않는다.
            event.preventDefault();
            choice.choose();
            return;
          }
          if (action.type === 'close') {
            // Escape 는 메뉴만 닫는다(입력 내용·다른 팝업은 그대로).
            event.preventDefault();
            if (activeToken !== null) setDismissedHead(activeToken.head);
            return;
          }
          // 조합 중에는 여기서 끝낸다 — 판정 함수가 `none` 을 돌려줬어도 아래 기본 경로
          // (Escape 로 토큰 닫기·Enter 로 전송)를 타면 조합 취소가 메뉴를 닫거나 전송이 나간다.
          if (composing) return;
          // 메뉴가 닫혀 있어도 Escape 는 지금 토큰을 닫는다(기존 동작).
          if (event.key === 'Escape') {
            if (activeToken !== null) setDismissedHead(activeToken.head);
            return;
          }
          if (event.key !== 'Enter' || event.shiftKey) return;
          event.preventDefault();
          void submit();
        }}
      />

      {tokens.length === 0 ? null : (
        <div {...stylex.props(styles.hint)}>
          참조 미리보기{' '}
          {tokens.map((token) => (
            <span className={cx('mono', styles.refTag)} key={`ref-${token.start}-${token.raw}`}>
              @{token.raw}{' '}
            </span>
          ))}
        </div>
      )}

      {unresolved.length === 0 ? null : (
        <div {...stylex.props(styles.hint)}>
          {unresolved.map((token) => (
            <span className={cx('pill failed', styles.badge)} key={`unresolved-${token.start}-${token.raw}`}>
              <span className={cx('d', styles.badgeDot)} />@{token.raw}{' '}
            </span>
          ))}
        </div>
      )}

      {external ? <div {...stylex.props(styles.hint)}>외부 세션에는 보낼 수 없습니다</div> : null}

      <div className={cx('composer-foot', styles.foot)}>
        <span
          className={sendStatus.kind === '' ? 'status' : `status ${sendStatus.kind}`}
          style={sendStatus.kind === 'ok' ? STATUS_STYLE_OK : sendStatus.kind === 'err' ? STATUS_STYLE_ERR : STATUS_STYLE}
          data-status={sendStatus.kind}
          role="status"
        >
          {sendStatus.text}
        </span>
        <Button className="btn primary" type="submit" variant="primary" label="전송" isDisabled={disabled || body === '' || sending} />
      </div>
    </form>
  );
}
