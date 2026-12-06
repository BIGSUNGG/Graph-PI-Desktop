/**
 * 답을 기다리는 질문 수(AI-04). 사이드바 그룹·프로젝트 머리와 Bots 탭 수가 같은 값을 읽도록 main 이 한 번 계산해 `AppStatus` 에 싣는다.
 *
 * - 그룹 수 = 그 그룹 상태 파일의 `pending` 질문. 프로젝트 수 = 프로젝트 범위 질문(봇의 `ask`) + 소속 그룹 수의 합(Bots 방의 `pendingQuestions` 와 같은 정의).
 * - 상태 파일은 앱 밖(허브·봇 CLI)에서 자란다. 호출부가 스냅샷을 읽을 때마다 `setGroup`·`setProject` 로 알리고, 값이 바뀐 때만 true 가 돌아와 상태를 다시 밀게 한다.
 * - 합계는 지금 있는 그룹·프로젝트로만 만든다. 그룹을 옮기면 합이 새 프로젝트로 따라가고, 지운 그룹은 빠진다.
 */
import type { PendingQuestionCounts } from '../../shared/contract/app.ts';
import type { QuestionRecord } from '../../shared/contract/harness.ts';

/** `pending` 질문 수. Bots 방(`bots/room.ts`)과 같은 정의라 한 곳에 둔다. */
export function countPending(questions: readonly Pick<QuestionRecord, 'status'>[]): number {
  return questions.filter((question) => question.status === 'pending').length;
}

type QuestionCountGroup = { id: string; projectId: string | null };
type QuestionCountProject = { id: string };

export type QuestionCounts = {
  /** 그룹 상태 파일의 질문을 알린다. 그 그룹의 수가 바뀌었으면 true. */
  setGroup(groupId: string, questions: readonly Pick<QuestionRecord, 'status'>[]): boolean;
  /** 프로젝트 상태 파일(봇의 질문)을 알린다. 그 프로젝트의 수가 바뀌었으면 true. */
  setProject(projectId: string, questions: readonly Pick<QuestionRecord, 'status'>[]): boolean;
  /** 지금 있는 그룹·프로젝트의 수. 0 인 항목은 싣지 않는다(없으면 0). */
  snapshot(groups: readonly QuestionCountGroup[], projects: readonly QuestionCountProject[]): PendingQuestionCounts;
};

export function createQuestionCounts(): QuestionCounts {
  const ofGroup = new Map<string, number>();
  const ofProject = new Map<string, number>();
  const update = (counts: Map<string, number>, id: string, next: number): boolean => {
    const changed = (counts.get(id) ?? 0) !== next;
    counts.set(id, next);
    return changed;
  };
  return {
    setGroup: (groupId, questions) => update(ofGroup, groupId, countPending(questions)),
    setProject: (projectId, questions) => update(ofProject, projectId, countPending(questions)),
    snapshot(groups, projects) {
      const byGroup: Record<string, number> = {};
      const byProject: Record<string, number> = {};
      for (const project of projects) {
        const own = ofProject.get(project.id) ?? 0;
        if (own > 0) byProject[project.id] = own;
      }
      for (const group of groups) {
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
