/**
 * 앱 설정 다이얼로그 — 목업 `settingsDialog`(mock/index.html `#settings-open`, scene role-models)와 같은 구조:
 * `역할별 모델` 표(봇·허브·기획자·구현자·리뷰어·지식 관리자 × 모델·사고 수준) + 안내 문구. 결정 12.
 *
 * - 모델 목록은 `usePiModels`(`models:pi`, `pi --list-models`; 새 세션·워크트리 추가 대화상자와 같은 출처)로 읽는다. 처음 읽을 때는 오래 걸릴 수 있어(Electron 첫 실행 약 21초)
 *   다이얼로그를 막지 않고 `모델 목록을 읽는 중입니다…`만 보인다. 메인이 첫 성공 결과를 캐시한다.
 * - 목록을 못 읽어도 이미 저장한 모델 값은 선택지에 남겨 저장 때 지워지지 않게 한다. 실패 사유는 `role="alert"` 로 알린다.
 * - 비워 두면(`pi 기본값`·`기본값`) 그 슬롯은 null 이고 pi 가 기본 모델을 쓴다. 저장은 5칸을 통째로 보낸다.
 */
import { Button, Selector } from '@astryxdesign/core';
import * as stylex from '@stylexjs/stylex';
import { useState, type ReactElement } from 'react';
import {
  CLOSE_ACTION_LABELS,
  ROLE_SLOTS,
  THINKING_LEVELS,
  type RoleModels,
  type RoleSlot,
  type ThinkingLevel,
} from '../../../shared/contract/index.ts';
import { useApp, useDispatch } from '../state/hooks.ts';
import { usePiModels } from './use-pi-models.ts';
import { dlg } from '../styles/dialog.stylex.ts';
import { cx } from '../styles/cx.ts';
import { LoginPanel } from './LoginPanel.tsx';
import { login } from './login.stylex.ts';
import { RoleResourcesPanel } from '../views/RoleResourcesPanel.tsx';
import { VerifyCommandsPanel } from '../views/VerifyCommandsPanel.tsx';

const ROLE_LABELS: Record<RoleSlot, string> = {
  bot: '봇',
  hub: '허브',
  planner: '기획자',
  architect: '설계자',
  implementer: '구현자',
  senior: '시니어 구현자',
  reviewer: '리뷰어',
  knowledge: '지식 관리자',
  merger: '병합자',
  querier: '질의자',
  auditor: '감사자',
};

const styles = stylex.create({
  closeRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 12,
    padding: '8px 10px',
    border: '1px solid var(--color-border)',
    borderRadius: 8,
    fontSize: 12,
  },
});

/** 저장소 객체를 건드리지 않게 열 때 한 번 복사한다(draft 는 저장을 눌러야 반영된다). */
function cloneRoleModels(source: RoleModels): RoleModels {
  const out = {} as RoleModels;
  for (const slot of ROLE_SLOTS) out[slot] = { model: source[slot].model, thinking: source[slot].thinking };
  return out;
}

function toThinking(value: string): ThinkingLevel | null {
  return THINKING_LEVELS.find((level) => level === value) ?? null;
}

export type SettingsTab = 'roles' | 'login' | 'resources' | 'verify';

export function SettingsDialog({
  onClose,
  initialTab = 'roles',
}: {
  onClose: () => void;
  initialTab?: SettingsTab;
}): ReactElement {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const { settings } = useApp();
  const actions = useDispatch();
  const [draft, setDraft] = useState<RoleModels>(() => cloneRoleModels(settings.roleModels));
  const list = usePiModels();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closeNote, setCloseNote] = useState<string | null>(null);

  const ids = list.kind === 'ready' ? list.ids : [];

  const update = (slot: RoleSlot, patch: Partial<RoleModels[RoleSlot]>): void => {
    setDraft((current) => ({ ...current, [slot]: { ...current[slot], ...patch } }));
  };

  return (
    <>
      <div role="tablist" aria-label="설정" {...stylex.props(login.tabs)}>
        <button
          type="button"
          role="tab"
          id="dlg-settings-tab-roles"
          aria-selected={tab === 'roles'}
          aria-controls="dlg-settings-panel-roles"
          onClick={() => setTab('roles')}
          {...stylex.props(login.tab, tab === 'roles' && login.tabActive)}
        >
          역할별 모델
        </button>
        <button
          type="button"
          role="tab"
          id="dlg-settings-tab-login"
          aria-selected={tab === 'login'}
          aria-controls="dlg-settings-panel-login"
          onClick={() => setTab('login')}
          {...stylex.props(login.tab, tab === 'login' && login.tabActive)}
        >
          로그인
        </button>
        <button
          type="button"
          role="tab"
          id="dlg-settings-tab-resources"
          aria-selected={tab === 'resources'}
          aria-controls="dlg-settings-panel-resources"
          onClick={() => setTab('resources')}
          {...stylex.props(login.tab, tab === 'resources' && login.tabActive)}
        >
          역할별 스킬·확장·MCP
        </button>
        <button
          type="button"
          role="tab"
          id="dlg-settings-tab-verify"
          aria-selected={tab === 'verify'}
          aria-controls="dlg-settings-panel-verify"
          onClick={() => setTab('verify')}
          {...stylex.props(login.tab, tab === 'verify' && login.tabActive)}
        >
          검증 명령
        </button>
      </div>
      {tab === 'roles' ? (
      <div role="tabpanel" id="dlg-settings-panel-roles" aria-labelledby="dlg-settings-tab-roles">
        <h2 className="card-h">역할별 모델</h2>
        <div {...stylex.props(dlg.roleGrid)}>
          <span {...stylex.props(dlg.roleHead)}>역할</span>
          <span {...stylex.props(dlg.roleHead)}>모델</span>
          <span {...stylex.props(dlg.roleHead)}>사고 수준</span>
          {ROLE_SLOTS.map((slot) => {
            const label = ROLE_LABELS[slot];
            const current = draft[slot].model;
            // 이미 저장한 값은 목록에 없거나 목록을 못 불러와도 선택지에 남긴다.
            const options = current !== null && !ids.includes(current) ? [current, ...ids] : ids;
            return (
              <RoleRow
                key={slot}
                slot={slot}
                label={label}
                model={current}
                thinking={draft[slot].thinking}
                options={options}
                onModel={(value) => {
                  update(slot, { model: value === '' ? null : value });
                }}
                onThinking={(value) => {
                  update(slot, { thinking: toThinking(value) });
                }}
              />
            );
          })}
        </div>
        {list.kind === 'loading' ? (
          <p className="hintx" id="dlg-models-loading" role="status">
            모델 목록을 읽는 중입니다…
          </p>
        ) : null}
        {list.kind === 'failed' ? (
          <p {...stylex.props(dlg.moveErr)} role="alert">
            모델 목록을 불러오지 못했습니다: {list.error}
          </p>
        ) : null}
        <p className="hintx">비워 두면 pi 기본 모델을 씁니다. 변경은 새로 시작하는 세션부터 적용됩니다.</p>
        <div {...stylex.props(styles.closeRow)} data-close-action-row="">
          <span>
            창 닫기 동작: <b>{CLOSE_ACTION_LABELS[settings.closeAction]}</b>
          </span>
          <Button
            variant="primary"
            size="sm"
            label="다시 묻기로 되돌리기"
            isDisabled={closeBusy || settings.closeAction === 'ask'}
            onClick={() => {
              setCloseBusy(true);
              setCloseError(null);
              setCloseNote(null);
              void actions.resetCloseAction().then((error) => {
                setCloseBusy(false);
                if (error === null) setCloseNote('설정을 “매번 묻기”로 되돌렸습니다.');
                else setCloseError(error);
              });
            }}
          />
        </div>
        {closeError === null ? null : (
          <p {...stylex.props(dlg.moveErr)} role="alert">
            {closeError}
          </p>
        )}
        {closeNote === null ? null : (
          <p className="hintx" role="status">
            {closeNote}
          </p>
        )}
        {saveError !== null ? (
          <p {...stylex.props(dlg.moveErr)} id="dlg-settings-save-error" role="alert">
            설정을 저장하지 못했습니다: {saveError}
          </p>
        ) : null}
      </div>
      ) : tab === 'login' ? (
        <div role="tabpanel" id="dlg-settings-panel-login" aria-labelledby="dlg-settings-tab-login">
          <LoginPanel />
        </div>
      ) : tab === 'resources' ? (
        <div role="tabpanel" id="dlg-settings-panel-resources" aria-labelledby="dlg-settings-tab-resources">
          <RoleResourcesPanel />
        </div>
      ) : (
        <div role="tabpanel" id="dlg-settings-panel-verify" aria-labelledby="dlg-settings-tab-verify">
          <VerifyCommandsPanel />
        </div>
      )}

      <div className={cx('dialog-actions', dlg.dialogActions)}>
        {tab === 'roles' ? (
          <>
            <Button variant="ghost" size="sm" label="취소" onClick={onClose} />
            <Button
              variant="primary"
              size="sm"
              label="저장"
              isDisabled={saving}
              onClick={() => {
                setSaving(true);
                setSaveError(null);
                void actions.setRoleModels(draft).then((error) => {
                  setSaving(false);
                  if (error === null) onClose();
                  else setSaveError(error);
                });
              }}
            />
          </>
        ) : (
          <Button variant="ghost" size="sm" label="닫기" onClick={onClose} />
        )}
      </div>
    </>
  );
}

function RoleRow(props: {
  slot: RoleSlot;
  label: string;
  model: string | null;
  thinking: ThinkingLevel | null;
  options: readonly string[];
  onModel: (value: string) => void;
  onThinking: (value: string) => void;
}): ReactElement {
  return (
    <>
      <span>{props.label}</span>
      <Selector
        id={`dlg-role-${props.slot}-model`}
        label={`${props.label} 모델`}
        isLabelHidden
        size="sm"
        width="100%"
        value={props.model ?? ''}
        onChange={(next) => {
          props.onModel(next ?? '');
        }}
        options={[
          { value: '', label: 'pi 기본값' },
          ...props.options.map((id) => ({ value: id, label: id })),
        ]}
      />
      <Selector
        id={`dlg-role-${props.slot}-thinking`}
        label={`${props.label} 사고 수준`}
        isLabelHidden
        size="sm"
        width="100%"
        value={props.thinking ?? ''}
        onChange={(next) => {
          props.onThinking(next ?? '');
        }}
        options={[
          { value: '', label: '기본값' },
          ...THINKING_LEVELS.map((level) => ({ value: level, label: level })),
        ]}
      />
    </>
  );
}
