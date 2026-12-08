# 기획 반영 커버리지

세 SPEC(`SPEC-hub-orchestration`·`SPEC-graph-pi-ade`·`SPEC-bots`)의 사용자 가시 요구사항을 62개 장면으로 대응시킨 표다. 각 행의 증거는 `node mock/verify-planning.mjs`가 생성하는 `mock/_evidence/planning-*.png`다. 스크립트는 행 수·파일 존재와 아래 상호작용을 실제로 연다: 4탭, 4슬롯, TODO 읽기 전용, 질문 답변·재로드, 에이전트 전달 실패, @ 참조·생성 확인·프롬프트 전달, Bots 방(@ 후보·자동 @Bot·질문 카드·시작 실패), 프로젝트 생성·편집·삭제 대화상자, 그룹 편집(이름·메모·삭제만), 시작 시 자동 삭제 알림, 역할별 모델, 사용자 그룹 생성 UI 없음, 세션 Audit 승인/거부/오류/불가능, 그룹 Audit gate·생략·대상 없음, 아카이브, 하네스 비활성, Run `목적`. 실제 패키지 실행·Audit 런타임은 목업 상태와 문구로 대신하며, 내부 저장 형식·감사 알고리즘은 범위 밖이다.

| # | SPEC | 요구사항 | 목업에서 확인 | 증거 |
| --- | --- | --- | --- | --- |
| 1 | `docs/30-specs/SPEC-hub-orchestration.md` §1 / `docs/30-specs/SPEC-bots.md` §화면 요소 | 그룹은 사용자가 만들지 않는다. 사이드바는 프로젝트 ⊃ 그룹만 보여 주고 `프로젝트 없음` 구역은 없다(ADR-0014) | `새 프로젝트` 버튼만 있고 `새 그룹` 버튼·`프로젝트 없음` 구역이 없는 사이드바 | `planning-sidebar-projects.png` |
| 2 | `docs/30-specs/SPEC-bots.md` §사용 흐름 | 봇이 그룹·허브를 만들고 허브에 첫 요청을 맡긴다. 방은 `<보낸 이름> : @<받는 이름> 본문`을 시간순으로 보여 준다 | Bots 방의 `Bot : @고객-온보딩/허브 …`·`고객-온보딩/허브 : @고객-온보딩/… …` 줄(`[data-via]`: `create-group`·`create-session`의 `--prompt`에서 합성)과 `@사용자` 답변 | `planning-bots-room.png` |
| 3 | `docs/30-specs/SPEC-bots.md` §화면 요소 | `@`를 입력하면 참가자 후보 팝업이 뜨고, `@` 없이 보내면 `@Bot`이 붙는다 | `#bots-menu` 후보 목록과 `사용자 : @Bot …` 줄 | `planning-bots-at-popup.png` |
| 4 | 같은 문서 §2 | 백엔드·프론트 워크트리와 세션을 만든다 | `wt-onb-api`·`wt-onb-web`과 자식 세션 | `planning-feature-worktrees.png` |
| 5 | 같은 문서 §2 | 프론트는 목업 여러 시안을 만들고 사용자 선택을 받는다 | `s-onb-web` 채팅의 목업 선택 질문 | `planning-feature-mockup.png` |
| 6 | 같은 문서 §2 | 프론트가 API를 알아야 하면 허브가 계약을 중계한다 | `s-onb-web`의 에이전트 대화 `API 계약` | `planning-feature-api.png` |
| 7 | 같은 문서 §3 | Loop 프리셋은 레포×검토 축 워크트리를 만든다 | `g-loop`의 perf-query/cache/index | `planning-loop-worktrees.png` |
| 8 | 같은 문서 §3 | 각 Loop 종료 시 허브가 통합하고 다음 주기를 시작한다 | 허브 Goal의 `3개 Loop 결과가 통합됨` | `planning-loop-integration.png` |
| 9 | 같은 문서 §4 | Manual은 허브가 구조를 자율 구성한다 | `보안 점검`(Manual) 그룹의 보드: 허브와 허브가 만든 구조 | `planning-manual.png` |
| 10 | `docs/30-specs/SPEC-hub-orchestration.md:211` / `:500-501` | 허브는 워크트리·세션을 관리하되 Goal/List/Loop/Audit 탭은 읽기 전용 | 감독 탭에 시작/중지 버튼 없음, `읽기 전용` 라벨. 채팅 입력은 유지 | `planning-readonly.png` |
| 11 | 같은 문서 §6 | 그룹 TODO와 세션 TODO를 함께 보여준다 | TODO 패널의 `그룹`·`세션` 행 | `planning-todo.png` |
| 12 | 같은 문서 §6 | TODO 상태는 할 일·진행 중·완료 | `.todo-row.todo/doing/done` | `planning-todo-status.png` |
| 13 | 같은 문서 §7 | 허브와 하위 세션의 에이전트 대화를 채팅에 남긴다 | `.agent-msg`와 `에이전트 · ... → ...` 라벨 | `planning-agent-chat.png` |
| 14 | 같은 문서 §7 | 비활성 수신 세션은 자동 재개, 실패는 보관하고 발신 세션에 알린다 | `pending`의 `전달 대기`, `failed`의 `전달 실패`와 오류 문구 | `planning-agent-pending.png`, `planning-agent-failed.png` |
| 15 | 같은 문서 §8 | 에이전트 질문은 인스펙터 카드로 표시한다 | `.sup-question`과 선택지 | `planning-question.png` |
| 16 | 같은 문서 §8 | 같은 질문이 채팅에도 인라인으로 보인다 | `.chat-question` | `planning-question-inline.png` |
| 17 | 같은 문서 §8 | 질문 대기 세션을 보드·사이드바에서 강조한다 | 보드의 amber 링과 사이드바의 `?` | `planning-board-question.png`, `planning-sidebar-question.png` |
| 18 | 같은 문서 §9.1 | `@` 입력 시 프로젝트 후보를 보여준다 | `#ref-menu`의 Backend/Frontend/Billing | `planning-ref-menu.png` |
| 19 | 같은 문서 §9.1 | 워크트리가 없는 브랜치는 생성 확인을 거친다 | `워크트리 생성` 다이얼로그 | `planning-ref-create.png` |
| 20 | 같은 문서 §9.2 | 브랜치·워크트리 참조를 직접 입력할 수 있다 | `@backend/feature/account` 해석 | `planning-ref-branch.png` |
| 21 | 같은 문서 §9.2 | 파일·폴더 참조를 붙이고 프롬프트에 전달한다 | 파일 후보 선택 후 전송된 메시지에 참조가 남음 | `planning-ref-file.png`, `planning-ref-prompt.png` |
| 22 | 같은 문서 §9.3 | 해석하지 못한 참조는 전송을 막는다 | 미해석 @ 전송 시 toast | `planning-ref-blocked.png` |
| 23 | 같은 문서 §10.1 | Goal은 활성 1개+대기 큐, 완료 조건·revision을 가진다 | Goal 탭의 `revision`·완료 조건 체크 | `planning-session-goal.png` |
| 24 | 같은 문서 §10.1 | 세션 Audit은 그 세션 작업만 승인·거부·불가능·오류로 판정한다 | 세션 Audit 탭의 `승인`·`거부`·`이전 감사` 이력 | `planning-session-audit-complete.png`, `planning-audit-rejected.png` |
| 25 | 같은 문서 §10.4 | Audit은 읽기 전용으로 조건별 증거와 verdict를 남긴다 | `.audit-criteria`의 pass/fail/unknown과 error/impossible | `planning-audit-evidence.png`, `planning-audit-error.png`, `planning-audit-impossible.png` |
| 26 | 같은 문서 §10.2 | List는 승인 후 다음 항목으로 넘어가고 aborted는 멈춘다 | 허브 List의 `active`·`queued`·`blocked` | `planning-list-queue.png` |
| 27 | 같은 문서 §10.2 | 허브 항목은 여러 하위 Goal로 fan-out되고 롤업된다 | `li-perf-1`의 `childGoalIds` 3개 | `planning-hub-fanout.png` |
| 28 | 같은 문서 §10.3 | Loop는 metric·회차·상한을 갖고 감사 대기/상한 정지로 끝난다 | `paused(audit)`·`stopped(bounds)` Loop 카드 | `planning-loop-states.png`, `planning-loop-bounds.png` |
| 29 | 같은 문서 §10.5 | 인스펙터는 Goal·List·Loop·Audit 4탭이다 | `.sup-tab[data-tab]` 4개 | `planning-hub-goal.png` |
| 30 | 같은 문서 §10.5 | 보드·사이드바는 4슬롯 배지와 문제 우선순위 강조를 보여준다 | `[data-slot]` 4개×세션, 배지 범례의 강조 순서 | `planning-slot-priority.png`, `planning-board-badges.png` |
| 31 | 같은 문서 §10.5 | 그룹 인스펙터는 허브 4탭+하위 집계다 | `감독 · 허브`와 하위 Goal 집계 | `planning-hub-aggregate.png` |
| 32 | 같은 문서 §10.5 | 완료·실패 기록은 아카이브에서 본다 | 완료 항목과 차단 항목의 `아카이브 보기` | `planning-archive.png`, `planning-archive-failed.png` |
| 33 | 같은 문서 §10.5 | 기존 Run의 `goal`은 화면에서 `목적`으로 표기한다 | `run-meta`·`run-select`의 `목적:` | `planning-run-purpose.png` |
| 34 | `docs/30-specs/SPEC-graph-pi-ade.md` §2 | 보드에서 그룹·워크트리·세션 상태를 본다 | 보드 SVG 카드 | `planning-overview.png` |
| 35 | 같은 문서 §3 | 채팅에서 세션 대화와 도구 호출을 본다 | 채팅 로그·Thinking·도구 | `planning-chat.png` |
| 36 | 같은 문서 §4 | 오케스트레이션에서 Run·Task·Worker·Gate를 본다 | 오케스트레이션 뷰 | `planning-orch.png` |
| 37 | 같은 문서 §5 | 히스토리에서 과거 세션·검색을 본다 | 히스토리 뷰 | `planning-history.png` |
| 38 | 같은 문서 §6 | 사이드바에서 워크트리와 하위 세션 계보를 항상 펼쳐 보여준다 | `.wt-item`·`.sess-guide`·`.wt-sess-row` | `planning-sidebar.png` |
| 39 | 같은 문서 §6 | 워크트리 추가 팝업은 레포·브랜치·부모·모델·프롬프트를 받는다 | `#dlg-wtrepo`·`#dlg-wtbase`·`#dlg-wtprompt` | `planning-worktree-add.png` |
| 40 | 같은 문서 §10.1·§11 | 하네스 패키지가 없으면 안내하고 감독 기능을 비활성화한다 | `Pi 하네스 패키지 없음` 배너와 비활성 감독 카드 | `planning-harness-missing.png` |
| 41 | 같은 문서 §5 | 허브의 이름 변경·삭제는 사용자 확인 없이 실행되고 앱에 남는다 | `허브 활동 · 사용자 확인 없음` 목록 | `planning-hub-autonomy.png` |
| 42 | 같은 문서 §8 | 답하지 않은 질문과 강조는 앱을 다시 열어도 유지된다 | 새로고침 후에도 남은 질문 카드 | `planning-question-persist.png` |
| 43 | 같은 문서 §10.4 | 그룹 Audit은 그룹 Goal이 만든 세션의 하위 Goal Audit이 모두 승인된 뒤에만 시작한다 | 허브 Audit 탭의 `시작 가능 · 2/2 세션 승인` gate | `planning-group-audit-gate.png` |
| 44 | 같은 문서 §10.4 | 그룹 생성 세션의 Audit이 하나라도 미승인이면 그룹 Audit은 대기한다 | `대기 · 1/3 세션 승인` gate | `planning-group-audit-wait.png` |
| 45 | 같은 문서 §10.4 | 감사 에이전트가 통합 감사를 생략할 수 있고, 생략하면 그룹 Goal은 완료된다 | `통합 감사 생략` 카드와 사유·`audit-agent` | `planning-group-audit-skip.png` |
| 46 | 같은 문서 §10.4 | 그룹 Goal이 만든 세션에 진행된 Goal이 없으면 그룹 Audit을 실행하지 않는다 | 그룹 Audit 탭의 안내 문구, gate 없음 | `planning-group-audit-none.png` |
| 47 | 같은 문서 §10.4 | 자식 Goal이 있는 세션은 자식 Audit이 모두 승인된 뒤 상위 세션 Audit을 시작하고, 자기 작업과 자식 결과를 통합 검사한다 | 상위 세션 Audit 탭의 gate 1/1·자식 QA 통합·승인 | `planning-parent-audit.png` |
| 48 | `docs/30-specs/SPEC-graph-pi-ade.md` §2.3·§6 | 사이드바가 세션을 부모→자식 트리로 펼치고 다른 워크트리 자식은 부모 링크로 표시한다 | `.sess-guide`·`.sess-parent-mark`·`Audit` 배지 | `planning-session-lineage.png` |
| 49 | 같은 문서 §2.4 | 보드의 세션 연결선이 자식 쪽 화살촉으로 방향을 보이고, 워크트리 계층선은 없으며 머지선은 유지된다 | `path.sess-edge[marker-end]`, `path[stroke="#525252"]` 0개, 머지선 `#d4a300`+`#arwl` | `_gfix-after.png`, `planning-overview.png` |
| 50 | 같은 문서 §3.1 | 채팅 좌측 목록도 같은 세션 계보를 트리로 보여준다 | `#chat-list`의 `.sess-guide`·`.chat-name` | `planning-chat-lineage.png` |
| 51 | 같은 문서 §2.5 | 인스펙터가 상위 계보와 전체 하위 세션을 보여준다 | `.insp-lineage`·`.lin-wt`·`.lin-audit` | `planning-session-lineage-inspector.png` |
| 52 | `docs/30-specs/SPEC-bots.md` §화면 요소 | 에이전트 질문은 방에서 답한다 | Bots 방의 질문 카드와 선택지 | `planning-bots-question.png` |
| 53 | `docs/30-specs/SPEC-bots.md` §상태·오류 처리 | 봇을 시작하지 못하면 방 위에 사유와 `봇 다시 시작`을 보여 준다 | `인프라 운영` 방의 `#bots-banner` | `planning-bots-failed.png` |
| 54 | `docs/30-specs/SPEC-bots.md` §화면 요소 | 프로젝트는 이름과 로컬 git 저장소를 하나씩 추가해 만든다 | `새 프로젝트` 대화상자와 이름·저장소 오류 | `planning-project-create.png` |
| 55 | `docs/30-specs/SPEC-bots.md` §화면 요소 | 프로젝트 편집에서 사용 중인 저장소는 제거할 수 없다 | `프로젝트 편집`의 비활성 `제거` 버튼과 사용 중 문구 | `planning-project-edit.png` |
| 56 | `docs/30-specs/SPEC-bots.md` §화면 요소 | 프로젝트 삭제는 개수·미커밋 워크트리·병합 안 된 브랜치·지우지 않는 `제외한 항목`(메인 워크트리·현재 브랜치)과 앱이 만들지 않아 남겨 둘 `남겨 둘 항목`(결정 33), git 상태를 읽지 못해 강제로 지우지 않는 `확인 불가`(검토 04c R-01)를 보여 주고 이름을 입력해야 확인된다. 남겨 둘 항목이 있어도 삭제는 성공으로 끝나고 남긴 경로를 대화상자 안 문구로 알린다 | `프로젝트 삭제`의 목록·`#dlg-pdel-excluded`·`#dlg-pdel-kept`·`#dlg-pdel-unchecked`·되돌릴 수 없다는 문구·이름 입력·삭제 뒤 `#dlg-pdel-result`(`role="status"`, 닫기 버튼만) | `planning-project-delete.png`, `planning-project-delete-kept.png` |
| 57 | `docs/30-specs/SPEC-bots.md` §상태·오류 처리 | 그룹 편집은 이름·메모·그룹 삭제만이다(프로젝트 이동·부모 저장소 입력 없음, ADR-0014). 새 그룹 이름에 이름 규칙(금지 문자·예약어·같은 프로젝트 안 유일, 결정 24)을 적용한다 | `그룹 편집`에 프로젝트 선택·부모 저장소·폴더·이동 안내가 없고 `#dlg-gname-err` 오류 문구가 나온다 | `planning-group-edit.png` |
| 58 | `docs/30-specs/SPEC-bots.md` §화면 요소 | 앱 설정에서 역할별 모델과 사고 수준을 정한다. 목록을 읽는 동안 `모델 목록을 읽는 중입니다…`를 보이고, 저장에 실패하면 대화상자를 열어 둔 채 `설정을 저장하지 못했습니다: <사유>`를 보인다 | `앱 설정`의 5개 역할 행(모델·사고 수준)·`#dlg-models-loading`·`#dlg-settings-save-error`(저장 실패는 대화상자를 닫지 않고 오류를 보임, 토스트 없음) | `planning-role-models.png` |
| 59 | `docs/30-specs/SPEC-bots.md` §상태·오류 처리 (결정 21) | 삭제를 누르면 앱이 먼저 멈추고 목록을 다시 계산해, 처음 목록과 다르면 지우지 않고 새 목록으로 다시 보여 준다 | `프로젝트 삭제`의 `#dlg-pdel-changed` 경고(`role="alert"`)·비워진 이름 입력칸·바뀐 개수 | `planning-project-delete-changed.png` |
| 60 | `docs/30-specs/SPEC-bots.md` §화면 요소·상태·오류 처리 | 삭제가 일부만 되고 멈춘 프로젝트는 사이드바에 `삭제 실패 · 다시 시도`로 남고 다시 시도하면 남은 항목만 지운다(실제 삭제 단계 오류에만 쓴다. 앱이 만들지 않은 항목이 남는 것은 실패가 아니다, 결정 33) | `임시 실험` 프로젝트의 `[data-proj-retry]` 줄과 `#dlg-pdel-last` 사유 | `planning-project-delete-retry.png` |

| 61 | `docs/30-specs/SPEC-bots.md` §시작 시 자동 삭제·§상태·오류 처리 | 앱을 시작하면 프로젝트에 속하지 않은 그룹을 확인 없이 지우고 상단 배너로 알린다. 배너는 한 번에 하나이고 Orca 연결 배너가 먼저다. `닫기`로 닫는다 | `#loose-groups-removed`: `프로젝트에 속하지 않은 그룹 2개를 지웠습니다.`와 `닫기`, Orca 끊김 때 Orca 배너가 대신 보임, 닫은 뒤 다른 그룹으로 옮겨도 안 나옴 | `planning-loose-groups-removed.png` |
| 62 | `docs/30-specs/SPEC-bots.md` §시작 시 자동 삭제·§상태·오류 처리 | Orca가 지우지 못한 워크트리가 있으면 알림이 그 개수를 말한다(사유는 앱 로그에만 남긴다) | `#loose-groups-removed-kept`(또는 `자동 삭제 알림 보기` 버튼): `… 워크트리 1개는 지우지 못해 Orca 에 남겼습니다.` | `planning-loose-groups-kept.png` |

## 검증

```bash
node mock/_check.js
node mock/verify-planning.mjs
```

`verify-planning.mjs`는 위 표의 행 수(62개)와 `mock/_evidence/planning-*.png`의 존재·크기를 확인하고, 4탭·4슬롯·TODO 읽기 전용·질문 답변/재로드·에이전트 실패·@ 참조·Bots 방·프로젝트 대화상자·역할별 모델·Audit verdict·아카이브·하네스 비활성·Run 목적을 실제로 연다. 스크린샷은 저장소에서 ignore되므로 검증할 때마다 다시 만든다.
