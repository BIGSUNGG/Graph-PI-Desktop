/**
 * 앱 설정 다이얼로그 — 목업 `settingsDialog`(mock/index.html `#settings-open`, scene role-models)와 같은 구조:
 * `역할별 모델` 표(봇·허브·기획자·구현자·리뷰어 × 모델·사고 수준) + 안내 문구. 결정 12.
 *
 * - 모델 목록은 `models:pi`(`pi --list-models`)로 읽는다. 처음 읽을 때는 오래 걸릴 수 있어(Electron 첫 실행 약 21초)
 *   다이얼로그를 막지 않고 `모델 목록을 읽는 중입니다…`만 보인다. 메인이 첫 성공 결과를 캐시한다.
 * - 목록을 못 읽어도 이미 저장한 모델 값은 선택지에 남겨 저장 때 지워지지 않게 한다. 실패 사유는 `role="alert"` 로 알린다.
 * - 비워 두면(`pi 기본값`·`기본값`) 그 슬롯은 null 이고 pi 가 기본 모델을 쓴다. 저장은 5칸을 통째로 보낸다.
 */
import { useEffect, useState, type ReactElement } from 'react';
import {
  ROLE_SLOTS,
  THINKING_LEVELS,
  type RoleModels,
  type RoleSlot,
  type ThinkingLevel,
} from '../../../shared/contract/index.ts';
import { useApp, useDispatch } from '../state/hooks.ts';

const ROLE_LABELS: Record<RoleSlot, string> = {
  bot: '봇',
  hub: '허브',
  planner: '기획자',
  implementer: '구현자',
  reviewer: '리뷰어',
};

type ModelList =
  | { kind: 'loading' }
  | { kind: 'ready'; ids: readonly string[] }
  | { kind: 'failed'; error: string };

/** 저장소 객체를 건드리지 않게 열 때 한 번 복사한다(draft 는 저장을 눌러야 반영된다). */
function cloneRoleModels(source: RoleModels): RoleModels {
  const out = {} as RoleModels;
  for (const slot of ROLE_SLOTS) out[slot] = { model: source[slot].model, thinking: source[slot].thinking };
  return out;
}

function toThinking(value: string): ThinkingLevel | null {
  return THINKING_LEVELS.find((level) => level === value) ?? null;
}

export function SettingsDialog({ onClose }: { onClose: () => void }): ReactElement {
  const { settings } = useApp();
  const actions = useDispatch();
  const [draft, setDraft] = useState<RoleModels>(() => cloneRoleModels(settings.roleModels));
  const [list, setList] = useState<ModelList>({ kind: 'loading' });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    const api = window.api;
    if (api === undefined) {
      setList({ kind: 'failed', error: '앱 API 를 사용할 수 없습니다' });
      return;
    }
    let alive = true;
    api
      .invoke('models:pi', undefined)
      .then((result) => {
        if (!alive) return;
        setList(result.ok ? { kind: 'ready', ids: result.models.map((model) => model.id) } : { kind: 'failed', error: result.error });
      })
      .catch(() => {
        if (alive) setList({ kind: 'failed', error: '모델 목록을 읽지 못했습니다' });
      });
    return () => {
      alive = false;
    };
  }, []);

  const ids = list.kind === 'ready' ? list.ids : [];

  const update = (slot: RoleSlot, patch: Partial<RoleModels[RoleSlot]>): void => {
    setDraft((current) => ({ ...current, [slot]: { ...current[slot], ...patch } }));
  };

  return (
    <>
      <div>
        <h2 className="card-h">역할별 모델</h2>
        <div className="role-grid">
          <span className="rg-h">역할</span>
          <span className="rg-h">모델</span>
          <span className="rg-h">사고 수준</span>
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
          <p className="move-err" role="alert">
            모델 목록을 불러오지 못했습니다: {list.error}
          </p>
        ) : null}
        <p className="hintx">비워 두면 pi 기본 모델을 씁니다. 변경은 새로 시작하는 세션부터 적용됩니다.</p>
        {saveError !== null ? (
          <p className="move-err" id="dlg-settings-save-error" role="alert">
            설정을 저장하지 못했습니다: {saveError}
          </p>
        ) : null}
      </div>

      <div className="dialog-actions">
        <button className="btn ghost" type="button" onClick={onClose}>
          취소
        </button>
        <button
          className="btn primary"
          type="button"
          disabled={saving}
          onClick={() => {
            setSaving(true);
            setSaveError(null);
            void actions.setRoleModels(draft).then((error) => {
              setSaving(false);
              if (error === null) onClose();
              else setSaveError(error);
            });
          }}
        >
          저장
        </button>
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
      <select
        id={`dlg-role-${props.slot}-model`}
        aria-label={`${props.label} 모델`}
        value={props.model ?? ''}
        onChange={(event) => {
          props.onModel(event.target.value);
        }}
      >
        <option value="">pi 기본값</option>
        {props.options.map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
      </select>
      <select
        id={`dlg-role-${props.slot}-thinking`}
        aria-label={`${props.label} 사고 수준`}
        value={props.thinking ?? ''}
        onChange={(event) => {
          props.onThinking(event.target.value);
        }}
      >
        <option value="">기본값</option>
        {THINKING_LEVELS.map((level) => (
          <option key={level} value={level}>
            {level}
          </option>
        ))}
      </select>
    </>
  );
}
