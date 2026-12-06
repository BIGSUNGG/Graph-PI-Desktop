/**
 * 고른 그룹의 하네스 판정이 마지막으로 만든 상태(`AppStatus`)와 달라졌는지 본다(UX-02).
 * 상태 파일이 생기거나 사라져도 질문 수가 그대로면 상태가 밀리지 않아, 배너와 닫은 배너의 기억이 판정을 따라가지 못했다.
 * 그래서 읽은 그룹이 고른 그룹이고 판정이 상태에 실린 값과 다르면 상태를 다시 밀게 한다. Orca 쪽 `pushedOrcaState` 와 같은 방식이다.
 */
import type { HarnessAvailability } from '../../shared/contract/app.ts';

export type HarnessWatch = {
  /** 상태를 만들 때 고른 그룹과 그 그룹의 판정을 기억한다. 그룹이 없으면 `groupId` 는 null 이다. */
  record(selectedGroupId: string | null, availability: HarnessAvailability): void;
  /** `groupId` 를 읽은 판정이 고른 그룹의 것이고 마지막 상태와 다르면 true. 다른 그룹의 판정은 상태에 실리지 않으므로 false. */
  changed(selectedGroupId: string | null, groupId: string, availability: HarnessAvailability): boolean;
};

export function createHarnessWatch(): HarnessWatch {
  let seen: { groupId: string | null; availability: HarnessAvailability } | null = null;
  return {
    record: (selectedGroupId, availability) => {
      seen = { groupId: selectedGroupId, availability };
    },
    changed: (selectedGroupId, groupId, availability) => {
      if (groupId !== selectedGroupId) return false;
      return seen === null || seen.groupId !== groupId || seen.availability !== availability;
    },
  };
}
