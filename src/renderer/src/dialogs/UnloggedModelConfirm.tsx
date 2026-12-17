/**
 * 로그인되지 않은 제공자의 모델로 세션·워크트리를 시작하려 할 때 확인(목업 M9, 설계 §3-3).
 * `그래도 진행` 을 눌러야만 실제 시작이 이어진다. 바깥 클릭·Esc·취소는 시작하지 않는다.
 */
import { Button } from '@astryxdesign/core';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useRef, type ReactElement } from 'react';
import { login } from './login.stylex.ts';

export function UnloggedModelConfirm(props: {
  modelId: string;
  onCancel: () => void;
  onProceed: () => void;
}): ReactElement {
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    boxRef.current?.querySelector('button')?.focus();
  }, []);

  return (
    <div {...stylex.props(login.overlay)}>
      <div
        ref={boxRef}
        role="alertdialog"
        aria-modal="true"
        aria-label="로그인 경고"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            props.onCancel();
          }
        }}
        {...stylex.props(login.modal)}
      >
        <h4 {...stylex.props(login.modalTitle)}>로그인되지 않은 모델입니다</h4>
        <p {...stylex.props(login.modalBody)}>로그인 없이 시작하면 세션이 오류로 멈출 수 있음 — 그래도 진행</p>
        <code {...stylex.props(login.mono, login.url)}>{props.modelId}</code>
        <div {...stylex.props(login.modalFoot)}>
          <Button variant="ghost" size="sm" label="취소" onClick={props.onCancel} />
          <Button variant="primary" size="sm" label="그래도 진행" onClick={props.onProceed} />
        </div>
      </div>
    </div>
  );
}
