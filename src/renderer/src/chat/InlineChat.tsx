/**
 * 인스펙터 인라인 대화(수용기준 9). 보드에서 세션을 고른 뒤 화면을 옮기지 않고
 * 그 세션 터미널로 프롬프트를 보낸다. 전송 경로는 채팅 화면과 같은 `pi:send` 다.
 *
 * 외부 세션(그룹 워크트리 밖 cwd)은 보낼 수 없다 — 채팅 화면과 같은 규칙을 따른다.
 */
import { Button } from '@astryxdesign/core';
import { borderVars, colorVars, radiusVars, textSizeVars } from '@astryxdesign/core/theme/tokens.stylex';
import * as stylex from '@stylexjs/stylex';
import { useState, type ReactElement } from 'react';
import type { PiSession, WorktreeView } from '../../../shared/contract/index.ts';
import { isExternalSession } from '../state/selectors.ts';
import { useDispatch } from '../state/hooks.ts';
import { cx } from '../styles/cx.ts';
import { readApi } from './MessageStream.tsx';
import { openSendEndedDialog } from '../dialogs/DialogHost.tsx';
import { chatDrafts, useDraft } from './drafts.ts';

/** 목업 `.insp-chat`·`.insp-chat-input`·`.insp-chat .warn` (목업 규칙) 의 모양. */
const styles = stylex.create({
  row: {
    display: 'flex',
    marginTop: '16px',
    paddingTop: '12px',
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: colorVars['--color-border'],
    gap: '6px',
    alignItems: 'flex-end',
    paddingInline: '12px',
    paddingBottom: '10px',
  },
  input: {
    flex: 1,
    minHeight: '40px',
    maxHeight: '96px',
    resize: 'vertical',
    boxSizing: 'border-box',
    paddingBlock: '6px',
    paddingInline: '8px',
    borderWidth: borderVars['--border-width'],
    borderStyle: 'solid',
    borderColor: colorVars['--color-border-control'],
    borderRadius: radiusVars['--radius-element'],
    backgroundColor: colorVars['--color-background-muted'],
    color: colorVars['--color-text-primary'],
    font: 'inherit',
    fontSize: textSizeVars['--font-size-sm'],
  },
  warn: { width: '100%', fontSize: '10.5px', color: colorVars['--color-text-error'] },
  boardRow: { marginTop: 0, paddingTop: 0, paddingBottom: 8, borderTopWidth: 0 },
});

export type InlineChatProps = {
  session: PiSession;
  /** 보드 아래 한 줄에 붙는 변형(위 테두리·여백 없음). */
  variant?: 'panel' | 'board';
  /** 그룹 워크트리 목록(외부 세션 판정에 쓴다). */
  worktrees: readonly WorktreeView[];
};

export function InlineChat(props: InlineChatProps): ReactElement {
  const actions = useDispatch();
  const board = props.variant === 'board';
  const [text, setText] = useDraft(chatDrafts, props.session.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const external = isExternalSession(props.session, props.worktrees);

  const send = async (): Promise<void> => {
    const body = text.trim();
    // 보내는 동안 더 쓴 글이 있으면 지우지 않는다 — 성공했을 때 이 원문과 비교한다(결정 D4).
    const sentDraft = text;
    const client = readApi();
    if (body === '' || client === null || external) return;

    setBusy(true);
    setError(null);
    let result = await client.invoke('pi:send', { sessionId: props.session.id, text: body });
    // 세션이 실행 중이 아니면 보내지 않고 확인한다(SPEC-graph-pi-ade §3 채팅 5항) — 채팅 화면과 같은 규칙이다.
    let chosen: 'deliver' | 'resume' | null = null;
    if (!result.ok && result.needsResume !== undefined) {
      const choice = await openSendEndedDialog(result.needsResume);
      setBusy(false);
      if (choice === 'cancel') {
        // 취소는 오류가 아니다 — 입력을 그대로 두고 아무 문구도 남기지 않는다.
        setError(null);
        return;
      }
      setBusy(true);
      chosen = choice;
      result = await client.invoke('pi:send', { sessionId: props.session.id, text: body, mode: choice });
    }
    setBusy(false);
    if (!result.ok) {
      const reason = result.error ?? '전송하지 못했습니다.';
      setError(chosen === 'resume' ? `재개 실패 · ${reason}` : reason);
      return;
    }
    // 채팅 입력창과 같은 초안을 쓰므로, 보는 사람이 없어도 이 세션의 초안을 지운다(결정 D4).
    chatDrafts.clearIf(props.session.id, sentDraft);
  };

  return (
    <div className={cx('insp-chat', styles.row, board && styles.boardRow)} data-session={props.session.id}>
      <textarea
        className={cx('insp-chat-input', styles.input)}
        rows={2}
        value={text}
        placeholder={external ? '외부 세션에는 보낼 수 없습니다.' : '이 세션에 바로 보내기'}
        disabled={external || busy}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          // Enter 전송, Shift+Enter 줄바꿈 — 채팅 화면과 같다.
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <Button
        className="btn primary small"
        type="button"
        variant="primary"
        size="sm"
        label={busy ? '보내는 중…' : '보내기'}
        isDisabled={external || busy || text.trim() === ''}
        onClick={() => void send()}
      />
      <Button
        label="터미널로 보기"
        size="sm"
        isDisabled={external}
        onClick={() => {
          actions.viewTerminal(props.session.id);
        }}
      />
      {error === null ? null : (
        <div className={cx('warn', styles.warn)} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
