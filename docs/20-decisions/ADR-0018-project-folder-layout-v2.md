---
type: adr
status: active
updated: 2026-12-16
tags: [adr, project, folder, layout, worktree, wiki]
---

# ADR-0018 프로젝트 폴더 배치 v2 — 앱 데이터와 작업 폴더를 프로젝트 폴더 하나 아래 둔다

- 상태: active
- 날짜: 2026-12-15
- 관련: [[ADR-0020-external-terminal-manager-removal|ADR-0020]], [[ADR-0025-first-run-reset-marker|ADR-0025]]

## 맥락 (Context)

폴더 배치 v1(2026-12-06, [[20-decisions/ADR-0011-project-and-bot-coordinator]])은 프로젝트·그룹 폴더를 `os.homedir()/orca/workspaces` 아래에 두고, 위키·하네스 상태는 `<dataDir>/projects/<id>`·`<dataDir>/groups/<id>` 에 두었으며, 워크트리는 Orca 기본 위치(`workspaces/<저장소>/<이름>`)에 만들었다. 그래서 한 프로젝트의 데이터가 작업 폴더·앱 데이터 폴더·Orca 기본 워크트리 위치 세 곳에 흩어졌고, 그룹은 폴더 이름이 슬러그에서 정해져 이름을 바꿀 수 없었다. 2026-12-15 사용자 결정으로 폴더 배치를 v2 로 바꿨다. 구현은 완료됐고 이 ADR 은 결정과 근거만 남긴다(작업 기록 [[50-worklog/2026-12/2026-12-15]]).

## 결정 (Decision)

한 프로젝트의 데이터와 작업 폴더를 프로젝트 폴더 하나 아래 둔다.

- **프로젝트 폴더**: 기본값은 `<dataDir>/projects/<이름>` 이고 새 프로젝트 팝업에서 새 폴더나 빈 폴더로 바꿀 수 있다. 만든 뒤에는 바꿀 수 없다. 다른 프로젝트 폴더와 겹치면(같은 경로이거나 한쪽이 다른 쪽 안) 막는다. 인코딩·따옴표처럼 쓰기 적절하지 않은 문자는 경고만 하고 막지 않는다.
- **`<프로젝트 폴더>/root/`**: 봇과 봇 질의자의 작업 폴더다. 위키(`root/wiki/`), 복제·생성한 저장소(`root/repository/<폴더>/`), 프로젝트 하네스 상태(`root/.graph-pi/state.jsonl`), 세션 시작 파일(`root/.graph-pi/launch/<세션 id>/`)이 이 아래에 있다. 앱은 이 폴더를 Orca 저장소 폴더로 등록한다.
- **`<프로젝트 폴더>/group_<폴더 이름>/`**: 그룹 허브의 작업 폴더다. 허브가 만든 워크트리(`repository/<저장소 폴더>/`), 그룹 하네스 상태(`.graph-pi/state.jsonl`), 기획자·설계자 산출물(`.graph-pi/artifacts/<항목 id>/`), 세션 시작 파일(`.graph-pi/launch/<세션 id>/`)이 이 아래에 있다. 폴더 이름은 봇이 `create-group --folder <폴더 이름>` 으로 정한다(영문·숫자·`-`·`_` 만, 필수).
- **워크트리**: 앱이 `git worktree add` 로 `<그룹 폴더>/repository/<저장소 폴더 이름>` 에 만들고, Orca에 외부 워크트리로 보이게 한 뒤(`orca repo set --external-worktree-visibility show`) 목록에서 경로로 찾아 부모 워크트리를 그룹 폴더(`orca worktree set --parent-worktree id:<그룹 저장소 id>::<그룹 폴더>`)로 지정한다. 세션은 `orca terminal create --worktree path:<워크트리>` 로 그 경로에서 시작한다(Orca 1.4.309 실측).
- **위키 가드**: 위키가 프로젝트 폴더 안에 있어 세션에는 `GRAPH_PI_PROJECT_DIR`·`GRAPH_PI_GROUP_DIR` 환경 변수로 프로젝트 폴더와 그룹 폴더를 준다. 이 값이 없으면 위키 쓰기를 막는다. 기획자·설계자의 쓰기는 그룹 산출물 폴더(`.graph-pi/artifacts/`)로 제한한다.
- **삭제**: 프로젝트 삭제는 Orca 워크트리를 정리한 뒤 프로젝트 폴더를 통째로 지운다. 폴더 밖에 있는 저장소(메인 체크아웃)는 보존한다. 그룹 삭제는 그룹 폴더(`group_*`)를 통째로 지운다.
- **옛 데이터**: 시작할 때 `<dataDir>/layout-v2` 표식이 없으면 `projects.json`·`groups.json`과 `<dataDir>/{projects,groups,launch}` 를 지우고 표식을 남긴다. 폴더 이전(migration)은 하지 않는다. `~/orca/workspaces` 와 Orca 저장소 등록은 건드리지 않는다. `GRAPH_PI_WORKSPACES_DIR` 환경 변수는 없앴다.

## 대안 (Alternatives)

| 대안 | 장점 | 단점 | 선택 여부 |
| --- | --- | --- | --- |
| v1 유지 — 작업 폴더를 Orca 기본 위치(`~/orca/workspaces`)에 둔다 | 기존 데이터를 그대로 쓰고 Orca 기본 동작과 다르지 않다 | 한 프로젝트의 데이터가 세 곳에 흩어지고, 프로젝트·그룹 폴더 이름이 슬러그에 묶여 사용자가 위치를 정할 수 없다 | 제외 |
| `<dataDir>` 안의 프로젝트 폴더 + 앱이 직접 워크트리 경로를 지정한다(`git worktree add` 후 Orca에 외부 워크트리로 표시하고 부모를 지정) | 프로젝트 데이터·위키·워크트리가 한 폴더 아래 모여 삭제·백업 단위가 하나가 되고 폴더 이름을 정할 수 있다 | Orca가 기본으로 만들지 않는 위치라서 앱이 `git worktree add`·`orca repo set --external-worktree-visibility show`·`orca worktree list` 경로 매칭·`orca worktree set --parent-worktree` 를 순서대로 해야 하고, 중간 실패 시 워크트리·브랜치를 되돌려야 한다 | **선택** |
| 옛 데이터를 새 폴더 배치로 이전(migration)한다 | 사용자가 만든 프로젝트·그룹·위키를 잃지 않는다 | 옮길 대상(작업 폴더·워크트리·위키·상태 파일)마다 경로 재작성과 Orca 재등록이 필요하고, 경로가 바뀐 워크트리의 git 연결·세션 재개가 깨질 수 있다. 옛 데이터 형태가 일관되지 않아 예외가 많다 | 제외 — v2 표식이 없으면 `projects.json`·`groups.json`·옛 폴더를 지우고 표식을 남긴다(기록만 삭제, `~/orca/workspaces` 와 Orca 등록은 보존) |
| 위키를 `<dataDir>/projects/<id>/wiki/` 에 그대로 둔다 | 프로젝트 삭제 경로를 바꾸지 않아도 되고 위키만 데이터 폴더에 모인다 | 프로젝트 폴더가 삭제 단위인데 위키만 밖에 남아 두 곳을 함께 관리해야 하고, 위키 가드가 프로젝트 폴더 밖 경로를 따로 확인해야 한다 | 제외 — 위키를 `<프로젝트 폴더>/root/wiki/` 로 옮긴다. 프로젝트 삭제는 폴더와 함께 위키를 지운다. 근거는 [[20-decisions/ADR-0016-llm-wiki]] `변경(2026-12-15)` |

## 결과 (Consequences)

- 장점: 한 프로젝트의 위키·상태·그룹·워크트리·복제 저장소가 프로젝트 폴더 하나 아래에 모여 삭제·백업·이동 단위가 하나가 된다. 프로젝트 폴더 이름과 그룹 폴더 이름을 사용자·봇이 정할 수 있다. 프로젝트 삭제는 폴더를 통째로 지우면 끝나고 프로젝트 폴더 밖 저장소는 건드리지 않는다.
- 단점: 워크트리 생성이 git과 Orca 여러 명령을 거치는 복합 단계가 되어 실패 시 되돌리기(`git worktree remove --force`·`git branch -D`)가 필요하다. Orca의 자동 정리·표시는 외부 워크트리 표시 설정에 의존한다. 위키 가드가 환경 변수(`GRAPH_PI_PROJECT_DIR`·`GRAPH_PI_GROUP_DIR`)에 의존하므로 환경 변수가 없는 세션은 위키를 쓸 수 없다. 프로젝트 폴더를 통째로 지우므로 사용자가 그 안에 직접 넣은 파일도 함께 지워지고, 옛 데이터는 이전 없이 지워진다.
- 되돌리기 비용: 폴더 배치 v1 로 돌리면 경로 기본값(`defaultProjectFolder`·`rootDir`·`group_` 접두사)·워크트리 생성 경로·위키 가드 환경 변수·프로젝트/그룹 삭제·layout-v2 초기화·팝업 B 를 함께 되돌려야 한다. 옛 `projects.json`·`groups.json` 과 옛 폴더는 남아 있지 않다.

## 후속 작업

- 없음(구현 완료: 폴더 배치 v2·팝업 B·문서 갱신).

## 관련 문서

- [[50-worklog/2026-12/2026-12-15]]
- [[30-specs/SPEC-bots]]
- [[30-specs/SPEC-llm-wiki]]
- [[10-architecture/mvp-app-and-harness]]
- [[10-architecture/llm-wiki]]
- [[20-decisions/ADR-0011-project-and-bot-coordinator]]
- [[20-decisions/ADR-0016-llm-wiki]]
- [[20-decisions/index]]
