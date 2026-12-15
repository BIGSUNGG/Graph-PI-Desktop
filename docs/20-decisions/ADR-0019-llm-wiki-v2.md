---
type: adr
status: active
updated: 2026-12-15
tags: [adr, wiki, knowledge, harness, search, freshness, embedding]
---

# ADR-0019 LLM Wiki v2 — Root·Group 두 겹 위키와 Merge 프리셋 병합 흐름

- 상태: active
- 날짜: 2026-12-15
- 대체: [[20-decisions/ADR-0016-llm-wiki]] (superseded)

## 맥락 (Context)

[[20-decisions/ADR-0016-llm-wiki]] 의 프로젝트 단위 위키는 폴더 6개 규칙과 전수 검색, 읽을 때 git diff 로 계산하는 stale 을 썼다. 그 뒤 위키가 프로젝트 지식 전체를 담기에는 다음이 부족했다.

- 그룹에서 작업한 지식이 메인 브랜치에 병합되기 전까지 어디에도 남지 않고, 병합 뒤 Root 위키에 반영하는 흐름이 없었다.
- 페이지 형식·근거·최신성 판정이 약해 약한 모델이 써도 품질이 일정하지 않았다.
- 의미가 비슷한 질의를 키워드 검색만으로 찾기 어려웠다.
- 병합·충돌 해결·Root 반영을 봇이 직접 git 으로 했고, 병합 전용 역할·그룹이 없었다.

설계서 [[10-architecture/llm-wiki-v2-design]] 초안(커밋 8d72eff)을 2026-12-15 사용자 결정 D1~D27 로 확정했고, 설계서 `status` 를 active 로 바꿨다. 2026-12-15 커밋 f2bfe48 로 프로젝트 폴더 배치 v2([[20-decisions/ADR-0018-project-folder-layout-v2]])가 main 에 들어가, 설계서의 경로를 ADR-0018·현재 코드 기준으로 맞췄다.

## 결정 (Decision)

핵심 결정은 다음과 같고, 전체 결정 D1~D27 과 절별 상세는 [[10-architecture/llm-wiki-v2-design]] 에 둔다.

1. **위키를 Root Wiki 와 Group Wiki 두 겹으로 둔다.** Root Wiki 는 `<프로젝트 폴더>/root/wiki` 에서 메인 브랜치 기준 구조·기능·기획·용어와 진행 중·완료 작업 현황을 담는다. Group Wiki 는 `<프로젝트 폴더>/group_<이름>/wiki` 에서 그룹이 한 작업과 그로 바뀐 지식을 담는다(D1~D2, ADR-0018 경로).
2. **작성자는 지식 관리자만이다.** Group Wiki 는 그룹의 지식 관리자, Root Wiki 는 프로젝트 전용 지식 관리자(프로젝트마다 세션 하나, 프로젝트 생성 때 만들고 재사용)만 쓰고 나머지는 `wiki request` 로 지식 요청(KR)을 남긴다(D3, D17, D25). `--base-revision` 으로 동시 쓰기 충돌을 막고 이전 판을 전부 보관한다(D4, D13).
3. **병합은 Merge 프리셋으로 한다.** 사용자가 병합을 요청하면 봇이 `create-group --preset merge --target <그룹>` 으로 Merge 그룹을 만들고, Merge 허브가 새 고정 역할 **병합자**에게 전용 워크트리에서의 병합·충돌 해결·검증을 맡긴다. Merge 허브는 본 체크아웃을 `--ff-only` 로 올리고 `wiki lint --file-requests` 뒤 프로젝트 전용 지식 관리자에게 Root 반영(`reflect`)을 요청한다. 반영이 끝나면 사용자에게 두 그룹 삭제 여부를 묻고, 승인하면 봇이 새 action `remove-group` 으로 지운다(D5, D17, D23, D24). Merge 그룹 역할은 병합자와 질의자만이다(D26).
4. **미반영 그룹 삭제는 경고만 보인다.** 삭제 미리보기에 Root 에 반영되지 않은 Group Wiki 가 함께 지워진다는 경고를 넣는다(D18).
5. **품질 체계를 둔다.** 9가지 kind(`structure`·`feature`·`term`·`work`·`decision`·`issue`·`attempt`·`howto`·`group`), kind 별 템플릿과 쓰기 체크리스트, lint 기계 검사 28개, 금지 패턴, 모범·금지 예시(D8, D16).
6. **stale 은 메인 브랜치 git blob id 앵커로 판정한다.** 읽을 때 본 체크아웃의 현재 브랜치 ref 와 `ls-tree` blob id 를 대조하고, 병합 후 lint 가 stale 페이지마다 KR 을 자동으로 만든다(D7, D9).
7. **검색은 `node:sqlite` FTS5 + 로컬 임베딩의 RRF 하이브리드다.** 모델은 `Snowflake/snowflake-arctic-embed-m-v2.0`(D20)을 `onnxruntime-node`·`@huggingface/tokenizers`(D19)로 직접 실행한다. S10 검증이 실패하면 `BAAI/bge-m3`(D22), 그것도 실패하면 `Qwen/Qwen3-Embedding-0.6B`(D27, ONNX 변환 저장소 라이선스 재확인·S10c 검증)로 바꾼다. 모델은 처음 쓸 때 Hugging Face 에서 한 번 내려받고 배너로 알림·진행을 보인다(D10, D21). 모델이 없거나 실패하면 키워드 검색만으로 동작한다.
8. **v1 데이터는 옮기지 않는다.** 옛 위키 폴더를 `wiki.v1-<날짜>` 로 이름만 바꾸고 빈 위키로 시작한다(D12). 앱 내 위키 뷰어는 다음 기능으로 미룬다(D14).

## 대안 (Alternatives)

| 대안 | 장점 | 단점 | 선택 여부 |
| --- | --- | --- | --- |
| 위키를 한 겹(Root)만 두고 그룹 지식을 바로 Root 에 쓴다 | 구조가 단순하다 | 병합 전 그룹 작업이 Root 를 오염시키고, 되돌리기·그룹 삭제가 Root 편집이 된다 | 제외(D1~D5) |
| 봇·허브가 직접 git merge 하고 Root 위키를 갱신한다 | 새 역할·그룹·세션이 없다 | 봇이 충돌 해결·검증을 하게 되고, 반영 순서·권한이 한 곳에 모이지 않는다. ADR-0016 결정 8의 수동 동기화와 같다 | 제외(D17, D24) |
| 병합 작업을 기존 Feature/Loop 그룹 재사용으로 한다 | 프리셋 종류가 늘지 않는다 | 대상 그룹과 병합 그룹의 역할·권한·삭제 범위가 섞인다 | 제외(D17, D26) |
| 병합 전용 워크트리 없이 대상 그룹이나 본 체크아웃에서 병합한다 | 워크트리 하나가 적다 | 대상 그룹 작업 트리와 얽히고, 본 체크아웃에서 충돌·검증이 일어나 사용자 작업과 충돌한다 | 제외(D23) |
| 페이지를 6개 폴더로 나누고 `module`·`level` 앞머리를 쓴다 | 폴더로 종류를 구분한다 | 종류가 늘면 폴더·검증·링크가 함께 늘고 kind 별 템플릿·lint 와 맞지 않는다 | 제외(D8, D16) |
| stale 을 페이지에 저장하거나 파일 mtime·내용 해시로 판정한다 | git 호출이 적다 | 저장값이면 누가 바꾸는지 규칙이 생기고, 해시는 커밋과 무관해 오탐·미탐이 난다 | 제외(D9) |
| 검색은 키워드(FTS)만 쓴다 | 의존성·다운로드·모델 검증이 없다 | 의미가 비슷한 질의를 찾지 못한다 | 제외(D10, D14) |
| `@huggingface/transformers`(transformers.js)를 쓴다 | 토크나이즈·풀링·정규화가 내장이다 | 의존성 `sharp` 의 Windows libvips 가 LGPL-3.0-or-later 다 | 제외(D19) |
| `sqlite-vec`·LanceDB·QMD 로 벡터를 저장·검색한다 | 대규모 벡터 검색이 빠르다 | pre-v1·로드 실패 사례·무거운 네이티브 의존성·기본 모델 라이선스 문제가 있다 | 제외 |
| 임베딩 모델을 앱에 번들하거나 우리가 호스팅한다 | 오프라인 첫 실행·출처 통제 | 설치 크기·재배포 고지 의무·호스팅 비용이든다 | 제외(D10, D21) |
| v1 데이터를 v2 로 마이그레이션한다 | 기존 지식이 보존된다 | 페이지 형식·종류·앵커가 달라 변환 규칙이 크고, v1 지식 품질이 검증되지 않았다 | 제외(D12) |
| 감사자·역할 쓰기 규칙을 유지한다 | 변경이 작다 | 그룹 지식이 Root 로 반영되지 않고 stale·품질 검사가 Root 에만 걸린다 | 제외(D17, D26) |

## 결과 (Consequences)

- 장점: 그룹 작업 지식이 병합 전에는 Group Wiki 에, 병합 뒤에는 Root Wiki 에 남아 다음 세션이 찾는다. 쓰기 주체가 지식 관리자 하나로 모이고, 템플릿·lint·앵커·KR 로 형식·근거·최신성이 유지된다. 병합은 충돌 해결·검증·반영·삭제 승인이 한 흐름으로 드러나고, Merge 그룹은 병합자·질의자만 가져 권한이 좁다.
- 단점: 프리셋·역할·세션·상태·계약·목업이 늘어난다(`PresetKind` 에 `merge`, `SessionRole` 에 `merger`, 프로젝트 지식 관리자 세션, `remove-group` action, 배너 `model-download`). 프로젝트마다 상주 지식 관리자 세션이 하나 생겨 병합이 없는 프로젝트도 모델 호출 비용이 들 수 있다. 첫 다운로드(수백 MB)가 네트워크에 의존하고, 임베딩 모델의 ONNX·런타임 지원·라이선스가 아직 검증 전이다(S10~S10c). `--ff-only` 경합과 병합자 충돌 해결 품질이 위험으로 남는다.
- 되돌리기 비용: v2 위키 데이터는 옛 v1 형식과 호환되지 않는다. 스키마·명령(`wiki search`/`write`/`reflect`/`remove-group`)을 되돌리면 지식 관리자·허브·봇 지시문과 계약·설정 슬롯을 함께 되돌려야 한다. Merge 그룹으로 만든 워크트리·브랜치 삭제는 설계이지만 실제 정리 동작은 구현·검증 전이다. 모델을 바꾸거나 모델 폴더를 지우면 다음 검색은 키워드만으로 동작하고, 다시 받는 비용이 든다.

## 후속 작업

- 구현은 목업(`mock/`) 확인 뒤 별도 승인한다(설계 D15·작업 지시서). 목업은 모델 다운로드 알림, 그룹 삭제 미반영 경고, Merge 흐름 세 화면을 다룬다.
- S10 임베딩 사전 검증과 S10b·S10c 대체 모델 검증을 실행해 결과를 `docs/90-reference` 에 기록한다.
- lint·검색 품질, `--ff-only` 경합 상한 3회, 지식 관리자 문맥 길이 등 설계 §12·§15 의 미확인·위험 항목을 구현·평가 단계에서 확인한다.

## 관련 문서

- [[10-architecture/llm-wiki-v2-design]]
- [[10-architecture/llm-wiki]]
- [[20-decisions/ADR-0016-llm-wiki]]
- [[20-decisions/ADR-0017-hub-router]]
- [[20-decisions/ADR-0018-project-folder-layout-v2]]
- [[30-specs/SPEC-llm-wiki]]
- [[30-specs/SPEC-bots]]
- [[30-specs/SPEC-hub-orchestration]]
- [[90-reference/llm-wiki-v2-research]]
- [[90-reference/llm-wiki-v2-embedding-licenses]]
- [[00-meta/glossary]]
