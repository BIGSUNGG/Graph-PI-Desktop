/**
 * 역할별 스킬·확장·MCP 허용 목록(목업 M10). 고정 리소스는 항상 켜져 있고 끌 수 없다.
 * 변경은 저장 뒤 새로 시작하는 세션부터 적용된다.
 */
import { Button } from '@astryxdesign/core';
import * as stylex from '@stylexjs/stylex';
import { useEffect, useState, type ReactElement } from 'react';
import { ROLE_SLOTS, type RoleSlot } from '../../../shared/contract/bots.ts';
import {
  ROLE_RESOURCE_CATEGORIES,
  ROLE_RESOURCES_CHANNELS,
  type RoleResourceCategory,
  type RoleResourceList,
  type RoleResources,
  type RoleResourcesSaveResult,
  type RoleResourcesSnapshot,
} from '../../../shared/contract/harness.ts';
import { roleResourcesStyles as s } from './role-resources.stylex.ts';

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

const CATEGORY_LABELS: Record<RoleResourceCategory, string> = {
  skills: '스킬',
  extensions: '확장',
  mcp: 'MCP',
};

type RoleResourcesBridge = {
  invoke(channel: string, request?: unknown): Promise<unknown>;
};

function bridge(): RoleResourcesBridge | null {
  // SAFETY: preload exposes window.api with invoke(channel, request); only the two role-resource channels are used here.
  const candidate = (window as unknown as { api?: RoleResourcesBridge }).api;
  return candidate ?? null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function emptyList(): RoleResourceList {
  return { skills: [], extensions: [], mcp: [] };
}

function cloneResources(source: RoleResources): RoleResources {
  const out = {} as RoleResources;
  for (const role of ROLE_SLOTS) {
    const list = source[role] ?? emptyList();
    out[role] = { skills: [...list.skills], extensions: [...list.extensions], mcp: [...list.mcp] };
  }
  return out;
}

export function RoleResourcesPanel(): ReactElement {
  const [snapshot, setSnapshot] = useState<RoleResourcesSnapshot | null>(null);
  const [draft, setDraft] = useState<RoleResources | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const api = bridge();
    if (api === null) {
      setLoadError('앱 연결을 찾지 못했습니다.');
      return;
    }
    let live = true;
    void api
      .invoke(ROLE_RESOURCES_CHANNELS.get)
      .then((raw) => {
        if (!live) return;
        const next = raw as RoleResourcesSnapshot;
        setSnapshot(next);
        setDraft(cloneResources(next.roles));
      })
      .catch((error: unknown) => {
        if (live) setLoadError(errorText(error));
      });
    return () => {
      live = false;
    };
  }, []);

  const toggle = (role: RoleSlot, category: RoleResourceCategory, name: string, checked: boolean) => {
    setSaveError(null);
    setSaved(false);
    setDraft((current) => {
      if (current === null) return current;
      const list = current[role][category];
      const next = checked ? [...new Set([...list, name])] : list.filter((item) => item !== name);
      return { ...current, [role]: { ...current[role], [category]: next } };
    });
  };

  const save = () => {
    const api = bridge();
    if (api === null || draft === null) {
      setSaveError('앱 연결을 찾지 못했습니다.');
      return;
    }
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    void api
      .invoke(ROLE_RESOURCES_CHANNELS.set, { roles: draft })
      .then((raw) => {
        const result = raw as RoleResourcesSaveResult;
        if (!result.ok) {
          setSaveError(result.error);
          return;
        }
        const roles = cloneResources(result.roles);
        setDraft(roles);
        setSnapshot((current) => (current === null ? current : { ...current, roles }));
        setSaved(true);
      })
      .catch((error: unknown) => {
        setSaveError(errorText(error));
      })
      .finally(() => {
        setSaving(false);
      });
  };

  if (loadError !== null) {
    return (
      <p {...stylex.props(s.error)} role="alert">
        역할별 리소스 설정을 불러오지 못했습니다: {loadError}
      </p>
    );
  }
  if (snapshot === null || draft === null) {
    return (
      <p {...stylex.props(s.status)} role="status">
        역할별 리소스 설정을 읽는 중입니다…
      </p>
    );
  }

  return (
    <div {...stylex.props(s.panel)} data-panel="role-resources">
      <div {...stylex.props(s.note)} role="note">
        변경은 다음 세션부터 적용됩니다. 실행 중인 세션에는 적용되지 않습니다.
      </div>
      <div {...stylex.props(s.description)}>
        역할을 골라 허용할 스킬·확장·MCP를 켜고 끕니다. 기본값은 모두 꺼짐입니다.
      </div>
      {snapshot.warnings.length > 0 && (
        <p {...stylex.props(s.error)} role="alert">
          MCP 설정을 일부 읽지 못했습니다: {snapshot.warnings.join(' / ')}
        </p>
      )}
      <table {...stylex.props(s.table)} aria-label="역할별 스킬·확장·MCP">
        <thead>
          <tr>
            <th {...stylex.props(s.cell)}>역할</th>
            {ROLE_RESOURCE_CATEGORIES.map((category) => (
              <th key={category} {...stylex.props(s.cell)}>
                {CATEGORY_LABELS[category]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROLE_SLOTS.map((role) => (
            <tr key={role}>
              <th scope="row" {...stylex.props(s.cell, s.roleCell)}>
                {ROLE_LABELS[role]}
              </th>
              {ROLE_RESOURCE_CATEGORIES.map((category) => {
                const fixed = snapshot.fixed[role]?.[category] ?? [];
                const fixedSet = new Set(fixed);
                const installed = (snapshot.installed[category] ?? []).filter((name) => !fixedSet.has(name));
                return (
                  <td key={category} {...stylex.props(s.cell)}>
                    <div {...stylex.props(s.checkList)}>
                      {fixed.map((name) => (
                        <label key={`fixed-${name}`} {...stylex.props(s.check, s.fixedCheck)}>
                          <input type="checkbox" checked disabled />
                          <span>{name}</span>
                          <span {...stylex.props(s.fixedTag)}>역할 고정(끌 수 없음)</span>
                        </label>
                      ))}
                      {installed.map((name) => (
                        <label key={name} {...stylex.props(s.check)}>
                          <input
                            type="checkbox"
                            checked={draft[role][category].includes(name)}
                            aria-label={`${ROLE_LABELS[role]} ${CATEGORY_LABELS[category]} ${name}`}
                            onChange={(event) => toggle(role, category, name, event.target.checked)}
                          />
                          <span>{name}</span>
                        </label>
                      ))}
                      {fixed.length === 0 && installed.length === 0 && (
                        <span {...stylex.props(s.empty)}>설치된 항목 없음</span>
                      )}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {saveError !== null && (
        <p {...stylex.props(s.error)} role="alert">
          저장하지 못했습니다: {saveError}
        </p>
      )}
      {saved && (
        <p {...stylex.props(s.status)} role="status">
          저장했습니다. 다음 세션부터 적용됩니다.
        </p>
      )}
      <div {...stylex.props(s.actions)}>
        <Button variant="primary" size="sm" label="저장" isDisabled={saving} onClick={save} />
      </div>
    </div>
  );
}
