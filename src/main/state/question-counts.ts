/**
 * 답을 기다리는 질문 수(AI-04). 사이드바 그룹·프로젝트 머리와 Bots 탭 수가 같은 값을 읽도록 main 이 한 번 계산해 `AppStatus` 에 싣는다.
 *
 * - 그룹 수 = 그 그룹 상태 파일의 `pending` 질문 중 화면이 그릴 수 있는 것(스키마 버전이 맞는 스냅샷). 프로젝트 수 = 프로젝트 범위 질문(봇의 `ask`) + 소속 그룹 수의 합(Bots 방의 `pendingQuestions` 와 같은 정의).
 * - 상태 파일은 앱 밖(허브·봇 CLI)에서 자란다. 호출부가 스냅샷을 읽을 때마다 `setGroup`·`setProject` 로 알리고, 값이 바뀐 때만 true 가 돌아와 상태를 다시 밀게 한다.
 * - 읽기는 비동기라 두 읽기가 뒤바뀌어 끝날 수 있다. 읽기를 시작하기 전에 `beginGroup`·`beginProject` 로 순번을 받아 같이 넘기면, 이미 더 늦게 시작한 읽기가 반영됐을 때 옛 읽기의 결과는 버린다.
 * - 합계는 지금 있는 그룹·프로젝트로만 만든다. 그룹을 옮기면 합이 새 프로젝트로 따라가고, 지운 그룹은 빠진다.
 * - 삭제 중이거나 삭제에 실패한 프로젝트(`deleting !== null`)는 그 프로젝트와 소속 그룹의 수를 싣지 않는다. 저장한 수는 그대로 두어 삭제가 취소되면 다시 보인다.
 */
import type { PendingQuestionCounts } from '../../shared/contract/app.ts';
import type { HarnessSnapshot, QuestionRecord } from '../../shared/contract/harness.ts';

/** `pending` 질문 수. Bots 방(`bots/room.ts`)과 같은 정의라 한 곳에 둔다. */
export function countPending(questions: readonly Pick<QuestionRecord, 'status'>[]): number {
  return questions.filter((question) => question.status === 'pending').length;
}

/**
 * 화면이 그릴 수 있는 질문. 렌더러 `pendingQuestionsOf` 와 같은 문턱(`availability === 'ok'`)을 한 곳에 둔다.
 * 스키마 버전이 앱과 다른 상태 파일의 질문은 카드가 없으므로 수·방 줄에도 넣지 않는다. `missing` 은 질문이 없다.
 */
export function visibleQuestions<Question>(
  snapshot: { availability: HarnessSnapshot['availability']; questions: readonly Question[] },
): readonly Question[] {
  return snapshot.availability === 'ok' ? snapshot.questions : [];
}

type QuestionCountGroup = { id: string; projectId: string | null };
/** `deleting` 이 null 이 아니면 그 프로젝트와 소속 그룹의 수를 싣지 않는다. 판정을 입력에서 받아 저장한 수는 건드리지 않는다. */
type QuestionCountProject = { id: string; deleting: unknown };

export type QuestionCounts = {
  /** 그룹 상태 파일을 읽기 시작할 때 받는 순번. 나중에 시작한 읽기일수록 크다. */
  beginGroup(groupId: string): number;
  /** 프로젝트 상태 파일을 읽기 시작할 때 받는 순번. */
  beginProject(projectId: string): number;
  /**
   * 그룹 상태 파일의 질문을 알린다. 그 그룹의 수가 바뀌었으면 true.
   * `ticket`(`beginGroup` 의 순번)을 주면 더 늦게 시작한 읽기가 이미 반영됐을 때 무시한다(false). 안 주면 지금 시작한 읽기로 본다.
   */
  setGroup(groupId: string, questions: readonly Pick<QuestionRecord, 'status'>[], ticket?: number): boolean;
  /** 프로젝트 상태 파일(봇의 질문)을 알린다. 그 프로젝트의 수가 바뀌었으면 true. `ticket` 규칙은 `setGroup` 과 같다. */
  setProject(projectId: string, questions: readonly Pick<QuestionRecord, 'status'>[], ticket?: number): boolean;
  /** 지금 있는 그룹·프로젝트의 수. 0 인 항목과 삭제 중·삭제 실패 프로젝트(`deleting !== null`)의 항목은 싣지 않는다(없으면 0). */
  snapshot(groups: readonly QuestionCountGroup[], projects: readonly QuestionCountProject[]): PendingQuestionCounts;
};

export function createQuestionCounts(): QuestionCounts {
  const ofGroup = new Map<string, number>();
  const ofProject = new Map<string, number>();
  // 읽기 순번: 키마다 마지막으로 나눠 준 순번과, 마지막으로 반영한 순번.
  const issued = new Map<string, number>();
  const applied = new Map<string, number>();
  const begin = (kind: string, id: string): number => {
    const key = `${kind}:${id}`;
    const ticket = (issued.get(key) ?? 0) + 1;
    issued.set(key, ticket);
    return ticket;
  };
  const update = (kind: string, counts: Map<string, number>, id: string, questions: readonly Pick<QuestionRecord, 'status'>[], given: number | undefined): boolean => {
    const key = `${kind}:${id}`;
    const ticket = given ?? begin(kind, id);
    if (ticket <= (applied.get(key) ?? 0)) return false;
    applied.set(key, ticket);
    const next = countPending(questions);
    const changed = (counts.get(id) ?? 0) !== next;
    counts.set(id, next);
    return changed;
  };
  return {
    beginGroup: (groupId) => begin('group', groupId),
    beginProject: (projectId) => begin('project', projectId),
    setGroup: (groupId, questions, ticket) => update('group', ofGroup, groupId, questions, ticket),
    setProject: (projectId, questions, ticket) => update('project', ofProject, projectId, questions, ticket),
    snapshot(groups, projects) {
      const byGroup: Record<string, number> = {};
      const byProject: Record<string, number> = {};
      // 삭제 중·삭제 실패 프로젝트는 내보낼 때만 뺀다. 저장한 수는 남겨 삭제가 취소되면(deleting → null) 다시 보이게 한다.
      const deleting = new Set(projects.filter((project) => project.deleting !== null).map((project) => project.id));
      for (const project of projects) {
        if (deleting.has(project.id)) continue;
        const own = ofProject.get(project.id) ?? 0;
        if (own > 0) byProject[project.id] = own;
      }
      for (const group of groups) {
        if (group.projectId !== null && deleting.has(group.projectId)) continue;
        const count = ofGroup.get(group.id) ?? 0;
        if (count === 0) continue;
        byGroup[group.id] = count;
        if (group.projectId !== null && projects.some((project) => project.id === group.projectId)) {
          byProject[group.projectId] = (byProject[group.projectId] ?? 0) + count;
        }
      }
      return { byGroup, byProject };
    },
  };
}
