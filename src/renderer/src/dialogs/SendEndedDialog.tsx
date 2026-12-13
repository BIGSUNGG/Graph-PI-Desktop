/**
 * 세션이 실행 중이 아닐 때의 전송 확인(SPEC-graph-pi-ade §3 채팅 5항, 목업 `confirmSendIfEnded`).
 *
 * 끝난 세션에 글을 그대로 보내면 pi 입력창이 아니라 셸에 들어가 셸 명령으로 실행된다. 그래서 보내지 않고
 * 세 가지 중 하나를 고르게 한다: 취소 · 터미널에 그대로 보내기(`canDeliver`) · 재개하고 보내기(`canResume`).
 * 제목(`세션이 실행 중이 아닙니다`)은 DialogHost 의 다이얼로그 틀이 그린다.
 */
import { Button } from '@astryxdesign/core';
import type { ReactElement } from 'react';
import type { SendNeedsResume } from '../../../shared/contract/index.ts';
import { atoms } from '../styles/atoms.stylex.ts';
import { cx } from '../styles/cx.ts';
import { dlg } from '../styles/dialog.stylex.ts';
import * as stylex from '@stylexjs/stylex';

/** 사용자가 고른 방식. 배경 클릭·Esc 는 `cancel` 이다. */
export type SendEndedChoice = 'cancel' | 'deliver' | 'resume';

export function SendEndedDialog(props: {
  needs: SendNeedsResume;
  onChoice: (choice: SendEndedChoice) => void;
}): ReactElement {
  const { canDeliver, canResume } = props.needs;
  return (
    <>
      <div className={cx('dlg-body', dlg.body)}>
        <p {...stylex.props(dlg.text)}>
          {canResume
            ? '이 세션의 pi가 종료된 것으로 보입니다. 새 터미널에서 세션을 재개한 뒤 메시지를 보낼까요?'
            : '이 세션은 앱에서 재개할 수 없습니다. 터미널에서 직접 이어 주세요.'}
        </p>
        {canDeliver ? (
          <p className={cx('muted', atoms.muted, dlg.text)}>
            pi가 아직 켜져 있다면 &lsquo;터미널에 그대로 보내기&rsquo;를 선택하세요. 꺼져 있으면 글이 셸 명령으로 실행될 수 있습니다.
          </p>
        ) : null}
      </div>

      <div className={cx('dlg-actions', dlg.actions)}>
        {/* 재개가 불가능할 때만 `취소` 가 첫 포커스다(DialogHost 의 focusInitial — DOM 순서에 기대지 않는다). */}
        <Button
          variant="ghost"
          size="sm"
          label="취소"
          className="btn ghost"
          data-initial-focus={canResume ? undefined : ''}
          onClick={() => props.onChoice('cancel')}
        />
        {canDeliver ? (
          <Button
            variant="ghost"
            size="sm"
            label="터미널에 그대로 보내기"
            className="btn ghost"
            onClick={() => props.onChoice('deliver')}
          />
        ) : null}
        {canResume ? (
          <Button
            variant="primary"
            size="sm"
            label="재개하고 보내기"
            className="btn primary"
            data-initial-focus=""
            onClick={() => props.onChoice('resume')}
          />
        ) : null}
      </div>
    </>
  );
}
