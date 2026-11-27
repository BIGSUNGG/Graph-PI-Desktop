/**
 * 새 그룹 다이얼로그 — 목업 `mock/index.html:2345-2390` 구조 그대로:
 * 좌측 카드(프리셋 → 그룹 정보: 이름, [부모 저장소·모델] 2열, 첫 프롬프트, 허브 안내),
 * 우측 패널(미리보기 dl.kv). 부모 저장소와 모델은 클릭하면 목록이 열리고 타이핑으로 걸러지는 ComboSelect 다.
 * 프리셋 3분기가 첫 프롬프트를 결정한다: Feature·Loop 는 필수, Manual 은 비워도 된다.
 */
import { useEffect, useState, type ReactElement } from 'react';
import { PRESET_KINDS, PRESETS, type PresetKind, type SelectOption } from '../../../shared/contract/index.ts';
import { useApp } from '../state/hooks.ts';
import { ComboSelect } from './ComboSelect.tsx';

export function GroupCreateDialog({ onClose }: { onClose: () => void }): ReactElement {
  const { orca } = useApp();
  const [name, setName] = useState('');
  const [parentRepo, setParentRepo] = useState(orca.projects[0]?.path ?? '');
  const [preset, setPreset] = useState<PresetKind>('feature');
  const [firstPrompt, setFirstPrompt] = useState('');
  const [model, setModel] = useState('');
  const [models, setModels] = useState<SelectOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 모델 목록은 Pi 설정에서 읽는다(고정 상수 아님). 실패하면 빈 목록 그대로 둔다.
  useEffect(() => {
    const api = window.api;
    if (api === undefined) return;
    void api.invoke('models:list', undefined).then((options) => {
      setModels(options);
    });
  }, []);

  const meta = PRESETS.find((item) => item.id === preset);
  // Feature·Loop 는 프리셋 지시가 들어간 첫 프롬프트가 필수이고 Manual 만 비워도 된다
  // (SPEC-hub-orchestration 완료 조건, 목업 mock/index.html:2425-2530).
  const promptRequired = preset !== 'manual';
  const promptMissing = promptRequired && firstPrompt.trim() === '';

  const repoOptions: SelectOption[] = orca.projects.map((project) => ({
    value: project.path,
    label: `${project.displayName} · ${project.path}`,
  }));

  const submit = async (): Promise<void> => {
    if (name.trim() === '') {
      setError('그룹 이름을 입력하세요');
      return;
    }
    if (promptMissing) {
      setError('이 프리셋은 첫 프롬프트가 필요합니다');
      return;
    }
    const api = window.api;
    if (api === undefined) {
      setError('앱 API 를 사용할 수 없습니다');
      return;
    }
    setBusy(true);
    const result = await api.invoke('group:create', {
      name: name.trim(),
      note: '',
      parentRepo,
      preset,
      firstPrompt: firstPrompt.trim(),
      model: model === '' ? null : model,
    });
    setBusy(false);
    if (result.ok) onClose();
    else setError(result.error ?? '그룹을 만들지 못했습니다');
  };

  return (
    <>
      <div className="wizard">
        <section className="card">
          <h2>프리셋</h2>
          <div className="preset-grid">
            {PRESET_KINDS.map((kind) => {
              const item = PRESETS.find((candidate) => candidate.id === kind);
              const on = kind === preset;
              return (
                <button
                  key={kind}
                  type="button"
                  // a11y: 버튼 요소에 role="radio" 를 던지는 대신 토글 버튼(aria-pressed)으로 표시한다.
                  // 시각·동작은 그대로고, 프리셋은 하나만 선택된다.
                  aria-pressed={on}
                  className={on ? 'preset is-active' : 'preset'}
                  onClick={() => {
                    setPreset(kind);
                  }}
                >
                  <span className="p-name">{item?.name ?? kind}</span>
                  <span className="p-desc">{item?.desc ?? ''}</span>
                  {item?.required === true ? <span className="preset-required">필수 프롬프트</span> : <span className="p-tag">선택</span>}
                </button>
              );
            })}
          </div>

          <h2>그룹 정보</h2>
          <div className="form">
            <div className="field">
              <label className="lbl" htmlFor="dlg-gname">
                그룹 이름
              </label>
              <input
                id="dlg-gname"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                }}
                placeholder="예: 결제 리팩터링"
              />
            </div>

            <div className="grid2">
              <div className="field">
                {/* ComboSelect 의 버튼이 aria-label 로 이름을 갖는다(라벨을 잘못 연결하는 대신 span). */}
                <span className="lbl">부모 저장소</span>
                <ComboSelect
                  label="부모 저장소"
                  value={parentRepo}
                  options={repoOptions}
                  placeholder="저장소 선택"
                  onChange={(next) => {
                    setParentRepo(next);
                  }}
                />
              </div>
              <div className="field">
                <span className="lbl">모델</span>
                <ComboSelect
                  label="모델"
                  value={model}
                  options={models}
                  placeholder={models.length === 0 ? '모델 목록 없음' : '기본 모델'}
                  emptyLabel="기본 모델"
                  onChange={(next) => {
                    setModel(next);
                  }}
                />
              </div>
            </div>

            <div className="field">
              <label className="lbl" htmlFor="dlg-gprompt">
                첫 프롬프트{promptRequired ? ' (필수)' : ' (선택)'}
              </label>
              <textarea
                id="dlg-gprompt"
                value={firstPrompt}
                onChange={(event) => {
                  setFirstPrompt(event.target.value);
                }}
                placeholder={meta?.placeholder ?? ''}
                rows={4}
              />
            </div>

            <div className="notice">
              <span className="pill idle">
                <span className="d" />
                hub
              </span>
              <span>허브 세션을 시작합니다. 워크트리는 보드에서 추가합니다. 허브는 그룹 최상위 폴더에서 시작합니다.</span>
            </div>

            {promptMissing ? <p className="hint">첫 프롬프트를 입력해야 그룹을 만들 수 있습니다.</p> : null}
            {error === null ? null : (
              <div className="hint error" role="alert">
                {error}
              </div>
            )}
          </div>
        </section>

        <aside className="panel">
          <h2>미리보기</h2>
          <dl className="kv">
            <dt>프리셋</dt>
            <dd>{meta?.name ?? preset}</dd>
            <dt>이름</dt>
            <dd>{name.trim() === '' ? <span className="muted">아직 없음</span> : name.trim()}</dd>
            <dt>시작 상태</dt>
            <dd>허브 세션</dd>
            <dt>워크트리</dt>
            <dd>0개</dd>
          </dl>
          <p className="hintx">Feature/Loop는 첫 프롬프트가 필수입니다. Manual은 비워도 됩니다.</p>
        </aside>
      </div>

      <div className="dialog-actions">
        <button className="btn ghost" type="button" onClick={onClose} disabled={busy}>
          취소
        </button>
        <button
          className="btn primary"
          type="button"
          onClick={() => {
            void submit();
          }}
          disabled={busy || promptMissing}
          title={promptMissing ? '첫 프롬프트를 입력해야 그룹을 만들 수 있습니다.' : undefined}
        >
          {busy ? '만드는 중…' : '그룹 만들기'}
        </button>
      </div>
    </>
  );
}
