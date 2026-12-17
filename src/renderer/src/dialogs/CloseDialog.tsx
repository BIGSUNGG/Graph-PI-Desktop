/**
 * 창 닫기 대화상자 — 목업 M12(닫기·트레이). 창을 닫을 때 설정이 `매번 묻기`면 뜬다.
 * 고른 동작은 main 이 처리하고, `다시 묻지 않기`면 설정(`closeAction`)에 저장한다.
 * 체크박스는 첫 포커스가 아니어야 하므로 `취소` 에 `data-initial-focus` 를 둔다.
 */
import { Button } from '@astryxdesign/core';
import * as stylex from '@stylexjs/stylex';
import { useState, type ReactElement } from 'react';
import type { CloseAction } from '../../../shared/contract/index.ts';
import { invokeApi, REQUEST_FAILED_MESSAGE } from './invoke.ts';
import { dlg } from '../styles/dialog.stylex.ts';
import { cx } from '../styles/cx.ts';

const styles = stylex.create({
  check: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12,
    color: 'var(--color-text-primary)',
  },
});

export function CloseDialog({ onClose }: { onClose: () => void }): ReactElement {
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choose = async (action: Exclude<CloseAction, 'ask'>): Promise<void> => {
    setBusy(true);
    setError(null);
    const result = await invokeApi('app:close-choice', { action, remember });
    if (result === null) {
      setBusy(false);
      setError(REQUEST_FAILED_MESSAGE);
      return;
    }
    if (!result.ok) {
      setBusy(false);
      setError(result.error);
      return;
    }
    onClose();
  };

  return (
    <>
      <div className={cx('dlg-body', dlg.body)}>
        <p {...stylex.props(dlg.text)}>트레이로 숨기면 실행 중인 세션이 백그라운드에서 계속됩니다.</p>
        <label {...stylex.props(styles.check)}>
          <input type="checkbox" checked={remember} disabled={busy} onChange={(event) => setRemember(event.target.checked)} />
          다시 묻지 않기
        </label>
        <p {...stylex.props(dlg.hintx)}>다시 묻지 않기를 고르면 설정에 저장되고, 설정에서 다시 묻도록 되돌릴 수 있습니다.</p>
        {error === null ? null : (
          <p {...stylex.props(dlg.moveErr)} role="alert">
            {error}
          </p>
        )}
      </div>
      <div className={cx('dlg-actions', dlg.actions)}>
        <Button variant="ghost" size="sm" label="취소" className="btn ghost" data-initial-focus="" isDisabled={busy} onClick={onClose} />
        <Button
          variant="destructive"
          size="sm"
          label="종료"
          className="btn ghost"
          isDisabled={busy}
          onClick={() => {
            void choose('quit');
          }}
        />
        <Button
          variant="primary"
          size="sm"
          label="트레이로 숨기기"
          className="btn primary"
          isDisabled={busy}
          onClick={() => {
            void choose('tray');
          }}
        />
      </div>
    </>
  );
}
