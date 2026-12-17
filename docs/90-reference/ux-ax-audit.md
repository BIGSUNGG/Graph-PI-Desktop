---
type: reference
status: active
updated: 2026-12-18
tags: [ux, ax, a11y, audit]
---

# UI/UX·AX 개선 감사 레지스터

한 줄 요약: 앱 화면과 에이전트가 쓰는 표면을 UI/UX·AI 상호작용·AX·접근성 네 렌즈로 점검하고, 찾은 개선 항목의 근거·설계·버린 대안·검증·커밋·리뷰를 한 곳에 기록한다.

관련 문서: [[SPEC-ade]], [[SPEC-hub-orchestration]], [[ADR-0008-mock-first-design]], [[ADR-0009-hub-command-channel]]

## 범위와 기준

- 렌즈
  - UI/UX: 화면 배치, 동작하지 않는 컨트롤, 목업·SPEC 과 다른 동작, 피드백.
  - AI 상호작용·상태 확인: 사용자가 에이전트에게 일을 맡기고, 에이전트의 응답·질문·상태를 확인하는 경험.
  - AX(에이전트 사용성): 에이전트가 앱이 관리하는 표면(하네스 CLI, 허브·세션 지시문, 허브 명령 채널, 질문·메시지 흐름)을 한 번에 정확히 쓰는가.
  - 접근성: 키보드 조작, 포커스 표시, 보조기술 이름·역할·상태.
- 판정 기준
  - 화면이 약속하는 동작(버튼·단축키 표시·커서 모양)이 실제로 동작하지 않으면 구현한다.
  - SPEC 제외 범위와 ADR 결정은 유지한다. 이를 넘는 아이디어는 [[#제안]] 에만 적는다.
  - 화면에 드러나지 않은 미구현 SPEC 기능(목업 설계도 없는 것)은 새 기능 개발로 보고 [[#제안]] 에 적는다.
  - 에이전트 표면은 앱이 관리하는 것만 다룬다. 저장소 개발용 `AGENTS.md` 경험은 범위 밖이다.
- 진행 방식
  - 감사·설계 결정은 메인 에이전트가 하고, 구현은 워커 서브에이전트, 검토는 리뷰어 서브에이전트가 한다. 두 서브에이전트 모두 `opencode-go/deepseek-v4.1-flash` 만 쓴다.
  - 외형 변경은 `mock/index.html` 을 먼저 고친 뒤 앱에 옮긴다([[ADR-0008-mock-first-design]]).
  - 항목마다 타입 검사·단위 테스트·빌드·관련 E2E 를 돌리고, 리뷰어 PASS 뒤 항목 ID 를 메시지에 넣은 커밋 1개로 남긴다. 푸시는 하지 않는다.
  - 외형 캡처는 `mock/_evidence/ux-ax/<ID>-*.png` 에 둔다(저장소 제외 경로). 변경 전 화면은 `mock/_evidence/ux-ax-before/` 에 있다.

## 렌즈×표면 점검표

| 표면 | UI/UX | AI 상호작용·상태 확인 | AX(에이전트 사용) | 접근성 |
| --- | --- | --- | --- | --- |
| 보드 | UX-04 | 문제 없음 — 세션 상태 색·최신 도구·질문 대기 링을 그린다(`src/renderer/src/board/NodeCard.tsx`) | 해당 없음 — 사람이 보는 화면 | UX-03, UX-04 |
| 대화 | AI-01, AI-03 | AI-01, AI-02 | 해당 없음 — 사람이 보는 화면 | AI-03, AI-05 |
| 오케스트레이션 | UX-02 | 문제 없음 — run 선택과 Task·Worker·Gate 를 읽기 전용으로 보여준다(SPEC 제외 범위 유지) | 해당 없음 — 사람이 보는 화면 | 문제 없음 — 실행 선택 `select` 에 `aria-label`, 패널 `aria-label`, 상태 pill 에 텍스트가 있다 |
| 히스토리 | 문제 없음 — 30일 목록·본문 검색·색인 진행률(`색인 중 N%`)이 SPEC §5 와 같다 | 해당 없음 — 지난 세션 열람 화면 | 해당 없음 — 사람이 보는 화면 | UX-05, UX-07 |
| 사이드바 | UX-07, UX-08, UX-09, UX-10 | AI-04 | 해당 없음 — 사람이 보는 화면 | UX-08 |
| 타이틀바·창 | UX-01 | AI-04 | 해당 없음 — 사람이 보는 화면 | UX-01 |
| 배너·빈 상태 | UX-02 | UX-02 | 해당 없음 — 사람이 보는 화면 | UX-02 |
| 인스펙터(Goal·List·Loop·Audit·TODO·질문 카드) | 문제 없음 — 4탭·슬롯 배지·빈 상태 문구가 SPEC-hub-orchestration §10.5 와 같다 | AI-02 | 해당 없음 — 사람이 보는 화면 | UX-05 |
| 인라인 대화 | AI-03 | AI-03 | 해당 없음 — 사람이 보는 화면 | AI-03 |
| 다이얼로그 | UX-09, UX-10 | 해당 없음 — 에이전트 상태를 다루지 않는다 | 해당 없음 — 사람이 보는 화면 | UX-06 |
| 하네스 CLI(`packages/harness`) | AX-01, AX-02 | AX-04 | AX-01, AX-02, AX-03, AX-04, AX-05, AX-06 | 해당 없음 — 텍스트 입출력 도구 |
| 허브·세션 지시문 | 해당 없음 — 화면이 없다 | AX-08 | AX-07, AX-08 | 해당 없음 — 화면이 없다 |
| 허브 명령 채널([[ADR-0009-hub-command-channel]]) | 해당 없음 — 화면이 없다 | 문제 없음 — 실행 결과를 `done`/`failed` 와 사유로 남긴다(`src/main/harness/commands.ts`) | 문제 없음 — `action` 값을 검증하고 결과를 기록한다. 사용법 안내 보강은 AX-07 | 해당 없음 — 화면이 없다 |
| 에이전트 질문·메시지 흐름 | AI-02 | AI-02, AI-04 | AX-05, AX-08, AX-09 | AI-02 |

## 레지스터

상태는 `대기` → `완료` 로 바뀐다. 커밋 열은 항목 커밋의 해시, 리뷰 열은 리뷰 판정과 워커·리뷰어 실행 ID·모델이다. 유형은 동작·외형·계약이며, 동작 항목은 테스트와 SPEC 절, 외형 항목은 목업 변경과 캡처, 계약 항목은 ADR 을 근거로 남긴다.

| ID | 영역 | 유형 | 근거 | 설계 | 검증 | 상태 | 커밋 | 리뷰 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AX-01 | 하네스 CLI | 동작 | `--help` 가 `알 수 없는 명령: --help` 로 실패하고 `help` 는 명령 이름만 출력한다(`packages/harness/src/cli.ts` run) | 명령 표 하나로 `help`·`--help`·`-h`·`<명령> --help` 도움말(하위 명령·플래그·예시)을 만들고, 모르는 명령은 가까운 이름을 제안한다 | `packages/harness/src/cli-help.test.ts`(도움말 경로·제안·종료 코드·상태 무기록 7건), 도움말 예시 19개를 임시 데이터 폴더에서 실행, [[30-specs/SPEC-hub-orchestration]] §11 | 완료 | `71d869e` | PASS — 리뷰어 `team_20261126060742_4d2934ff9fa8505a`(1차 `team_20261126054315_71f3e1baaae8a0ef` 는 실행 증거가 없어 반려), 워커 `team_20261126051259_75846a51c73c7ecf`·`team_20261126052256_3ebf820e86934c61`·`team_20261126053704_8c69140385fa8ba8`·`team_20261126060338_732be325e436bb4f`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 2건(`help -h`, 플래그 값 `-h`)은 AX-02 에서 고친다 |
| AX-02 | 하네스 CLI | 동작 | `--verdict` 를 빼면 `approved` 로 기록된다(`cli.ts` verdictFlag). 상태·범위 값을 검증 없이 기록하고, 따옴표 없는 여러 단어는 첫 단어만 남는다(`cli.ts` parseArgs). 실제로 `scripts/capture-screens.mjs` 가 `--state in-progress`·`--scope goal` 같은 잘못된 값을 기록한다 | 계약 유니언 값만 받고 허용 값을 안내한다. 감사 결과 기록은 `--verdict` 또는 `--gate` 를 요구한다. 모르는 플래그와 따옴표 없는 여러 단어를 오류로 알린다. 잘못된 호출부를 고친다 | `packages/harness/src/cli-validate.test.ts`(계약 밖 값·모르는 플래그·따옴표 없는 여러 단어·판정 누락·공백 값을 종료 코드 2 로 거부하고 아무것도 기록하지 않음 13건), `packages/harness/src/cli-audit.test.ts`, 도움말 예시 실행, `scripts/capture-screens.mjs` 호출 수정, [[30-specs/SPEC-hub-orchestration]] §11·상태·오류 처리 | 완료 | `5b691a3` | PASS — 리뷰어 `team_20261126083646_918052ade0e34ee0`(1차 `team_20261126070829_d4d43f8c5fda80ab` 반려), 워커 `team_20261126062328_88fa7d5978cde5ea`·`team_20261126064006_aef606dcb4cb4a8b`·`team_20261126080938_f380c5f311a58102`·MINOR 수정 `team_20261126085039_499af494e4230700`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 지적(공백 값을 누락으로 처리, README 문구 범위)은 수정 워커가 반영 |
| AX-03 | 하네스 CLI | 동작 | 작성자 기본값이 `cli` 라 허브·자식 세션이 매번 `--writer`·`--session` 을 직접 넣어야 한다(`cli.ts` run·build) | 에이전트 런타임이 도구 실행에 넣는 `PI_SESSION_ID` 를 `--writer`·`--session`·`--from` 의 기본값으로 쓴다. 명시한 값이 항상 우선한다 | `packages/harness/src/cli-session.test.ts`(PI_SESSION_ID 기본 기록자·명시값 우선·공백 값·`say --session` 의 from 기본값·`audit skip --by` 기본값 9건), 자식 프로세스 테스트·시나리오·캡처 스크립트가 PI_SESSION_ID 를 지우고 실행, [[30-specs/SPEC-hub-orchestration]] §11 | 완료 | `e891c08` | PASS — 리뷰어 `team_20261127091611_61ce62fe12dc143e`(1차 `team_20261127052336_12c9ad41df433d60` 는 README 문구와 캡처 스크립트의 PI_SESSION_ID 누수로 반려), 워커 `team_20261126150132_9629a5aa41f68047`·반려 수정 `team_20261127060128_3c6e787943038a63`·MINOR 수정 `team_20261130131702_eba93347b5730df6`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 지적(README·주석·도움말의 from 기본값 문구, 빈 환경 값 주석, 실제 형식의 goal id)은 수정 워커가 반영. 테스트의 childEnv 중복과 `--writer ` 처리는 후속 |
| AX-04 | 하네스 CLI | 동작 | `show` 가 그룹 스냅샷 전체 JSON 을 한 번에 출력해 에이전트가 필요한 항목을 찾기 어렵다 | `show <종류> [--id] [--session] [--status]` 필터를 더하고, 인자 없는 `show` 는 그대로 둔다 | 예정: CLI 단위 테스트 | 대기 → 2차 유지¹ | — | — |
| AX-05 | 하네스 CLI | 동작·계약 | 허브가 자식 세션 ID 를 알 방법이 없다. 외부 터미널 관리 도구의 `worktree create` 결과에 에이전트 세션 ID 가 없고 앱만 파일 스캔으로 찾는다 | `sessions` 명령이 그룹 경로와 에이전트 세션 헤더를 읽어 `session <id> cwd=… started=…` 목록을 출력한다 | 예정: CLI 단위 테스트, 신규 ADR | 대기 → 2차 폐기¹ | — | — |
| AX-06 | 하네스 CLI | 동작 | CLI 를 부를 때마다 Node `MODULE_TYPELESS_PACKAGE_JSON` 경고가 출력돼 에이전트 도구 출력이 오염된다(`src/shared/contract/harness.ts`) | `src/shared/package.json` 에 `"type": "module"` 을 둔다 | `packages/harness/src/cli-stderr.test.ts`(`help` 와 상태를 쓰는 명령의 stderr 가 빈 문자열 2건), [[30-specs/SPEC-hub-orchestration]] §11 | 완료 | `ed97a30` | PASS — 리뷰어 `team_20261126081610_902775c810d646f4`, 워커 `team_20261126070832_699737cf795aefc7`·MINOR 수정 `team_20261126085039_499af494e4230700`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 지적(자식 환경의 `NODE_OPTIONS`·`NODE_NO_WARNINGS` 격리, stderr 빈 문자열 단언)은 수정 워커가 반영 |
| AX-07 | 허브 지시문 | 동작 | 허브 지시문이 도움말·세션 조회·조회 필터를 알리지 않고, 자식 세션에 하네스 사용법을 전할 방법을 주지 않으며 `--writer hub` 를 고정한다(`src/main/preset.ts` hubSystemPrompt) | 도움말·`sessions`·`show` 필터·기본 작성자를 안내하고, 자식 세션 첫 프롬프트에 붙일 하네스 안내 블록을 만든다 | 예정: `src/main/preset.test.ts` | 대기 → 2차 유지(재작성)¹ | — | — |
| AX-08 | 질문 흐름 | 동작 | 답변 뒤 재개 프롬프트가 고정 문장이라 세션이 답 내용을 따로 조회해야 한다(`src/main/harness/resume.ts` RESUME_PROMPT) | 재개 프롬프트에 질문별 답을 함께 넣는다 | `src/main/harness/resume.test.ts`(답·다중 선택·답 없음·제어 문자·길이 상한·손상 레코드 19건), 실제 외부 터미널 관리 도구로 `npm run smoke:resume` 7단계, [[30-specs/SPEC-hub-orchestration]] §8 | 완료 | `677530c` | PASS — 리뷰어 `team_20261126083649_4c2f38020879c3af`, 워커 `team_20261126065028_04d5b97fb4460f21`·`team_20261126080939_7ee4bce20ccfe453`·MINOR 수정 `team_20261126085042_5218d2e523c14ee0`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 지적(길이 상한, 손상 레코드에서 throw)은 수정 워커가 반영. 스모크 임시 저장소가 남는 것은 외부 터미널 관리 도구 CLI 에 제거 명령이 없어 주석으로 한계를 남겼다 |
| AX-09 | 메시지 흐름 | 동작 | 에이전트 메시지를 받는 세션에 본문만 전달돼 누가 보냈는지, 어떻게 답하는지 모른다(`src/main/ipc.ts` 메시지 전달) | 전달문에 발신 세션과 답장 명령을 붙인다 | `src/main/pi/messages.test.ts`(전달문 형식·허브 표기·제목 없음·제어 문자·따옴표·문자열이 아닌 값·발신 세션 판정 15건), [[30-specs/SPEC-hub-orchestration]] §7·상태·오류 처리 | 완료 | `2177ac3` | PASS — 리뷰어 `team_20261126132614_07f63b315b9eb211`, 워커 `team_20261126103256_15c015c7aa6bde11`·MINOR 수정 `team_20261126145521_5fa95b51e942d32e`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 6건(문자열이 아닌 값 방어, 발신 판정을 순수 함수로 모아 테스트, 답장 명령 인자 따옴표, 본문을 「」로 감싸 끝에 두기, 제목이 없으면 id 만, 길이 상한을 두지 않는 근거 주석)은 수정 워커가 반영 |
| AI-01 | 대화 | 동작 | 메시지를 세션 선택·전송 때만 읽어, 에이전트 응답·도구 출력이 다시 선택하기 전까지 보이지 않는다(`src/renderer/src/chat/MessageStream.tsx`) | 선택 세션 파일이 자라면 로딩 표시 없이 다시 읽고, 바닥 근처를 보고 있을 때만 자동 스크롤한다 | `e2e/chat-live.spec.ts`(세션 파일이 자라면 로딩 없이 새 메시지 표시, 바닥에서만 자동 스크롤, 위로 읽는 중 앵커 유지, 200개 상한에서 앵커가 잘린 경우, 세션 파일 삭제 시 `세션 없음` 5건; `--repeat-each=3` 반복 통과), `src/renderer/src/chat/live.test.ts`(32건), [[30-specs/SPEC-ade]] §3 | 완료 | — | PASS — 리뷰어 `team_20261130131658_ae92d702c97e8470`(3차; 1차 `team_20261126083651_543266e696ac25cf`·2차 `team_20261126145515_695d9129cbfc1a5a` 는 겹친 읽기에서 스크롤 계획이 덮이는 결함으로 반려 — 같은 방식이 2번 실패해 계획을 읽기 결과 배열에 묶는 방식으로 바꿈), 워커 `team_20261126071355_3210885144df0f4c`·`team_20261126080937_7ad4513d8c452355`·`team_20261126085044_3e25f8380caf6b50`·재작업 `team_20261127052441_28d43fb1276358ef`·`team_20261127060128_0df229abb8c70d91`·MINOR 수정 `team_20261130140833_452ce89860f23198`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 4건(공허한 e2e 주석, 적용 안 된 자동 갱신의 실패 표시 해제, 행 id 접두사 충돌, 세션 목록 미확정과 빈 목록 구분)은 수정 워커가 반영 |
| AI-02 | 질문 카드 | 동작·외형 | 옵션 하나를 누르면 레코드 전체가 답변 처리돼 여러 질문·다중 선택·직접 입력을 쓸 수 없고, 빈 설명에 ` — ` 가 남는다(`src/renderer/src/chat/QuestionCards.tsx`) | 목업을 먼저 고쳐 모든 질문, 단일·다중 선택, 직접 입력, 제출 버튼 하나, 제출 중 잠금, 오류 알림을 보여준다 | 예정: E2E, 캡처 | 대기 → 2차 유지(재작성, 다중 선택은 AI-06)¹ | — | — |
| AI-03 | 대화·인라인 대화 | 동작 | 전송 중 표시가 없고 상태 문구가 보조기술에 알려지지 않는다. 터미널이 없는 세션은 `터미널을 찾을 수 없습니다` 만 보인다(`Composer.tsx`, `InlineChat.tsx`, `ipc.ts` 에이전트 런타임:send) | `전송 중…`·전달됨·실패 상태를 `role="status"` 로 알리고, 인라인 대화도 같게 하며, 종료 세션 오류를 원인과 다음 행동으로 바꾼다 | 예정: E2E | 대기 → 2차 유지(축소, 터미널 오류는 UX-11)¹ | — | — |
| AI-04 | 사이드바·타이틀바 | 동작·외형·계약 | 선택하지 않은 그룹은 질문 대기를 전혀 보여주지 않아 다른 그룹 에이전트의 질문을 놓친다(`src/renderer/src/shell/Sidebar.tsx` 그룹 머리) | 메인이 그룹별 대기 질문 수를 상태에 실어 보내고, 그룹 머리에 `질문 N` 배지, 타이틀바에 합계 버튼을 둔다 | 예정: E2E, 캡처, 신규 ADR | 대기 → 2차 유지(재작성)¹ | — | — |
| AI-05 | 대화 | 동작 | `@` 참조 메뉴를 키보드로 고를 수 없고, 메뉴가 열려 있어도 Enter 가 전송한다(`Composer.tsx` 메뉴·키 처리) | 화살표로 후보 이동, Enter·Tab 선택, Escape 닫기, combobox·listbox 역할을 준다 | `e2e/refs.spec.ts`(화살표·Enter·Tab·Escape 로 후보 선택, 목록이 열린 동안 Enter 미전송, 만들기 행 처리), `src/renderer/src/chat/refMenuKeys.test.ts`(13건, 한글 조합·만들기 행·후보 없음), [[30-specs/SPEC-hub-orchestration]] §9.1 | 완료 | `ad27b80` | PASS — 리뷰어 `team_20261127052339_11e5c8a34a680085`(1차 `team_20261126132611_9b75da9b6e52fcc0` 는 만들기 행이 기본 후보가 되는 결함으로 반려), 워커 `team_20261126103258_fc4686b19c1aee0b`·반려 수정 `team_20261126145520_2d287f656db27436`·MINOR 수정 `team_20261127060127_65644a8624c45960`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 6건(후보 목록이 바뀔 때만 활성 초기화, 만드는 중 Enter 줄바꿈 방지, Enter 선택 e2e, 목업 blur 닫기, 준비 전 클릭 무시, 한글 조합 생산 경로)은 수정 워커가 반영했고, 수정 워커 프로세스가 마지막 검증 전에 끊겨 메인이 검증을 다시 돌렸다 |
| UX-01 | 창 | 동작·외형 | 창에 최소화·최대화·닫기 버튼이 없다(`src/main/index.ts` `frame: false`) | `titleBarStyle: 'hidden'` 과 `titleBarOverlay` 로 OS 창 버튼을 타이틀바 색에 맞춰 띄우고, 타이틀바가 버튼 자리를 비운다 | `e2e/window-controls.spec.ts`(창 버튼 자리·오버레이가 타이틀바 띠와 겹침, 확대 0.8·1.25·1.1 에서 높이 추종, 저장된 확대로 시작 3건, 시험용 사용자 데이터 폴더 격리), `src/shared/window-chrome.test.ts`(4건), 목업 `mock/index.html` 창 버튼 자리, 캡처 `mock/_evidence/review/UX-01/capture/view-board.png`·`view-chat.png`, [[30-specs/SPEC-ade]] §1 | 완료 | `f8b1b90` | PASS — 리뷰어 `team_20261127052333_f4a63f946430d060`(확대 재작업 재검토, 1차 `team_20261126132613_b91a39ae3fa2d88f` PASS 뒤 확대 비율에서 어긋남을 메인이 발견해 재작업), 워커 `team_20261126085944_9bbc122d945545ce`·확대 재작업 `team_20261126145518_9ccf22b23b6d28a0`·MINOR 수정 `team_20261127091612_ce6265c9a5c5a5e6`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 지적(확대 적용 확인, 한쪽 허용 오차, 과다 예약 상한, 시험 프로필 격리, 오래된 주석)은 수정 워커가 반영 |
| UX-02 | 배너·빈 상태 | 동작·외형 | `다시 시도` 버튼이 배너 가운데 떠 있다. 배너 역할이 없다. 한 번 닫으면 새 문제도 재시작 전까지 숨는다. 새 그룹마다 `하네스 상태 파일이 없습니다` 오경보가 뜬다. 오케스트레이션 오프라인 안내가 없다 | 버튼 배치를 고치고 `role="status"` 를 준다. 닫기를 종류별로 기억한다. 그룹 생성 때 빈 상태 파일을 만든다. 오프라인 빈 상태에 안내와 다시 연결 버튼을 둔다 | 예정: E2E, 캡처 | 대기 → 2차 유지(재작성)¹ | — | — |
| UX-03 | 보드·전역 | 동작·외형 | 키보드 포커스 표시가 한 곳뿐이고, 보드 그래프가 `role="img"` 라 노드가 보조기술에 보이지 않으며 키보드로 고를 수 없다(`GraphCanvas.tsx`, `NodeCard.tsx`) | 전역 `:focus-visible` 링을 두고, 세션 노드·워크트리 카드를 이름·상태를 가진 키보드 버튼으로 만든다 | 예정: E2E, 캡처 | 대기 → 2차 폐기¹ | — | — |
| UX-04 | 보드 | 동작·외형 | SPEC 과 목업의 `Ctrl` `+`/`-` 확대와 드래그 이동이 앱에 없고(커서만 손 모양), 그래프 영역이 내용 높이만 차지한다 | 보드 화면에서 `Ctrl`(`⌘`) `+`/`-`/`0`·`Ctrl`+휠 확대, 빈 곳 드래그·휠 이동을 넣고 그래프 영역이 보드 높이를 채운다. 내용 폭에 맞춘 처음 보기, 50~300% 제한, 세션 노드 하나 이상 보이기, 그룹별 배율·위치 기억, `role="status"` 배율 알림, `원래 크기` 버튼을 함께 둔다 | `e2e/board-pan-zoom.spec.ts`(끌기·`Ctrl`+휠·휠·`Shift`+휠·키·리셋·그룹별 기억·입력 중 무시·960×640 무스크롤), `src/renderer/src/board/viewport.test.ts`(8건), `src/renderer/src/shell/shortcuts.test.ts`(20건), `npm test` 957 pass, 전체 Playwright 127 pass/1 skip, 캡처 `mock/_evidence/ux-ax/UX-04-initial.png`·`UX-04-zoomed.png`·`UX-04-panned.png`, [[30-specs/SPEC-ade]] §2 9 | 완료 | `e06316d` | 리뷰 `ctx_3c22a70cc452` PASS — LOW 2건 수정 `d10fd0d` |
| UX-05 | 탭 | 동작 | 화면 전환·인스펙터·히스토리 기간 탭이 클릭으로만 바뀐다 | 화살표·Home·End 와 roving tabindex 로 탭 키보드 조작을 넣는다 | `e2e/keyboard-tabs.spec.ts`(탭 목록 3종의 화살표·Home·End·끝 순환·Tab 정지·aria-orientation·aria-controls 3건), `src/renderer/src/shell/tablist.test.ts`(9건), [[30-specs/SPEC-ade]] §7 | 완료 | `4c06dca` | PASS — 리뷰어 `team_20261126065025_b80cded546f5da81`, 워커 `team_20261126060744_12c276ba6d17755b`·MINOR 수정 `team_20261126070831_ab6e7a476ebbf2e9`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 7건 — 공허한 Tab 단언·속성 단언 누락·범위 밖 색인·DOM 순서 의존은 수정 워커가, `<main>` 패널 문장·커밋 범위·대장/일지는 메인이 반영 |
| UX-06 | 다이얼로그 | 동작 | 다이얼로그가 열려도 포커스가 옮겨지지 않고, Tab 이 뒤 화면으로 빠지며, 닫은 뒤 포커스가 돌아오지 않는다. 일부 라벨·오류가 보조기술과 연결되지 않는다(`DialogHost.tsx`, `GroupCreateDialog.tsx`; 이 대화상자는 단위 19에서 지워졌고 같은 규칙이 `e2e/bots-project-dialogs.spec.ts`의 프로젝트·그룹 대화상자 포커스 테스트로 이어진다) | 첫 입력 포커스, Tab 순환, 닫을 때 복귀, 오류 `role="alert"`, 라벨 연결 | `e2e/dialog-focus.spec.ts`(새 그룹·워크트리 추가·워크트리 삭제 확인의 첫 포커스·Tab 순환·Esc 복귀·오류 알림, 선택 목록 Esc 4건), `src/renderer/src/dialogs/focus.test.ts`(18건), `src/renderer/src/dialogs/returnFocusWatch.test.ts`(6건), [[30-specs/SPEC-ade]] §7 | 완료 | `166be92` | PASS — 리뷰어 `team_20261126083650_461f10b06212259d`, 워커 `team_20261126070833_5dab5a7a2bfb6250`·`team_20261126080935_e6c96e9eda778efd`·MINOR 수정 `team_20261126085825_17b2501db46af2c3`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 지적 6건(배경 `inert`, 삭제 뒤 포커스 복귀, `data-initial-focus`, e2e 선택자 단일화, 라벨 연결, 보이는 요소 판정)은 수정 워커가 반영 |
| UX-07 | 사이드바 | 동작 | `검색 Ctrl K` 버튼이 아무 동작도 하지 않고 `Ctrl+K` 처리도 없다(`Sidebar.tsx` nav-search) | 버튼과 `Ctrl+K` 가 히스토리 화면으로 옮기고 검색 입력에 포커스한다. 목업도 같은 동작으로 고친다 | 예정: E2E | 대기 → 2차 유지¹ | — | — |
| UX-08 | 사이드바 | 동작 | 워크트리 행 `aria-expanded="true"` 고정, 그룹 머리 펼침 상태 없음, 상태 점·`?` 가 색·툴팁뿐, `+` 이름 없음, 선택하지 않은 그룹의 워크트리 수가 0 으로 보인다 | 선택은 `aria-current`, 그룹 머리는 `aria-expanded`, 상태·질문 대기는 숨김 텍스트, `+` 는 `aria-label`, 모르는 워크트리 수는 숨긴다 | `e2e/sidebar-a11y.spec.ts`(선택·펼침·상태·이름 속성, 외부 터미널 관리 도구 미연결 때 수 숨김 2건), [[30-specs/SPEC-ade]] §7 | 완료 | `009b333` | PASS — 리뷰어 `team_20261126081736_1ee2387abd65f449`, 워커 `team_20261126071709_eedf1f2d9b8a2ea7`·MINOR 수정 `team_20261126085043_6f45ee3919a33f44`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 지적(비활성 그룹 선택 때 펼침, 그룹 머리 `aria-current`, 장식 기호 `aria-hidden`, 상태 라벨 공용 모듈, `reachable:false` 수 숨김)은 수정 워커가 반영. 목업은 이미 모르는 수를 그리지 않아 바꾸지 않았다 |
| UX-09 | 사이드바·다이얼로그 | 동작·외형·계약 | 그룹 머리 `⋯` 가 동작하지 않는다. 목업과 SPEC-ade §6.6 의 그룹 편집(이름·부모 저장소·메모)이 앱에 없다 | `⋯` 버튼으로 그룹 편집 다이얼로그를 열고 새 IPC 로 저장한다 | 예정: E2E, 캡처, 신규 ADR | 대기 → 2차 폐기(해소)¹ | — | — |
| UX-10 | 다이얼로그 | 동작·외형 | `group:delete` IPC 가 있지만 화면에서 부를 곳이 없어 그룹을 지울 수 없다. 목업에는 워크트리·실행 중 세션·미커밋 경고를 보여주는 삭제 확인이 있다 | 그룹 편집의 `그룹 삭제` → 확인 다이얼로그 → 그룹 워크트리를 외부 터미널 관리 도구에서 지운 뒤 그룹을 지운다. 실패하면 그룹을 남기고 사유를 보여준다 | 예정: E2E, 캡처 | 대기 → 2차 유지(재작성)¹ | — | — |

¹ 2026-12 재판정. 근거와 다시 쓴 내용·완료 조건은 [[ux-ax-audit#2차 감사 (2026-12, 프로젝트·봇 이후)]]의 재판정 표가 기준이다. 이 표의 문제·설계 열은 1차 기록으로 남긴다.

## 항목 상세

### AX-01 하네스 CLI 도움말

- 버린 대안: `commander`·`yargs` 도입(반복 플래그와 하위 명령 파서를 통째로 바꿔야 해 범위가 크다), README 보강만(에이전트는 실행 중 README 를 보지 않는다).
- 참고: clig.dev 의 도움말·오타 제안 원칙.

### AX-02 하네스 CLI 입력 검증

- 버린 대안: `node:util` `parseArgs` strict 모드로 교체(반복 플래그·위치 인자 규칙을 다시 짜야 한다), 경고만 출력(에이전트가 잘못된 기록을 모른 채 진행한다).
- 참고: clig.dev 의 실행 가능한 오류 메시지 원칙.

### AX-03 세션 ID 기본값

- 근거 자료: 에이전트 런타임은 bash 도구 실행 환경에 `PI_SESSION_ID` 를 넣는다(런타임 패키지의 `docs/environment-variables.md`). 앱의 세션 ID 도 세션 파일 이름 접미사와 같다.
- 버린 대안: 지시문에 세션 ID 를 박아 넣기(자식 세션마다 다르고 허브가 알 수 없다).

### AX-04 `show` 필터

- 버린 대안: 별도 명령 여러 개(`goals`, `todos` …)로 나누기(명령 수가 늘어 도움말이 길어진다).

### AX-05 `sessions` 명령

- 버린 대안: 앱이 세션 목록 파일을 따로 써 두기(새 데이터 파일과 동기화 규칙이 생긴다), 자식 세션이 스스로 등록하기(지시를 따르지 않으면 영영 모른다).

### AX-06 CLI 경고 제거

- 사전 확인(2026-11-26): `src/shared/package.json` 을 둔 상태에서 `npm run typecheck`·`npm run build` 가 통과하고 CLI 출력에 경고가 없었다.
- 버린 대안: 루트 `package.json` 에 `"type": "module"`(electron-vite 출력 형식이 바뀔 위험), 실행 명령에 `--disable-warning` 추가(모든 호출 명령이 길어진다).

### AX-07 허브 지시문

- 버린 대안: 자식 세션에 앱이 직접 지시를 주입(외부 터미널 관리 도구 `agent launch` 에 시스템 프롬프트 경로가 없다 — [[#제안]] 참고).

### AX-08 재개 프롬프트

- 버린 대안: 세션이 `show` 로 답을 조회하게 두기(한 번 더 도구를 불러야 하고 지시를 놓치면 답을 모른다).

### AX-09 메시지 전달문

- 버린 대안: 메시지 레코드 형식 변경(전달문만 바꾸면 되므로 데이터 형식은 그대로 둔다).

### AI-01 대화 실시간 갱신

- 버린 대안: 일정 간격 폴링(세션 목록 갱신이 이미 3초 주기로 오므로 그 변화를 쓰면 된다).

### AI-02 질문 카드

- 근거 자료: SPEC-hub-orchestration §8(1~4개 질문, 2~4개 옵션과 직접 입력, 다중 선택).
- 버린 대안: 옵션 클릭 즉시 제출 유지(질문이 둘 이상이면 나머지 답이 사라진다).

### AI-03 전송 피드백

- 버린 대안: 토스트 알림(이 앱에는 토스트 구성 요소가 없고, 입력창 옆 상태 문구가 이미 있다).

### AI-04 그룹별 질문 대기

- 버린 대안: 렌더러가 모든 그룹 스냅샷을 따로 읽기(그룹 수만큼 IPC 가 늘고 메인이 이미 모든 그룹 상태를 읽는다), OS 알림(SPEC 제외 범위).

### AI-05 `@` 참조 메뉴 키보드

- 참고: WAI-ARIA APG Combobox 패턴, GitHub `@github/text-expander-element` 의 키보드 후보 선택.

### UX-01 창 조작 버튼

- 근거 자료: Electron `BrowserWindowConstructorOptions.titleBarOverlay`·`titleBarStyle`(설치본 `node_modules/electron/electron.d.ts`). `titleBarStyle` 로 표준 창 버튼을 보이게 하면 `titleBarOverlay` 가 Window Controls Overlay API 와 CSS 환경 변수를 켠다.
- 버린 대안: 직접 그린 창 버튼(IPC 3개와 최대화 상태 동기화가 필요하고 OS 스냅 레이아웃 메뉴를 잃는다).

### UX-02 배너·빈 상태

- 버린 대안: 배너 닫기 제거(오프라인이 길어지면 화면을 계속 가린다).

### UX-03 포커스·보드 노드 키보드

- 참고: React Flow(xyflow) 의 키보드로 고를 수 있는 노드와 노드별 접근성 이름.

### UX-04 보드 확대·이동

- 근거 자료: SPEC-ade 의 보드 조작(`Ctrl` `+`/`-`, 드래그 이동), 목업 `setZoom`.
- 참고: React Flow 의 휠 확대·드래그 이동.
- 버린 대안: SVG `viewBox` 변환으로 확대(스크롤 컨테이너를 쓰면 이동 한계를 브라우저가 지켜 준다).

### UX-05 탭 키보드

- 참고: WAI-ARIA APG Tabs 패턴(자동 활성화).
- 결과: 키 처리는 순수 함수 `nextTabIndex`·`onTablistKeyDown`(`src/renderer/src/shell/tablist.ts`)에 모으고 세 탭 목록이 같이 쓴다. 포커스 대상은 DOM 순서가 아니라 `data-tab-id` 로 찾는다.
- 버린 대안: `<main>` 에 `role="tabpanel"` 을 주는 것(본문 랜드마크를 잃는다).

### UX-06 다이얼로그 포커스

- 참고: WAI-ARIA APG Dialog(Modal) 패턴.

### UX-07 검색 단축키

- 버린 대안: 명령 팔레트 신설(목업에 설계가 없고, 히스토리 검색이 이미 본문 검색을 한다).

### UX-08 사이드바 접근성

- 버린 대안: 사이드바 트리를 ARIA `tree` 로 바꾸기(행 안에 버튼이 여러 개라 tree 역할과 맞지 않는다).

### UX-09 그룹 편집

- 버린 대안: 이름만 바꾸는 인라인 편집(목업과 SPEC 은 부모 저장소·메모까지 고친다).

### UX-10 그룹 삭제

- 버린 대안: 그룹 기록만 지우기(목업은 워크트리를 함께 지우고, 남겨 두면 어느 그룹에도 속하지 않은 워크트리가 쌓인다).

## 2차 감사 (2026-12, 프로젝트·봇 이후)

프로젝트·봇·그룹 편집이 들어온 뒤(HEAD `18a7365`) 같은 네 렌즈로 다시 점검했다. 고치지 않고 기록만 한다. 항목 필드는 표면·렌즈(동작·외형·계약)·문제(근거)·제안·완료 조건·크기(S 약 30분, M 그 이상이면 나눔)·우선순위다. 결정은 `C:/tmp/gpd-bots/decisions.md` 1–51 과 [[30-specs/SPEC-bots]] 결정표를 사실로 두고, 결정과 부딪히는 제안은 `결정 재검토 제안`으로 따로 적는다.

### 방법과 본 화면

- 빌드: `npm run build` 성공. 앱은 `e2e/project-fixture.ts` 와 같은 격리(`GRAPH_PI_DATA_DIR`·`GRAPH_PI_WORKSPACES_DIR`·`PI_SESSIONS_DIR`·이전 외부 연결 픽스처 환경 변수, 가짜 `에이전트 런타임 --list-models`)로 Playwright 에서 띄웠다. 스크립트·캡처·접근성 트리는 `C:/tmp/gpd-bots/audit/` 아래(`run-audit.mjs` 의 rich·empty·send 세 모드, `shots/*.png`, `ax/*.yml`)에 있다. 픽스처는 프로젝트 3개(봇 있음·봇 시작 실패·삭제 실패), 프로젝트 그룹 2개, `프로젝트 없음` 그룹 1개, CLI 로 만든 질문(설명 없음·옵션 없음·`--multi`)이다.
- 본 화면: Bots 방(대화·질문 카드·빈 방·봇 시작 실패 배너·삭제 실패), `@` 메뉴, 사이드바 프로젝트 트리, 프로젝트 없음 첫 실행, 새 프로젝트(빈 제출 오류)·프로젝트 편집·프로젝트 삭제, 그룹 편집·그룹 삭제, 앱 설정 역할별 모델(목록 있음·에이전트 런타임 없음 로딩), 보드, 인스펙터 4탭, 대화, 오케스트레이션, 히스토리, `Ctrl K`, 대화 화면 전송.
- 못 본 화면: 실제 봇·허브 실행 중의 방(외부 터미널 관리 도구 픽스처라 전송은 실패만 봤다), 실제 외부 터미널 관리 도구로 진행되는 프로젝트·그룹 삭제의 진행·완료, 설정 저장 뒤 재시작.
- AX: 하네스 CLI 도움말·오류·출력을 임시 데이터 폴더(`C:/tmp/gpd-bots/audit/clidata`)에서 실행했고, `src/main/preset.ts` 지시문, `src/main/harness/resume.ts` 재개문, `src/main/bots/service.ts` 전달문, 시나리오 로그(`C:/tmp/gpd-bots/main-scenario-bots.log`, `scenario-bots-*.log`, `scn5-loop.log`)를 읽었다. 실제 외부 터미널 관리 도구 등록 상태는 외부 터미널 관리 도구의 `project list`·`repo list`·`worktree list` 로만 읽었다.

### 대기 12건 재판정

유지 9건, 폐기 3건이다. 유지 항목은 지금 코드 기준으로 문제·제안·완료 조건을 다시 썼다.

| ID | 판정 | 근거 | 다시 쓴 문제 | 제안 | 완료 조건 | 크기 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AI-02 | 유지(재작성) | `packages/harness/src/cli.ts:644` 가 옵션 설명을 항상 `''` 로 기록하고, `src/renderer/src/chat/QuestionCards.tsx:103` 이 `<b>{label}</b> — {description}` 을 그린다. 옵션 없는 `ask` 도 `ok` 로 기록된다(임시 데이터 폴더 실행). 캡처 `ax/01b-bots-p1-top.yml` 에서 옵션 없는 카드는 버튼이 0개다 | 모든 질문 카드 버튼이 `로그인 —` 처럼 빈 꼬리를 단다. 옵션 없는 질문은 사용자가 답할 방법이 없어 질문한 에이전트가 계속 기다린다 | 설명이 빈 옵션은 ` — ` 를 그리지 않는다. CLI `ask` 는 `--option` 이 없으면 종료 코드 2 로 거부한다(AX-02 와 같은 검증 경로) | `npm test` 에 `ask` 옵션 없음 거부 테스트가 있고 통과한다. 설명 없는 옵션 카드의 버튼 이름에 `—` 가 없다는 e2e 단언이 `e2e/bots-room.spec.ts` 에 있고 통과한다 | S | 높음 |
| AX-04 | 유지 | `packages/harness/src/cli-help.ts:273-277` 의 `show` 는 플래그가 없다. 작은 픽스처에서도 `show --project` 가 레코드 전체를 담은 약 3.9KB JSON 을 낸다. 허브 지시문은 답 확인을 이 출력에서 찾게 한다(`src/main/preset.ts` 질문 응답 확인 절) | 그룹이 자랄수록 허브·봇이 답 하나를 찾으려고 전체 JSON 을 읽는다 | `show --group <id> [--type <레코드 종류>] [--status <상태>] [--id <id>]` 필터. 인자 없는 `show` 는 그대로 | `node packages/harness/src/cli.ts show --group g1 --type question --status pending` 이 해당 레코드만 출력하는 테스트가 통과한다. `help show` 에 새 플래그가 나온다 | M | 중간 |
| AX-07 | 유지(재작성) | 역할 세션 지시문(`src/main/preset.ts:312-331` roleSystemPrompt)은 `say` 만 알려 주고 `show`·`ask`·`help` 를 말하지 않는다. 봇·허브·역할 지시문 어디에도 `help` 가 없다(`grep -n help src/main/preset.ts` 결과 없음). `--writer hub` 고정은 `프로젝트 없음` 그룹 지시문을 바꾸지 않는다는 결정 11 이라 범위에서 뺀다 | 역할 세션이 막히면 하네스 사용법을 스스로 찾을 길이 없다 | 세 지시문에 `<cli> help` 한 줄, 역할 지시문에 `show --group` 한 줄을 넣는다 | `src/main/preset.test.ts` 에 봇·프로젝트 허브·역할 지시문이 `help` 를 포함한다는 단언이 있고 `npm test` 가 통과한다 | S | 중간 |
| AI-03 | 유지(축소) | `src/renderer/src/chat/Composer.tsx:523` 상태 문구에 `role`·`aria-live` 가 없고, 전송 중에는 버튼만 잠긴다(`:525`). Bots 방도 버튼만 잠긴다(`src/renderer/src/views/BotsView.tsx:339`). 인라인 대화는 이미 `보내는 중…` 과 `role="alert"` 가 있다(`src/renderer/src/chat/InlineChat.tsx:63`, `:66`) | 대화 화면과 Bots 방에서 전송 중·전달됨·실패가 보조기술에 알려지지 않고 전송 중 표시가 없다 | 상태 문구에 `role="status"` 를 주고 전송 중에는 `보내는 중…` 을 보인다 | 대화·Bots 방의 상태 문구 요소가 `role="status"` 이고 전송 중 `보내는 중…` 이 보인다는 e2e 가 통과한다 | S | 낮음 |
| AI-04 | 유지(재작성) | 사이드바의 질문 대기는 선택한 그룹의 스냅샷만 본다(`src/renderer/src/shell/Sidebar.tsx:56` `pendingQuestionsOf(harness, null)`). 캡처 `ax/20b-search-click.yml` 에서 레거시 그룹을 고르면 로그인 그룹 머리의 질문 1건이 사라진다. Bots 탭 수는 선택한 프로젝트 방만 센다(`src/renderer/src/shell/ViewSwitch.tsx:98`) | 다른 그룹·다른 프로젝트의 에이전트 질문을 사용자가 놓친다 | main 이 그룹별·프로젝트별 대기 질문 수를 상태에 실어 그룹 머리·프로젝트 머리에 보인다 | 질문이 있는 비선택 그룹 머리에 대기 수가 보이는 e2e 가 `e2e/bots-project-sidebar.spec.ts` 에 있고 통과한다 | M | 중간 |
| UX-02 | 유지(재작성) | 그룹이 없거나 선택되지 않으면 `availability(null)` 이 `missing` 이라(`src/main/ipc.ts:311-313`) `이 그룹에 하네스 상태 파일이 없습니다`(`:323`)가 뜬다. 첫 실행 캡처 `shots/30-*.png` 에서 관측. 배너 요소에 역할이 없고(`src/renderer/src/shell/RailHeader.tsx:71`), 한 번 닫으면 main 의 `bannerDismissed` 가 재시작 전까지 모든 배너를 막는다(`src/main/ipc.ts:117`, `:318`, `:672`) | 첫 실행부터 오경보가 뜨고, 닫으면 외부 터미널 관리 도구 연결 끊김 같은 새 문제도 숨는다 | 그룹이 없으면 하네스 배너를 만들지 않는다. 배너에 `role="status"`. 닫기는 닫은 배너 종류만 숨긴다 | 그룹 0개로 시작한 e2e 에서 배너가 없다. `harness-missing` 을 닫은 뒤 `외부 연결 끊김` 가 보이는 e2e 가 `e2e/banner.spec.ts` 에 있고 통과한다 | S | 중간 |
| UX-04 | 유지 | [[30-specs/SPEC-ade]] §2 9번(`Ctrl` `+`/`-` 확대, 빈 곳 드래그 이동)이 앱에 없다. `src/renderer/src/styles/mock.css:187-188` 은 손 모양 커서·`is-panning` 을 주지만 `src/renderer/src/board/GraphCanvas.tsx:57` 은 `onClick` 만 받는다 | 커서가 끌 수 있다고 알리지만 끌리지 않는다 | 확대·이동을 넣는다. 나누면 ① 드래그 이동(S) ② `Ctrl` `+`/`-`/`0`(S) | 보드에서 드래그 후 그래프 `transform` 이 바뀌고 `Ctrl` `+` 뒤 배율이 커지는 e2e 가 통과한다 | M | 낮음 |
| UX-07 | 유지 | `src/renderer/src/shell/Sidebar.tsx:350` `nav-search` 에 `onClick` 이 없고 `Ctrl K` 도 반응이 없다(캡처 `shots/20-ctrl-k.png`). 검색 입력은 히스토리에 있다(`src/renderer/src/views/HistoryView.tsx:229`) | 보이고 포커스되는 버튼이 아무것도 하지 않는다 | 버튼과 `Ctrl K` 가 히스토리로 옮기고 검색 입력에 포커스한다 | 버튼 클릭·`Ctrl K` 뒤 히스토리 검색 입력이 포커스를 갖는 e2e 가 통과한다 | S | 중간 |
| UX-10 | 유지(재작성) | 그룹 삭제 경로는 생겼다(그룹 편집 → `그룹 삭제`, `ax/08-group-delete.yml`). 확인 대화상자는 이름·브랜치·없음만 보이고(`src/renderer/src/dialogs/GroupDeleteDialog.tsx:34-38`) 미커밋 변경·실행 중 세션을 보이지 않는다. 워크트리를 하나씩 지우다 하나가 실패하면 그 자리에서 멈춰 앞의 워크트리는 이미 지워진 채 그룹이 남는다(`:48-55`, `deleteRunningSessions: false`). [[30-specs/SPEC-ade]] §6 8번·상태 표(미커밋 여부 표시, `아무것도 제거되지 않았음을 명시`)와 다르다 | 사용자는 무엇이 남고 무엇이 지워졌는지 모르고, 미커밋·실행 중 워크트리 때문에 중간에 멈춘다 | UX-12 의 미커밋 정보로 행마다 경고를 보이고, 실행 중 세션 수를 보인다. 실패하면 지운 것·남은 것을 나눠 보인다 | 미커밋 워크트리가 있는 그룹의 삭제 대화상자에 경고가 보이는 e2e 가 통과한다. 두 번째 워크트리 삭제 실패를 흉내 낸 e2e 에서 지운 것·남은 것이 문구에 나온다 | M | 중간 |

| ID | 판정 | 근거 |
| --- | --- | --- |
| AX-05 | 폐기 | 프로젝트 그룹 허브는 `create-session` 결과에서 세션 id 를 받는다(`src/main/preset.ts:198` `result 에 session=<id> name=<표시 이름> worktree=<id>`). 역할 세션의 보고·전달문에도 세션 id 가 들어간다(`src/main/bots/service.ts` projectDeliveryText). `프로젝트 없음` 그룹은 결정 11 로 지시문을 바꾸지 않는다 |
| UX-03 | 폐기 | 접근성 트리의 Tab 순서 40단계에서 모든 버튼에 브라우저 기본 포커스 링이 보이고, 입력·선택에는 `box-shadow` 링이 있다(`src/renderer/src/styles/mock.css:125`). 보드 노드로 하는 선택은 사이드바 세션 행 버튼으로 같게 할 수 있고(`src/renderer/src/shell/Sidebar.tsx` 세션 행), 그래프는 그 보조 표현으로 `role="img"`·이름을 가진다(`src/renderer/src/board/GraphCanvas.tsx:55-56`) |
| UX-09 | 폐기(해소) | 그룹 머리 `⋯`(`<이름> 그룹 편집`)가 그룹 편집 대화상자를 연다. 캡처 `ax/07-group-edit.yml`(이름·프로젝트·메모·그룹 삭제) |

### 새 항목

높음 1, 중간 8, 낮음 1.

| ID | 표면 | 렌즈 | 문제(근거) | 제안 | 완료 조건 | 크기 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| UX-11 | 대화·인라인 대화 | 동작 | 대화 화면 전송이 터미널을 찾지 못한다. `pi:send`(`src/main/ipc.ts:693-702`)가 `groups.terminalFor(ref.groupId, ref.worktreeId)` 를 부르는데 `ref.worktreeId` 는 세션 cwd 경로이고(`src/main/ipc.ts:514`, `src/main/pi/lineage.ts:109`), `terminalFor`(`src/main/state/groups.ts:228-233`)는 워크트리 id 로 찾는다. 역할 세션 터미널(`sessionTerminals`)도 보지 않는다. 경로를 id 로 바꾸는 `terminalIdFor`(`src/main/ipc.ts:163-170`)가 이미 있다. 터미널을 기록한 픽스처에서 워크트리 세션·역할 세션 모두 `터미널을 찾을 수 없습니다`(캡처 `shots/40-send-s-leg.png`, `shots/40-send-impl-1.png`). 성공 경로를 검사하는 테스트가 없다 | `pi:send` 가 `terminalIdFor` 와 `sessionTerminals` 를 쓴다 | 터미널을 기록한 워크트리 세션·역할 세션·허브 세션에 전송하면 가짜 외부 터미널 관리 도구(이전 외부 연동 가짜 실행 파일)가 입력을 받고 상태가 `전달됨 · 터미널 입력 대기` 라는 e2e 3건이 통과한다 | S | 높음 |
| UX-12 | 워크트리 삭제 | 동작 | 워크트리의 미커밋 여부가 항상 `false` 라(`src/renderer/src/state/hooks.ts:116-117`, 주석 `외부 터미널 관리 도구 스냅샷에는 미커밋 여부가 없다`) 삭제 확인의 경고(`src/renderer/src/dialogs/DeleteWorktreeDialog.tsx:88-89`)가 절대 보이지 않는다. [[30-specs/SPEC-ade]] §6 8번은 미커밋 여부 표시를 요구한다. 프로젝트 삭제는 이미 `git status` 로 조회한다(`src/main/projects/delete-wire.ts:113-126`) | 삭제 확인을 열 때 main 이 그 워크트리의 `git status --porcelain` 을 조회해 넘긴다(프로젝트 삭제 조회 재사용) | 미커밋 파일이 있는 워크트리의 삭제 확인에 `미커밋 변경이 있습니다` 가 보이는 e2e 가 `e2e/worktree-delete.spec.ts` 에 있고 통과한다 | M | 중간 |
| UX-13 | 첫 실행 | 동작 | 기본 화면이 보드라(`src/shared/contract/app.ts:116` `view: 'board'`) 프로젝트·그룹이 없는 첫 실행에서 `빈 그룹 — 워크트리를 추가하세요.` 와 하네스 오경보가 보이고, [[30-specs/SPEC-bots]] 의 `프로젝트가 없습니다…` + `새 프로젝트` 안내는 Bots 탭을 눌러야 보인다(캡처 `shots/30-*.png`) | 프로젝트·그룹이 모두 없으면 Bots 화면으로 시작한다 | 빈 데이터 폴더로 띄운 e2e 에서 첫 화면에 `새 프로젝트` 버튼이 보인다 | S | 중간 |
| UX-14 | 워크트리 추가·새 세션 | 동작 | 저장소 목록이 외부 터미널 관리 도구에서 숨긴 저장소를 그대로 보인다. `WorktreeDialog.tsx:44` 는 외부 터미널 관리 도구의 `project list` 결과에서 앱의 현재 폴더 저장소만 뺀다. 이 PC 의 외부 터미널 관리 도구의 `project list` 80개 중 66개는 원본 저장소가 모두 숨김이다(외부 터미널 관리 도구의 `repo list` 의 `hiddenAt`; `repo` 11개, `graph-pi-smoke-*` 12개, `gpd-scn-*` 12개 등). 숨김 저장소는 시나리오·스모크·프로젝트 삭제가 남긴다(외부 터미널 관리 도구 CLI 에 제거 명령이 없다, AX-08 비고). 첫 항목이 기본 선택이다(`:45`) | 숨김 저장소(`repo list` 의 `hiddenAt`)를 목록에서 뺀다 | `src/renderer/src/state/project-tree.test.ts` 에 숨김 저장소만 가진 프로젝트가 빠지는 테스트가 있고 `npm test` 가 통과한다 | S | 중간 |
| UX-15 | 새 세션·워크트리 추가 | 동작·계약 | 사용자가 고르는 모델 목록이 세 출처다. 앱 설정은 `에이전트 런타임 --list-models`(`models:pi`, `src/renderer/src/dialogs/SettingsDialog.tsx:60`), 워크트리 추가는 `~/.pi/agent/models-store.json`(`models:list`, `src/renderer/src/dialogs/WorktreeDialog.tsx:56`, `src/main/pi/models.ts:15-20`, 이 PC 182개), 새 세션은 고정 4개(`src/shared/contract/index.ts:202-207`, 기본 `anthropic/claude-sonnet-4.5`, `src/renderer/src/dialogs/SessionDialog.tsx:44`). [[30-specs/SPEC-ade]] 결정표(새 세션 모델 목록: 실행 가능한 모델만)와 다르다. Q-A11 이 3단계로 넘긴 후보 | 두 대화상자도 `models:pi` 를 쓴다 | `grep -rn "MODELS\|models:list" src/renderer/src/dialogs` 결과가 없다. 새 세션·워크트리 추가 대화상자의 모델 목록이 가짜 `에이전트 런타임 --list-models` 출력과 같다는 e2e 가 통과한다 | S | 중간 |
| AX-10 | Loop 프리셋 | 동작 | Loop 프리셋이 `loop` 레코드 6개만 지시하고 하위 Goal 을 만들라고 하지 않는다(`src/main/preset.ts:82`, `:106`). `loop` 는 `--goal` 이 필요하다(`packages/harness/src/cli-help.ts`). 결정 49 의 `scripts/scenario-loop.mjs` 64행(하위 Goal 6개) 실패 | 단계 2 에 Loop 마다 `goal --parent-goal <그룹 Goal>` 로 하위 Goal 을 만들고 그 id 로 `loop --goal` 을 쓰라는 문장을 넣는다 | `src/main/preset.test.ts` 에 loop 지시문이 `--parent-goal` 을 포함한다는 단언이 있고 통과한다. `node scripts/scenario-loop.mjs` 가 `row64(하위 Goal 6개)=PASS` 를 출력한다 | S | 중간 |
| AX-11 | 질문 흐름 | 동작 | feature 프리셋은 결정을 `ask` 로 "한 번에" 보내라 하는데(`src/main/preset.ts:75`) `ask` 레코드 하나는 질문 하나라, 시나리오 허브가 질문 8건을 한 번에 만들고 턴을 끝냈다(`C:/tmp/gpd-bots/main-scenario-bots.log:5`). 답이 하나 기록될 때마다 재개문은 `이 답을 기준으로 계속 진행하세요`(`src/main/harness/resume.ts:31-32`)라서 나머지 7건이 대기 중이어도 진행하라고 읽힌다. 같은 프리셋의 `답변이 기록되기 전에는 워크트리·세션을 만들지 않는다` 와 부딪힌다 | 재개문에 같은 세션의 남은 대기 질문 수를 붙인다(`남은 질문 N건 — 모두 답을 받은 뒤 진행`) | `src/main/harness/resume.test.ts` 에 남은 질문 수 문장 테스트가 있고 `npm test` 가 통과한다 | S | 중간 |
| AX-12 | 프로젝트 메시지 | 동작 | `say --project <id> --to <없는 이름>` 이 `ok message …` 로 끝난다(임시 데이터 폴더 실행). 앱이 전달할 때 `받는 이름을 찾을 수 없습니다`(`src/main/bots/service.ts:182`)로 실패 처리하지만 보낸 봇·허브에는 알리지 않는다. 방에만 실패 줄이 보인다(캡처 `shots/01-*.png`) | 실패한 프로젝트 메시지는 보낸 세션에 실패 사유와 참가자 이름 목록을 전달한다 | `src/main/bots/service.test.ts` 에 받는 이름이 없으면 보낸 세션에 사유가 전달되는 테스트가 있고 `npm test` 가 통과한다 | S | 중간 |
| AI-06 | 질문 카드 | 동작·외형 | `ask --multi` 로 만든 다중 선택 질문도 옵션 하나를 누르면 그 하나로 답이 끝난다(`src/renderer/src/chat/QuestionCards.tsx:99` 클릭 즉시 답, `multiSelect` 미사용, 캡처 `ax/01b-bots-p1-top.yml`). 인스펙터·인라인·Bots 방 세 곳이 같은 컴포넌트를 쓴다 | `multiSelect` 이면 토글 + `답하기` 버튼 하나. 목업을 먼저 고친다(AGENTS 목업 우선) | 다중 선택 카드에서 두 옵션을 고르고 `답하기` 를 누르면 답에 두 값이 기록되는 e2e 가 통과한다 | M | 중간 |
| UX-16 | 화면 전환 탭 | 동작 | 탭의 `aria-label={item.label}`(`src/renderer/src/shell/ViewSwitch.tsx:129`)이 내용을 덮어 수 배지(예: Bots 대기 질문 수)가 접근 이름에 없다. 수는 `title` 에만 있다(`:135`) | `aria-label` 을 빼거나 수를 함께 넣는다 | `e2e/keyboard-tabs.spec.ts` 에 Bots 탭 접근 이름이 대기 질문 수를 포함한다는 단언이 있고 통과한다 | S | 낮음 |

### 처리 기록

새 항목을 고친 기록이다. 새 항목 표는 감사 시점 그대로 두고, 고친 뒤의 근거는 여기에 쌓는다. 리뷰 칸은 코디네이터가 채운다.

| ID | 커밋 | 증거 | 리뷰 |
| --- | --- | --- | --- |
| UX-11 | `64fe8bf` | `e2e/chat-send.spec.ts` 3건(워크트리 세션·역할 세션·허브 세션에 대화 화면에서 보내면 가짜 외부 터미널 관리 도구가 `terminal send --terminal <기록한 핸들> --text <보낸 글> --enter` 를 받고 상태가 `전달됨 · 터미널 입력 대기`), `src/main/state/groups.test.ts` 의 `sessionTerminalOf` 단위 테스트 5건. 고치기 전 코드에서 e2e 3건 모두 `터미널을 찾을 수 없습니다` 로 실패함을 확인했다 | PASS — 코드 리뷰(Haiku, 읽기 전용, 고치기 전 코드 복사본에서 e2e 3건 실패 재현). 차단 없음. 중간·낮음 지적은 아래 `리뷰 후속 관측` |
| AI-02 | `f235bba` | `packages/harness/src/cli-validate.test.ts` 의 `AI-02` 단위 테스트(`ask --group`·`ask --project` 의 `--option` 없음·값 없음·`""`·`"  "` 가 종료 코드 2·stderr `--option 값이 필요합니다 (선택지가 없는 질문은 사용자가 답할 수 없습니다)`·도움말 줄을 내고 `groups`·`projects` 폴더조차 만들지 않으며, 공백 라벨은 버튼이 되지 않음), `e2e/bots-room.spec.ts` 2건(설명 `''`·`'   '` 인 선택지의 접근 이름이 라벨뿐이고 `web — 프런트엔드` 는 그대로. 방·인스펙터·채팅 인라인 카드 모두). 고치기 전 코드에서 단위 테스트가 `명령이 실패하지 않았습니다: ask --group g1 --question q` 로, e2e 2건이 접근 이름 `공통` 버튼을 찾지 못해(`공통 —` 이었다) 실패함을 확인했다. 리뷰 후속 `39b6a06`: `description` 필드 없는 선택지도 라벨만(렌더 예외 방지), 목업 같은 규칙 | PASS — 코드 리뷰(Haiku, 읽기 전용, 고치기 전 `f263e31` 에서 단위 1건·e2e 2건 실패 재현). 높음·중간 없음. 낮음 4건은 `39b6a06` 에서 정리(작업일지 `리뷰 후속 정리`) |
| AX-04 | `b355e80` | `packages/harness/src/cli-show.test.ts` 21건(실제 CLI·임시 데이터 폴더): `show --group g1 --type question --status pending` 이 대기 질문 2건만 JSON 배열로 낸다, `--type`·`--status`·`--id` 단독·AND 조합, 맞는 것이 없으면 `[]`(exit 0), 필터 없는 `show` 는 스냅샷 객체 그대로, `show --project` 필터는 프로젝트 저장소 레코드만(project·groups 없음)이고 프로젝트 정의가 없으면 exit 1, 모르는 `--type`·종류에 없는 `--status`·상태 없는 종류(`list_item`·`audit`)·빈 값은 exit 2·무기록, 스키마 버전이 다른 상태 파일의 필터 출력은 exit 1, `help show` 가 세 플래그·허용 값·예시를 담고 예시가 모두 통과. `src/main/preset.test.ts` 가 허브(그룹·프로젝트)·봇 지시문의 새 필터 문구를 고정한다. 고치기 전 코드(`05cde87`)에서 21건 중 18건이 `알 수 없는 플래그: --type`(exit 2) 등으로 실패하고 필터 없는 `show` 2건·예시 1건만 통과함을 확인했다. 후속 `5cf05b0`(남은 지시문 안내 4곳), 리뷰 후속 `bc273d2`(필터 출력 경고를 stderr 로, 허브 답 확인에 `--id` 안내, 상태 값 목록 한 곳 `contract-values.ts`) | PASS — 코드 리뷰(Haiku, 읽기 전용, 기준 대비 필터 없는 출력 바이트 동일·기준 코드 18/21 실패 재현). 높음 없음. 중간 3건·낮음은 `bc273d2`·`9a8b878` 에서 정리(작업일지 `리뷰 후속`) |
| AX-07 | `4778dff` | `src/main/preset.test.ts` 새 테스트 3건. ① 봇·프로젝트 허브·역할 3종(planner·implementer·reviewer)의 지시문이 그 ctx 의 `cliPath` 와 붙은 실행 명령 `node "<cliPath>" help 로 전체 명령을`·`node "<cliPath>" help <명령> 으로 명령별 플래그·예시를` 를 담는다(세 지시문마다 다른 `cliPath` 를 써서 다른 문장의 우연한 `help` 로 통과하지 않는다). ② 역할 지시문이 `node "<cliPath>" show --group <그 ctx 의 groupId>` 와 `--type <종류> --status <상태> --id <id> 를 주면 필요한 레코드만 나온다` 를 담는다. ③ `프로젝트 없음` 그룹 허브 지시문에는 도움말 안내가 없다(결정 11 가드, 고치기 전에도 통과). 기존 단언은 하나도 지우거나 약하게 바꾸지 않았다. 고치기 전 코드(`9aa1c9a`)에서 ①이 `봇: 전체 명령 도움말(<cli> help) 안내 누락`, ②가 `planner: show --group <그룹 id> 누락` 으로 실패하고 19건 중 17건만 통과함을 확인했다. 봇·허브·역할 세 지시문 모두 고치기 전 코드에는 도움말·`show --group` 문장이 없음을 직접 호출로 확인했다 | PASS — 코드 리뷰(Haiku, 읽기 전용, 기준 `9aa1c9a` 에서 새 테스트 2건 실패 재현, 실제 CLI `help`·`help show`·`show --group g1 --type question --status pending|answered`·`--id` 실행 확인). 높음·중간 없음. 낮음 5건 중 문서 2건(작업일지 커밋 SHA, SPEC-hub-orchestration 의 역할 지시문 누락)은 코디네이터 문서 커밋에서 정리, 나머지는 아래 `리뷰 후속 관측 (AX-07)` |
| AI-04 | `78e8eb1`, 리뷰 후속 `68a2f1a` | `e2e/bots-project-sidebar.spec.ts` 새 테스트 `선택하지 않은 그룹·프로젝트 머리에도 질문 대기 수가 보이고, Bots 탭은 고른 프로젝트의 합을 센다(AI-04)`: 앱을 띄우기 전에 그룹 g2(프로젝트 p2)에 대기 1건·답한 1건, 프로젝트 p2 상태 파일에 봇의 대기 1건을 심고 p1·g1 을 선택한 채 확인한다 — g2 머리 `질문 1`(title `답을 기다리는 질문 1건`), p2 머리 `질문 2`, g1·p1·`프로젝트 없음` 머리에는 배지가 없고 Bots 탭은 `0`; p2 를 고르면 Bots 탭이 `2`; 앱이 떠 있는 동안 `프로젝트 없음` 그룹 g0 의 상태 파일을 새로 만들어 대기 1건을 넣으면 g0 머리에 `질문 1` 이 보이고 p1 에는 배지가 없으며 Bots 탭은 `2` 그대로. 단위 테스트 `src/main/state/question-counts.test.ts` 7건(pending 만 셈·프로젝트 합 = 프로젝트 범위 + 소속 그룹·바뀐 때만 true·그룹 이동·지운 그룹 제외). 목업 `5e59fad`(`node mock/_check.js` PASS). 고치기 전 `HEAD`(`9429d79`)에서 새 e2e 가 첫 단언에서 실패: `locator('.grp[data-group="g2"] .grp-head .grp-q')` `Expected: "질문 1"` `element(s) not found`(10초 타임아웃). 리뷰 후속(`68a2f1a`): 단위 테스트 3건 추가(`question-counts.test.ts` 10건 — 역순으로 끝난 두 읽기에서 늦게 시작한 값이 남음, 그룹·프로젝트 키 분리, 순번 없는 호출). e2e 2건 추가: 질문 카드에 답하면 그룹·프로젝트 머리 수와 Bots 탭 수가 줄어듦, 긴 이름(60자)·두 자리 수(`질문 12`·`질문 15`)에서 `.grp-q` 가 머리·사이드바 안에 있고 `⋯`·`b` 와 겹치지 않음(고치기 전 CSS 에서는 g1 머리의 배지 오른쪽 끝 695.1px 가 머리 오른쪽 끝 271.9px 를 넘어 실패 → `.grp-name` 줄어들게 고침). 상태 파일이 지워지면 그룹 수가 0 이 되는 단언을 기존 e2e 에 더함(고치는 줄을 빼면 `Expected: 0` · `Received: 1` 로 실패). `syncRoom` 재시도는 자동 테스트 없음 | PASS — 코드 리뷰(Haiku, 읽기 전용, 기준 `9429d79` 를 임시 worktree 로 빌드해 새 e2e 가 첫 단언 `.grp[data-group="g2"] .grp-head .grp-q` 없음으로 실패함을 재현). 높음·중간 없음. 낮음 10건 중 상태 파일 삭제 시 수 고정·동시 읽기 순서·`syncRoom` 재시도·계약 주석·답변 경로 e2e·긴 이름 배지 밀림·문서 표현 3건은 `68a2f1a`·`b44d9cc` 에서 고쳤고, 나머지는 아래 `리뷰 후속 관측 (AI-04)` |
| UX-02 | 목업 `ac35357`·`a71a09d`, 코드+테스트 `91d316d`·`df3f6a8` | 규칙은 [[30-specs/SPEC-ade]] `오류 표시`. 증거: `e2e/banner.spec.ts` 새 테스트 4건(그룹 0개에서 배너 없음, 하네스 배너를 닫은 뒤 외부 터미널 관리 도구 끊김 배너, 상태 파일이 생기고 사라질 때 닫았던 배너가 따라가고 빈 라이브 영역 높이가 0, 낯선 `kind`·빈 요청 무시)과 단위 `src/main/state/banner.test.ts` 14건·`harness-watch.test.ts` 6건. 고치기 전 `3c9f1b5` 에서 첫 두 e2e 가 `.banner` `Expected: 0` `Received: 1`, `Expected: "status"` `Received: ""` 로, 후속 흐름이 `91d316d` 에서 `#view-panel > .banner` `Expected substring: "하네스 상태 파일이 없습니다"` `element(s) not found` 로 실패했다. 게이트: `npm test` 804 pass, playwright 4개 spec 16 passed, `node mock/_check.js` PASS ids=88. 후속 2 `03eb11f` 에서 배열 `kind` 단언을 더해 허용 목록을 빼면 단위·e2e 가 실패함을 확인했다. | PASS(Haiku 리뷰 FAIL → 후속 수정 → 재리뷰 FAIL(좁음) → 후속 2. 코디네이터 확인 `f961934`: `npm test` 804 pass, build 0, 전체 playwright 73 passed 1 skipped 0 failed, 목업 PASS ids=88) |
| UX-07 | 목업 `9885d03`·`b0eb7c0`, 코드+테스트 `be32967`·`86ecae3`, 후속 2 목업·테스트·주석 `be20584` | 규칙은 [[30-specs/SPEC-ade]] `### 5. 히스토리 브라우저` 6항. 증거: `e2e/search-shortcut.spec.ts` 6건(보드에서 `검색` 버튼을 누르면 `#view-history` 가 보이고 `getByRole('textbox', { name: '히스토리 검색' })` 이 포커스를 가지며 화면 전환 탭으로 갈 때는 포커스가 입력으로 가지 않고 버튼이 `aria-keyshortcuts="Control+K Meta+K"` 를 가짐, body 에 포커스를 둔 채 `Control+K` 가 같은 결과, 이미 히스토리 화면에서 포커스를 옮겨 둔 뒤 `Control+K` 가 입력에 포커스하고 남은 검색어를 `selectionStart` 0·`selectionEnd` 전체 길이로 선택함, 한글 입력 모양(`key` `ㅏ`·`code` `KeyK`)에서도 동작, `새 프로젝트` 다이얼로그가 열려 있으면 `Control+K` 가 화면도 다이얼로그도 바꾸지 않음, Bots 입력에 초안을 쓴 채 `Control+K` 를 누르면 `#view-bots`·입력값·포커스가 그대로)과 단위 `src/renderer/src/shell/shortcuts.test.ts` 16건. 고치기 전 `d9c0968` 에서 e2e 5건 중 4건 실패: 버튼·`Control+K`·한글 흐름은 `locator('#view-history')` `Expected: visible` `element(s) not found`, 이미 히스토리 화면 흐름은 `getByRole('textbox', { name: '히스토리 검색' })` `Expected: focused` `Received: inactive`(다이얼로그 흐름은 아무 동작도 없으니 통과하는 가드다). 다이얼로그 e2e 는 후속 2(`be20584`)에서 포커스를 글 입력이 아닌 `취소` 버튼으로 옮기고 그 포커스를 단언한 뒤 `Control+K` 를 눌러 `inert` 분기만 시험한다. `be20584` 와 같은 작업 트리에서 `Sidebar.tsx` 의 `aside.closest('[inert]') !== null` 검사만 뺀 빌드는 이 e2e 를 `e2e\search-shortcut.spec.ts:176:49` `Error: expect(locator).toBeVisible() failed` `Locator: locator('#view-board')` `Expected: visible` `Error: element(s) not found` 로 실패시켰고(나머지 5건 통과), 되돌려 다시 빌드하면 6건 모두 통과했다. 리뷰 후속에서 `shouldOpenHistorySearch` 의 편집 요소 검사를 `return true` 로 바꾼 빌드는 Bots 초안 e2e 가 `locator('#view-bots')` `Expected: visible` `element(s) not found` 로, 단위 `글을 쓰는 요소(textarea·contenteditable·텍스트류 input)에서는 무시한다` 가 실패했고 되돌리면 통과했다. 게이트(`86ecae3`): `npm test` 820 pass, playwright 7개 spec 24 passed, `node mock/_check.js` PASS ids=88. 후속 2 게이트(`be20584`): typecheck exit 0, `npm test` 820 pass / 0 fail, build exit 0, playwright `e2e/search-shortcut.spec.ts e2e/dialog-focus.spec.ts e2e/bots-project-dialogs.spec.ts` 19 passed / 0 failed, `node mock/_check.js` PASS ids=88 | PASS(Haiku 리뷰 FAIL → 후속 수정 → 재리뷰 FAIL(남은 초안 경로·다이얼로그 테스트 분리) → 후속 2. 코디네이터 확인 `2974c30`: `npm test` 820 pass, build 0, 전체 playwright 79 passed 1 skipped 0 failed(`search-shortcut` 6건 포함), 목업 PASS ids=88) |
| UX-12 | 목업 `3fde040`·`e4b55e0`·`034eeba`, 코드+테스트 `737292b`·`8827222`·`55437f0` | 규칙은 [[30-specs/SPEC-ade]] `### 6` 8항. 증거: `e2e/worktree-delete.spec.ts` 새 7건과 단위 `src/main/git/worktree-changes.test.ts`·`src/main/harness/commands.test.ts`·`src/main/projects/delete-wire.test.ts`. 게이트: `npm test` 839 pass / 0 fail, 지정 spec 4개 실행 22 passed(전체 playwright 는 이 게이트에서 돌리지 않음), `node mock/_check.js` PASS ids=89. 상세·실패 증거·한계는 [[50-worklog/2026-12/2026-12-07]] `UX-12 워크트리 삭제 미커밋 경고`·`UX-12 재리뷰 후속` | PASS(Haiku 3차. 1차·2차 FAIL 지적을 고친 뒤. 코디네이터 전체 게이트는 작업일지 `리뷰와 코디네이터 확인 (UX-12)`) |
| UX-10 | 목업 `08f16a8`·`e1092c0`, 코드+테스트 `49f51be`·`eddfce2`·`0712a55`·`d962ead` | 규칙은 [[30-specs/SPEC-ade]] `### 6` 8항(그룹 삭제 문단)과 오류 표 `그룹 삭제 중 워크트리 삭제 실패`. 증거: `e2e/group-delete.spec.ts` 10건(미커밋 행 표시·실행 중 세션 수·둘째 워크트리 삭제 거부 시 지운 것·남은 것 문구와 셋째 미호출·다시 삭제하면 이어서 지움·선택돼 있던 그룹을 지우면 남은 그룹 선택·저장·마지막 그룹을 지우면 선택 비움·마지막 그룹을 지운 뒤 다른 프로젝트의 봇이 새 그룹을 만들면 그 그룹 선택·저장·보던 프로젝트 유지(저장된 `lastProjectId` 가 그대로, 봇 명령 경로로 그룹을 만듦)·낡은 저장 그룹 id 로 그룹 0개에서 시작해도 나중에 만든 그룹 선택·저장·3초 동기화 뒤 삭제의 사이드바 유령 행 없음·확인을 여는 것만으로 허브를 띄우지 않음)과 단위 `src/renderer/src/dialogs/group-delete.test.ts`·`worktree-changes.test.ts`·`src/renderer/src/state/group-ids.test.ts`·`selected-group.test.ts`·`src/main/projects/group-delete-preview.test.ts`. 게이트(`d962ead`): `npm test` 887 pass / 0 fail, 지정 spec 3개(`group-delete`·`bots-project-sidebar`·`bots-room`) 25 passed / 0 failed, 전체 playwright 96 passed / 1 skipped / 0 failed, `node mock/_check.js` PASS ids=89. 상세·기준 실패 증거·되돌려 본 증거·결정은 [[50-worklog/2026-12/2026-12-07]] `UX-10 그룹 삭제: 미커밋·실행 중 세션 경고와 부분 실패` | PASS(Haiku 3차, 1·2차 FAIL 은 후속 `eddfce2`·`0712a55`·`d962ead` 로 고침). 코디네이터 확인(`bf3e545`): build 0, 전체 playwright 96 passed / 1 skipped / 0 failed(`group-delete.spec.ts` 10건 ok), `npm test` 887 / 0, mock PASS ids=89 |
| UX-13 | 목업 `22cbb6f`, 코드+테스트 `1d49ba5`, 리뷰 후속 코드+테스트 `6d4684c` | 규칙은 [[30-specs/SPEC-bots]] `상태·오류 처리` 표 `프로젝트·그룹이 하나도 없는 채로 앱을 시작함` 행에만 있다. 증거: 새 `e2e/first-run.spec.ts` 4건(빈 데이터 폴더로 시작하면 Bots 탭이 활성이고 `새 프로젝트` 버튼이 보이며 보드 빈 그룹 안내·배너가 없고 누르면 대화상자가 열리고 저장된 화면이 `bots` 로 바뀜·저장된 화면이 보드여도 프로젝트·그룹이 없으면 Bots·프로젝트만 있으면 보드를 유지하고 설정을 바꾸지 않음·`프로젝트 없음` 그룹만 있어도 같음)과 단위 `src/renderer/src/state/start-view.test.ts` 3건. 리뷰 후속(`6d4684c`)으로 적재 중에 사용자가 누른 탭을 시작 규칙과 읽어 온 설정이 덮지 않게 했고 e2e 2건·단위 2건을 더했다(승인된 규칙에 한 문장 추가, 같은 SPEC 행). 기준 코드에서 앞의 2건이 `Locator: locator('#view-bots').getByRole('button', { name: '새 프로젝트' })` `Expected: visible` `Error: element(s) not found` 로 실패하고 나머지 2건은 통과한다. 빈 데이터로 시작하던 기존 e2e 8건이 보드 시작을 가정해 실패해 고쳤다(보드 탭을 눌러 연다, 단언은 그대로). 게이트(`6d4684c`): `npm test` 892 pass / 0 fail, `npm run build` exit 0, 전체 playwright 102 passed / 1 skipped / 0 failed, `node mock/_check.js` PASS ids=89. 상세·되돌려 본 증거는 [[50-worklog/2026-12/2026-12-07]] `UX-13 첫 실행 기본 화면`과 `리뷰 후속 수정 (UX-13)` | PASS(Haiku 2차, 높음·중간 0. 1차 PASS 낮음 7 중 L2·L3·L4·L6·L7 을 `6d4684c`·`a93fae2` 로 처리, 2차 낮음 4 중 규칙 문장 잔여는 코디네이터가 고침, 나머지는 `리뷰 후속 관측 (UX-13)`). 코디네이터 확인(`a93fae2`): build 0, playwright 102 passed / 1 skipped / 0 failed, npm test 892/0, mock PASS ids=89 |
| UX-14 | 목업 `9b614b4`, 코드+테스트 `bc9d30d`, 리뷰 후속 코드+테스트 `86afbbe`·`ccbce94` | 규칙은 [[30-specs/SPEC-ade]] `### 6` 3항에만 있다. 증거: 단위 `src/renderer/src/state/project-tree.test.ts` 2건(숨긴 저장소만 가진 프로젝트가 빠지는 계약 테스트 포함)·이전 외부 연동 모듈 `types.test.ts` 3건(`hiddenAt` 해석, 숨김 표시 부착, 숨기지 않은 첫 저장소 선택)과 `e2e/dialog-focus.spec.ts` 새 1건(숨긴 프로젝트가 목록에 없고 기본값도 아님). 숨긴 저장소 판정을 빼면(= 기준 동작) 단위 2건과 e2e 1건이 실패한다. e2e 실패 문구는 `Locator: …locator('.combo-val')` `Expected substring: "mixed-service"` `Received string: "smoke-run-7f3a · C:/repo/smoke-run-7f3a"` 이고, 첫 보이는 저장소 선택을 `repoIds[0]` 로 되돌리면 단위 1건이 `actual: 'r-hidden'` `expected: 'r-shown'` 으로 실패한다. 리뷰 후속(`86afbbe`)으로 `hiddenAt: 0` 을 보이는 저장소로 읽고, `repo list` 가 한 번 실패해도 직전 숨김 정보를 쓰며, 같은 `repoIds?.[0]` 를 쓰던 허브 `create-session`·프로젝트 서비스 조회도 숨기지 않은 첫 저장소를 쓰게 했다(단위 5건 추가). 재리뷰 후속(`ccbce94`)으로 `repo list` 가 성공하면 `project list` 가 실패해도 숨김 기억을 갱신하고, `repos` 배열이 없는 성공 응답은 기억을 지우지 않게 했다(단위 1건 추가·1건 보강). 게이트(`ccbce94` 기준): `npm test` 903 pass / 0 fail, `npm run build` exit 0, `node mock/_check.js` PASS ids=89. 전체 `npx playwright test` 는 UI 변경이 없어 이번 후속에서 돌리지 않았고, 코디네이터가 `2d265b0` 에서 103 passed / 1 skipped / 0 failed 로 확인했다. 상세는 [[50-worklog/2026-12/2026-12-07]] `UX-14 숨긴 외부 터미널 관리 도구 저장소 노출` | PASS(Haiku 2차, 높음·중간 0. 1차 FAIL 중간 1(`hiddenAt` 0) 과 낮음 6 은 `86afbbe`·`2d265b0`, 2차 낮음 5 는 `ccbce94`·`f4e87a6` 로 고침. 남은 관측은 `리뷰 후속 관측 (UX-14)`). 코디네이터 확인(`f4e87a6`): build 0, playwright 103 passed / 1 skipped / 0 failed, npm test 903/0, mock PASS ids=89 |
| UX-15 | 목업 `362fa61`, 코드+테스트 `487832e`, 리뷰 후속 목업 `9de3534`, 리뷰 후속 코드+테스트 `c302db6`, 재리뷰 후속 목업 `2478eb0`, 시작 때 미리 읽기 코드+테스트 `8b004ae` | 규칙은 [[30-specs/SPEC-ade]] 결정표 `모델 목록` 행에만 있다. 증거: 새 `e2e/model-lists.spec.ts` 3건(리뷰 후속으로 5건: 새 세션·워크트리 추가 요청 모델이 기본 `null`·선택 id 임을 확인, 상태 자리·`aria-describedby` 확인, 가짜 에이전트 런타임은 신호 파일을 기다림. 아래는 원 3건 설명)(가짜 `에이전트 런타임 --list-models` 표를 2초 늦게 내는 `GP_PI_BIN` 으로 새 세션 `<select>` 와 워크트리 추가 콤보의 선택지가 표와 정확히 같고 첫 선택이 `런타임 기본값` 임, 읽는 중에도 시작·추가가 켜져 있음, 에이전트 런타임을 못 찾으면 `모델 목록을 불러오지 못했습니다: 런타임 실행 파일을 찾을 수 없습니다` 가 두 대화상자에 `role="alert"` 로 뜨고 선택지는 `런타임 기본값` 하나임). 기준 동작(목업만 바꾼 `362fa61`)에서는 3건이 모두 실패했다: `Locator: locator('#dlg-s-models-loading')` `Expected: "모델 목록을 읽는 중입니다…"` `element(s) not found`. 새 세션 목록을 옛 고정 4개로 되돌리면 새 세션 테스트가 `Expected` 에 없는 `anthropic/claude-sonnet-4.5` 외 3개가 `Received` 에 더해져 실패한다(변이). `grep -rn "MODELS\|models:list" src/renderer/src/dialogs` 결과 없음. 게이트: `npm test` 903 pass / 0 fail, `npm run build` exit 0, `node mock/_check.js` PASS ids=89, `npx playwright test e2e/model-lists.spec.ts e2e/role-models.spec.ts e2e/dialog-focus.spec.ts` 11 passed. 전체 playwright 는 이 작업자가 돌리지 않았다. 리뷰 후속 게이트(`c302db6`): `npm test` 903 pass / 0 fail, `npm run build` exit 0, 전체 `npx playwright test` 108 passed / 1 skipped / 0 failed, `node mock/_check.js` PASS ids=91. 사용자 확인 2026-12-07: 목업 화면을 그대로 두고 앱 시작 때 목록을 한 번 미리 읽기로 했다(`8b004ae`, 새 e2e 1건 + 전역 가짜 에이전트 런타임, `void listPiModels()` 를 지우면 `Expected: 1` `Received: 0` 으로 실패). 게이트(`8b004ae`): `npm test` 903 pass / 0 fail, `npm run build` exit 0, 전체 `npx playwright test` 109 passed / 1 skipped / 0 failed, `node mock/_check.js` PASS ids=91. 상세는 [[50-worklog/2026-12/2026-12-07]] `UX-15 모델 목록 출처 통일` 의 `리뷰 후속 수정 (UX-15)`·`사용자 확인과 시작 때 미리 읽기 (UX-15)` | PASS(Haiku 3차: 높음 0·중간 1 — 문서 중복은 코디네이터가 고쳤다. 1차 FAIL(목업 상태 누락 등)·2차 FAIL(지시 원문 미확인·목업 선택 초기화)은 후속으로 고쳤다. 코디네이터 게이트(`b75f582`): `npm test` 903 pass / 0 fail, `npm run build` exit 0, 전체 `npx playwright test` 109 passed / 1 skipped / 0 failed, `node mock/_check.js` PASS ids=91) |
| AX-10 | `f19d7cb`, 리뷰 후속 `eadfb3a`, 재리뷰 후속 `59e020c`, 3차 리뷰 후속 `730df02`, 승인 범위 문장 `3ae0a32`, 5차 리뷰 후속 `c8c58f9`, 시나리오 판정 기준(고유 id·부모 연결) `cefe133` | 규칙은 [[30-specs/SPEC-hub-orchestration]] Loop 프리셋 흐름 3번(소유 규칙)에만 있다. 증거: `src/main/preset.test.ts` 7건(순서·프로젝트 그룹 소유·프로젝트 없음 소유·세션 규칙·허브 ask 규칙·Loop 두 변형에 audit 절차 없음·허브 명령 목록에 audit start 없음)과 `src/renderer/src/state/selectors.test.ts` 2건. 재리뷰 후속(따옴표·command 대기·허브 세션 id·pickGoal)의 문장과 실측은 [[50-worklog/2026-12/2026-12-08]] `리뷰 후속 수정 2 (AX-10)`, 3차 리뷰 후속(허브 판정 단계 제거)은 `리뷰 후속 수정 3 (AX-10)`, 프리셋 흐름 승인 범위 문장(⑧)은 `리뷰 후속 수정 4 (AX-10)`. ① `Loop 프리셋 지시문은 하위 Goal(--parent-goal)을 먼저 만들고 그 하위 Goal id 로 loop --goal 을 만들게 한다(AX-10)`: 두 변형 모두 `--parent-goal <허브 Goal id>` 가 `loop … --goal <하위 Goal id>` 보다 앞이고 Loop 가 하위 Goal id 에 붙는다(허브 Goal 에 붙으면 실패). ② 프로젝트 그룹은 `command --action create-session` → `goal --session <세션 id> --parent-goal <허브 Goal id>` → `loop --session <세션 id> --goal <하위 Goal id>` 순서와 `say --to <세션 id>` 전달. ③ 프로젝트 없음은 `--session <세션 id>` 없이 허브 소유 + 역할 지시에 `node '<cli 경로>'`(큰따옴표 없음)·그룹 id·하위 Goal id·Loop id·허브 세션 id(`echo $PI_SESSION_ID`). ④ 세션 규칙(`loop measure --group … --loop … --value …`, 허브에 say 로 보고, `goal complete` 와 audit 판정은 직접 하지 않는다)은 두 변형에 있고 셸이 해석하는 글자(`"`·백틱·`$`·`!`)가 없다. ⑤ 허브 지시문 2종에 질문 도구 없음·`ask` 규칙이 있고 봇·역할 지시문에는 없다. ⑥ `groupAggregate`·`pickGoal`: 허브 소유 하위 Goal(`parentGoalId`)이 허브 Goal 보다 앞에 있거나 더 최신이어도 그룹 Goal·인스펙터 Goal 은 허브 Goal 이다(`isTopLevelGoal`). ⑦ 허브·세션 지시 어디에도 `audit finish`·`audit start` 판정 절차가 없고 허브 명령 목록은 기존 `audit --goal --verdict` 줄만 둔다(완료는 앱 감사 에이전트가 검증하며 완료 주장 경로 정리는 별도 항목, 사용자 결정 2026-12-08). ⑧ `Feature·Loop 허브 첫 입력에는 프리셋 흐름이 승인 범위라는 문장이 있고 Manual 에는 없다(AX-10)`: 프로젝트 그룹·프로젝트 없음 두 변형의 첫 입력(`hubFirstPrompt`·`hubInitialPrompt`)에 `PRESET_SCOPE_LINE` 이 있고 셸 해석 글자가 없으며 Manual 에는 없다. 변이(각각 해당 테스트만 실패, 되돌리면 통과): `goal --session` 제거 → ②, `--value` 제거 → ④, `loop --goal <하위 Goal id>` 를 `<허브 Goal id>` 로 → ①·②, `HUB_ASK_RULE` 제거 → ⑤, `isTopLevelGoal` 의 `parentGoalId === null` 제거 → ⑥. 게이트: `npm test` 909 pass / 0 fail, `npm run build` exit 0, `npx playwright test e2e/inspector.spec.ts e2e/orchestration.spec.ts e2e/board-order.spec.ts` 3 passed. 임시 데이터 폴더 CLI 실측: `goal --session s1 --parent-goal <허브 Goal id>` 와 `loop --session s1 --goal <하위 Goal id>` 는 받아들여지고 레코드 `sessionId` 가 `s1` 이며, 그 하위 Goal 을 Audit 없이 `goal complete` 하면 종료 코드 1 로 거부된다. 시나리오 결과: 실제 모델(haiku xhigh) 회차별 표는 [[50-worklog/2026-12/2026-12-08]] `실제 모델 시나리오 (AX-10)`. 판정 기준을 고유 id·부모 연결로 바꾼 뒤 8회차(`526a865`)가 `subGoals=6 linkedLoops=6 worktrees=6` 로 row61·row64 PASS. 상세는 [[50-worklog/2026-12/2026-12-08]] `AX-10 Loop 프리셋 하위 Goal`·`리뷰 후속과 사용자 결정 (AX-10)` | PASS(Haiku 5차, 4차 조건부 PASS. 1~3차 FAIL 과 시나리오 5회차 FAIL 은 후속 1~5 로 해결). 코디네이터 게이트 `925ca6b`: build 0, playwright 109 passed · 1 skipped · 0 failed, `npm test` 914/0. 시나리오 8회차 `526a865` PASS. 남은 것은 아래 `리뷰 후속 관측 (AX-10)` |
| AX-12 | `835528a` | 고침. 규칙은 [[30-specs/SPEC-bots]] `상태·오류 처리` 표 `에이전트(봇·허브·역할 세션)가 보낸 프로젝트 메시지가 어떤 이유로든 전달에 실패함` 행에만 있다. 증거: `src/main/bots/service.test.ts` 새 테스트 9건 — `senderNoticeText: …`(전체 문자열 단언·줄바꿈 접힘), `deliver: 에이전트가 없는 이름으로 보낸 메시지는 실패를 기록한 뒤 보낸 세션에 사유와 참가자 이름 목록을 알린다(AX-12)`(실행 중 허브 `t-hub` 에 사유와 자신을 뺀 참가자 이름 목록, 기록이 알림보다 앞), `deliver: 보낸 세션이 꺼져 있으면 같은 세션으로 재개해 실패를 알린다(AX-12, 기존 전달 규칙)`(`impl-1` idle 을 `resume impl-1 …` 로), `deliver: 사용자가 보낸 글의 실패에는 알림이 없다(입력창·방에만 보인다)`, `deliver: 방에서 풀리지 않는 보낸 쪽(없어진 세션)에는 알릴 곳이 없어 알리지 않는다`, `deliver: 받는 쪽 터미널 전송 실패도 보낸 세션에 알리고 받는 이름은 참가자의 현재 이름이다(AX-12)`, `deliver: 같은 배치에서 꺼진 참가자는 한 번만 재개하고 이어서 오는 전송은 재개한 터미널로 보낸다(AX-12)`(두 순서 모두 `resume` 1회, 나머지는 `send t-new`), `deliver: 알림 전송이 실패하거나 던져도 로그만 남기고 나머지 메시지는 계속 처리한다(재시도 없음)`, `deliver: 결과 기록이 실패하면 알리지 않고, 다음 주기에 기록이 성공하면 한 번만 알린다(AX-12)`. 기존 테스트 3건(`deliver: 참가자에 없는 이름은 …`, `deliver: 받는 세션이 사라져 못 찾으면 …`, `deliver: 본문이 문자열이 아닌 손상 레코드만 …`)의 `h.log` 기대값은 알림 줄이 늘어 맞게 늘렸고(줄이지 않음), 알림이 같은 예외·기록 실패를 만나는 기존 2건은 `console.error` 만 가렸다. 변이(각각 해당 테스트만 실패, 되돌리면 통과): 알림 호출 삭제 → 위 새 테스트 중 `senderNoticeText`·사용자 글·없어진 세션 셋을 뺀 6건과 기존 3건, 배치 재개 맵 조회 삭제 → 같은 배치 재개 1건, 기록 실패 뒤 `continue` 삭제 → 기록 실패 1건. 게이트: `npm test` 945 pass / 0 fail, `npm run build` exit 0. e2e 는 돌리지 않았다. 상세는 [[50-worklog/2026-12/2026-12-09]] | 대기(코디네이터) |
| AI-06 | `f5f47cd`, 리뷰 반영 `5af3f7d`·`f31fe29`(마운트 가드 제거), 재리뷰 반영 `08d10de`, 2차 재리뷰 반영 `fb11a90` | 고침. 규칙은 [[30-specs/SPEC-hub-orchestration]] §8 다중 선택 문단에만 있다. 증거: `e2e/bots-room.spec.ts` 새 테스트 2건 — ① `다중 선택 질문 카드는 여럿을 고른 뒤 답하기로 카드 순서대로 답한다(AI-06)`: 선택지 3개(web·api·docs)와 `답하기`, 처음에는 `답하기` 비활성·모든 선택지 `aria-pressed="false"`; `docs` 클릭 뒤 `aria-pressed="true"`·`답하기 (1)` 이고 아직 답은 기록되지 않음(카드 유지, 답변함 0); 이어 `web` 클릭(누른 순서 docs→web) 뒤 `답하기 (2)` 로 제출하면 카드가 `답: web, docs` 로 바뀌고 `projects/p1/state.jsonl` 의 `q-multi` 최신 레코드가 `{"status":"answered","answer":{"저장소":["web","docs"]}}`(카드 순서). ② `다중 선택 답을 보내지 못하면 고른 선택지를 남기고 잠금을 풀어 다시 보낼 수 있다(AI-06)`: `harness:answer` 를 게이트로 바꿔 보내는 동안 선택지·`답하기` 가 모두 `disabled`, 게이트를 풀면 카드 안 `role="alert"` 에 `질문을 찾을 수 없습니다`, 카드와 `aria-pressed="true"` 두 개가 남고 `답하기 (2)` 가 다시 활성, 상태 파일에 answered 없음. 고치기 전 코드(`ada47bd`)에서 렌더러 3파일을 되돌려 빌드하면 ①은 `(여러 개 선택)`·체크박스·`답하기` 없이 선택지 버튼만 있어 첫 문장 단언에서, ②는 `답하기 (2)` 를 찾지 못해 타임아웃으로 실패함을 확인하고 되돌려 다시 빌드했다. 기존 단일 선택 e2e(`방의 질문 카드에서 선택지를 누르면 답이 기록되고 카드는 답변함으로 바뀐다`)는 그대로 통과한다. 게이트: `npm test` 945 pass / 0 fail, `npm run build` exit 0, `npx playwright test e2e/bots-room.spec.ts e2e/live.spec.ts e2e/sidebar-a11y.spec.ts e2e/bots-project-sidebar.spec.ts` 19 passed / 0 failed, `node mock/_check.js` PASS ids=95 sessions=35 worktrees=22 tasks=19 workers=12. 리뷰 반영(`5af3f7d`): 새 e2e 3건 — `다중 선택 답은 보내는 중 잠기고 성공하면 카드가 사라진다(AI-06)`(인스펙터 카드에서 docs→web 을 골라 `답하기 (2)` 를 누르면 보내는 동안 선택지·버튼이 잠기고 `harness:answer` 의 `answer` 는 카드 순서 `{저장소:['web','docs']}`, 성공 뒤 카드·오류 없음), `다중 선택 고른 것과 보내는 중 잠금은 화면을 옮겼다 돌아와도 남는다(AI-06)`(Bots 방에서 web·docs 를 고르고 보드↔Bots 를 오가도 `aria-pressed="true"`·`답하기 (2)`, 보내는 동안 옮겼다 와도 셋 다 잠김, 실패를 풀면 고른 것·카드는 남고 잠금만 풀림), `인스펙터 카드에서 답을 보내지 못하면 오류를 alert 로 알리고 답하기로 포커스를 돌린다(AI-06)`(`role="alert"`, 잠금이 풀린 뒤 `답하기 (2)` 가 포커스). 기존 실패 e2e 에도 `role="alert"`·포커스 단언을 더했다. `5af3f7d` 시점 e2e 5건 중 3건이 고치기 전 코드에서 실패했다: 기존 실패 e2e 는 `toBeFocused` `Expected: focused` `Received: inactive`, 화면 이동 테스트는 `aria-pressed` `Expected: "true"` `Received: "false"`, 인스펙터 실패 테스트는 `role` `Expected: "alert"` `Received: ""`. 성공 테스트와 첫 다중 선택 답변 테스트는 고치기 전에도 통과했다(3 failed / 2 passed). 되돌려 빌드하면 5건 모두 통과한다. 재리뷰 반영(`08d10de`): 보내기 오류를 카드 인스턴스 로컬 상태에서 질문 레코드 저장소(`CardPickState.errors`, 질문 index 별)로 옮겼다. `QuestionCards`·`BotsView` 의 로컬 오류 상태와 방 배너를 없애고, 단일 선택 실패도 같은 카드 안 `role="alert"` 로 남긴다. 다시 보내기 시작하거나 보내기에 성공하면 그 질문의 오류를 지운다. `answer`·`onAnswer` 는 `boolean` 대신 오류 문구나 `null` 을 돌려준다. 답은 기록됐지만 재개만 실패해 레코드가 `answered` 로 바뀐 경우(Bots 방)는 `AnswerError` 가 답변함 카드 안에 같은 오류를 보여 준다. AI-06 e2e 를 7건으로 늘렸다: 성공 뒤 저장소 비움(스텁이 답을 기록하지 않아 pending 인 카드가 화면 이동 뒤 다시 붙는데 선택·잠금·오류가 없음), 성공 요청 전 `expect.poll`, 실패 뒤 다시 보내기 시작할 때 오류가 사라짐, 보내는 중 화면을 옮긴 뒤 실패해도 새로 붙은 카드에 alert 와 선택이 남음, 단일 선택 실패 alert 가 화면 이동 뒤에도 유지, 한 카드의 질문 둘 중 하나가 실패해도 다른 질문의 선택이 남음, 성공 뒤 답변함 카드의 재개 실패 alert(`답은 기록했지만 세션을 이어 가지 못했습니다`). 인스펙터 실패 테스트에는 선택지가 화면 이동 뒤에도 유지되는 단언을 더했고(재리뷰 L-2), 기존 단일 선택 e2e 의 방 배너 단언은 없어 옮길 것이 없었다. 2차 재리뷰(`fb11a90`): 단일 선택도 다시 보내기 시작할 때 그 질문의 오류를 지우도록 `answerOne` 과 다중 `submit` 이 같은 `dropError` 를 쓴다. 단일 선택 실패 테스트는 게이트 스텁으로 다시 눌러 보내는 동안 카드 안 alert 가 0건인지, 게이트를 풀면 같은 문구가 다시 뜨는지 확인한다. `QuestionCards.tsx` 만 stash → 빌드하면 `expect(card.getByRole('alert')).toHaveCount(0)` 에서 1 failed, 되돌리면 통과한다. 게이트(`fb11a90`): `npm test` 945 pass / 0 fail, `npm run build` exit 0, `npx playwright test e2e/bots-room.spec.ts` 14 passed / 0 failed, `node mock/_check.js` PASS ids=95 sessions=35 worktrees=22 tasks=19 workers=12. 고치기 전 확인: `f31fe29` 렌더러 두 파일을 stash → 빌드 → 같은 e2e 7건 중 6 failed / 1 passed(성공 e2e 만 통과). 되돌려 빌드하면 7 passed. 성공 e2e 는 `{ok:true}` 스텁 응답이라 main 의 기록·푸시 성공 경로는 e2e 로 검증하지 않았다. 게이트(`08d10de`): `npm test` 945 pass / 0 fail, `npm run build` exit 0, `npx playwright test e2e/bots-room.spec.ts e2e/live.spec.ts e2e/sidebar-a11y.spec.ts e2e/bots-project-sidebar.spec.ts` 24 passed / 0 failed, `node mock/_check.js` PASS ids=95 sessions=35 worktrees=22 tasks=19 workers=12. 상세는 [[50-worklog/2026-12/2026-12-10]] | PASS-with-notes(DeepSeek 리뷰, M-1·M-2·L-2·L-3 반영). 재리뷰 지적 중간 1·낮은 8건을 `08d10de` 에서, 2차 재리뷰 낮음 3건을 `fb11a90` 과 이 행을 담은 docs 커밋에서 반영 |
| AI-03 | `cb6b5a9` | 고침. 규칙은 [[30-specs/SPEC-ade]] §3 5항과 [[30-specs/SPEC-bots]] `Bots 방` 입력 문단에 있다. 사용자 결정(2026-12-10, 원 결정): 대화·Bots 방 모두 상태 문구 하나를 `role="status"` 로 두고, 전송 중 `보내는 중...` 과 버튼 잠금, 성공하면 대화는 `전달됨 · 터미널 입력 대기`·입력 비움, Bots 방은 상태·입력 비움, 실패는 오류 문구. 성공 뒤 빈 입력이라 버튼이 비활성인 기존 규칙은 그대로 두고, 다시 입력하면 활성임을 확인한다(지시의 "성공 뒤 활성"은 철회). 증거: `e2e/chat-send.spec.ts` 새 테스트 `대화 화면이 보내는 중과 결과를 role=status 로 알리고 전송 버튼을 잠근다(AI-03)` 와 `e2e/bots-room.spec.ts` 새 테스트 `Bots 방도 보내는 중과 결과를 role=status 로 알리고 전송 버튼을 잠근다(AI-03)`. 두 테스트 모두 `{ok:true}` 와 실패 응답을 게이트로 붙잡아 전송 중 문구·버튼 잠금·성공/실패 문구·오류 클래스·초안 유지/해제를 확인한다. 고치기 전 코드(렌더러 두 파일 stash→빌드)에서 두 테스트 모두 첫 `role` 단언이 `Expected: "status"` `Received: ""` 로 실패함을 확인했다. 게이트: `npm test` 945 pass, `npm run build` exit 0, `npx playwright test e2e/chat-send.spec.ts e2e/bots-room.spec.ts` 19 passed, `node mock/_check.js` PASS ids=95. 후속 결정(2026-12-11) `4350075`: 전송 상태를 화면 공유 한 벌에서 세션·프로젝트별 저장소(`src/renderer/src/chat/send-status.ts`, `{text, kind, locked}` 와 `chatSendStatus`·`roomSendStatus`·`useSendStatus`)로 옮겼다. 대화는 보낸 세션 id, Bots 는 보낸 프로젝트 id 에 상태를 묶어 보내는 동안 다른 화면으로 옮겨도 그 화면의 상태·입력·버튼이 바뀌지 않고, 보낸 화면으로 돌아오면 진행·결과가 그대로 보인다. 입력을 비우는 것은 보낸 세션·프로젝트를 보고 있을 때만이며, Bots 초안은 전달 실패(`전달하지 못했습니다...`)에는 비우고 이름·사용자 오류에는 남긴다. 전송 시작 전 확인과 완료 시점 사이의 창은 남겨 두되, 저장소 쓰기는 컴포넌트 생존과 무관하게 일어나고 언마운트된 화면은 구독이 없어 다시 그리지 않는다. 증거: 새 e2e 3건 - `e2e/chat-send.spec.ts:195` `보내는 중에 다른 세션으로 옮겨도 그 세션에는 상태가 붙지 않고 결과는 보낸 세션에 남는다(AI-03)`, `:254` `보내는 중에 다른 화면에 갔다 와도 보내는 중 잠금과 문구가 남는다(AI-03)`, `e2e/bots-room.spec.ts:911` `보내는 중에 다른 프로젝트로 옮겨도 그 방은 잠기지 않고 초안이 남는다(AI-03)`. 고치기 전 코드(렌더러 두 파일 stash→빌드)에서 3건이 모두 실패했다: `e2e/chat-send.spec.ts:233` `Expected: ""` `Received: "보내는 중..."`, `:284` `Expected: "보내는 중..."` `Received: ""`, `e2e/bots-room.spec.ts:943` `Expected: ""` `Received: "보내는 중..."`. 되돌려 빌드하면 5 passed. 게이트(후속): `npx playwright test e2e/chat-send.spec.ts e2e/bots-room.spec.ts -g "AI-03"` 5 passed, 네 spec 25 passed, `npm test` 945 pass / 0 fail, `npm run build` exit 0, `node mock/_check.js` PASS ids=95. 상세는 [[50-worklog/2026-12/2026-12-11]] | 대기(코디네이터) - 후속 결정(2026-12-11) `4350075` 포함 |
| AX-11 | 대기(코디네이터) | 재개문이 같은 세션의 남은 대기 질문 수를 꼬리에 붙인다: `src/main/harness/resume.ts` 의 `resumePrompt(question, remaining)` · `src/main/harness/question-records.ts` 의 `pendingSiblings`(같은 정의 `countPending` 재사용) · `src/main/ipc.ts` 의 답 기록 경로가 그 수를 넘긴다. 허브 프리셋 단계 1(`src/main/preset.ts`)이 결정마다 `ask` 를 하나씩 남기게 바뀌고 [[30-specs/SPEC-hub-orchestration]] 189 에 형식 셋(답 있음·답 없음·남은 수)을 적었다. 단위 검사 6건과 e2e `e2e/chat-room.spec.ts:375`(답 뒤 남은 1건 → `아직 답을 기다리는 질문이 1건 남았습니다`, 마지막 답 → 기존 꼬리)로 확인. `npm test` 1109 pass·`npx playwright test` 178 pass·`node mock/_check.js` PASS. | 대기(코디네이터) |

#### 리뷰 후속 관측 (UX-11)

항목으로 아직 올리지 않았다. 올릴지는 사용자가 정한다.

- 전송 전 세션 상태 검사 없음(중간). **처리됨(2026-12-13)**: `pi:send` 가 보내기 전에 기록된 터미널의 화면(`terminal read` 의 `tail`)을 보고, 에이전트 런타임 입력창이 아니면 보내지 않고 재개 여부를 묻는다(재개하고 보내기·그대로 보내기·취소). 판정은 `isPiScreen`(`src/main/pi/screen.ts`), 재개는 역할 세션 `RoleResumer`·사용자 세션 `userResumeCommand` 두 경로다. 규칙은 [[30-specs/SPEC-ade]] `### 3. 채팅` 5항, 구현 흐름은 [[10-architecture/projects-and-bots#대화 화면 전송 (`pi:send`)]] — e2e `e2e/chat-send.spec.ts` 가 취소·그대로 보내기·재개·에이전트 런타임 화면·재개 실패·인라인 대화를 확인한다. 남은 한계: 120초 창 안에서 에이전트 런타임이 끝나면 묻지 않고, 종료 문구 없이 죽은 에이전트 런타임은 에이전트 런타임 화면으로 오판한다.
- 워크트리당 터미널 기록 하나(중간): `worktreeTerminals` 는 워크트리마다 하나라 같은 워크트리에서 `pi:start` 로 새 세션을 띄우면 기록이 덮어써지고, 이전 세션에 보낸 글이 새 세션 터미널로 간다(`src/main/ipc.ts` `recordLaunch`, `src/main/state/groups.ts` `setWorktreeTerminal`). **처리됨(2026-12-13)**: 앱이 워크트리에서 띄운 사용자 세션을 실행 요청 시각과 폴더로 짝짓기해 세션별 터미널로 기록한다(`src/main/pi/claim.ts` `claimLaunchedSessions`, `src/main/ipc.ts` `claimLaunches`). 같은 워크트리의 두 세션이 서로의 터미널로 가지 않고, 허브 명령(`remove-session`)도 세션 기록을 먼저 본다(`terminalIdFor`). 규칙은 [[30-specs/SPEC-ade]] `### 3. 채팅` 7항.
- 허브 폴더 실행이 허브 터미널을 덮어씀(낮음): 같은 허브 폴더에서 세션을 다시 띄우면 `hubTerminalId` 가 새 터미널로 바뀌어 이전 허브 세션의 전송이 새 터미널로 간다. 2026-12-13 변경은 워크트리 폴더 실행만 세션과 짝짓고 허브 폴더 실행은 그대로 둔다(범위 밖).
- 낡은 터미널 기록(낮음): `sessionTerminals` 에 닫힌 터미널 기록이 남아도 지우는 곳이 없어 전송·재개가 외부 터미널 관리 도구 오류로 실패한다. 답변 뒤 재개(`resumeAfterAnswer` 비프로젝트 경로)는 `resumeSession` 실패를 버려 새 실행으로 넘어가지 않는다. **처리됨(2026-12-13)**: 대화 전송이 기록된 터미널의 화면을 읽어(성공 응답의 `status: "exited"` 또는 `terminal_handle_stale`) 닫힘을 알면 그 기록을 지우고(`groups.forgetTerminal`) 대상에서 빼며, 보내기가 `terminal_not_writable` 로 실패해도 같은 판정으로 지운다. 확인 창의 `터미널에 그대로 보내기` 선택지도 기록이 닫혀 있으면 나오지 않는다. 같은 워크트리 두 세션이 한 터미널로 모이지 않도록 다른 세션의 기록과 같은 핸들은 세션 터미널로 쓰지 않는다. 규칙은 [[30-specs/SPEC-ade]] `### 3. 채팅` 5·7항, 구현 흐름은 [[10-architecture/projects-and-bots#대화 화면 전송 (`pi:send`)]] — e2e `e2e/chat-send.spec.ts` 가 닫힌 기록(대화·보드·확인 창 뒤 닫힘·사라진 핸들·다른 세션 기록)을 확인한다. `resumeAfterAnswer`(질문 답변 뒤 재개, `ipc.ts:1081`)는 이번 범위가 아니다 — 닫힌 기록을 지우는 곳은 아직 전송 경로뿐이다. 남은 범위: 전송 외 경로(질문 답변 뒤 재개·터미널 열기·삭제)의 닫힘 처리와 허브 폴더 실행의 `hubTerminalId` 덮어쓰기(위 낮음 항목)다.

#### 리뷰 후속 관측 (AX-07)

항목으로 아직 올리지 않았다. 올릴지는 사용자가 정한다.

- 자리표시 셸 해석(낮음): 도움말 문장의 `help <명령>` 을 에이전트가 따옴표 없이 그대로 셸에 붙이면 `<` 가 입력 리다이렉션으로 읽힌다(`src/main/preset.ts` `helpLine`). 다른 줄의 `<sessionId>`·`<내용>` 과 같은 표기라 새 종류의 위험은 아니다.
- 문구 고정 테스트(낮음): `src/main/preset.test.ts` 의 AX-07 단언이 `help 로 전체 명령을` 같은 문구 조각을 검사해 무해한 문구 변경에도 깨지고, 반복문 안 첫 실패에서 멈춰 세 지시문 누락을 한 번에 보고하지 않는다. 실행 가능성 자체는 `packages/harness/src/cli-help.test.ts` 가 맡는다.
- 윈도우 경로(낮음, 범위 밖): `src/main/ipc.ts` `harnessCliPath()` 가 `join` 으로 백슬래시 경로를 만들어 지시문의 `node "<cliPath>"` 에 들어간다. 큰따옴표로 감싸 bash 에서 동작함은 리뷰어가 확인했고, 테스트는 슬래시 경로만 쓴다.
- 역할 지시문의 `ask`: 재판정 범위에 따라 넣지 않았다. 역할 세션은 `help` 로 찾을 수 있다.

#### 리뷰 후속 관측 (AI-04)

항목으로 아직 올리지 않았다. 올릴지는 사용자가 정한다.

- 버전 불일치 상태의 수(낮음) 해결(`1ef2c09`, 2026-12-14): 상태 파일 버전이 맞지 않아도 `src/main/harness/bridge.ts` 스냅샷은 질문을 그대로 돌려주므로 그룹 머리에 `질문 N` 이 붙고 프로젝트 머리·`전체` 배지에도 더해졌다. 그 그룹을 골라도 렌더러 `pendingQuestionsOf`(`src/renderer/src/state/selectors.ts`)는 `availability !== 'ok'` 이면 빈 목록이라 카드가 보이지 않았고, Bots 방은 수와 달리 질문 줄을 그렸다. 이제 렌더러와 같은 문턱을 main 의 `visibleQuestions`(`src/main/state/question-counts.ts`) 한 곳에 두고, 수(`ipc.ts` `setGroup` 두 곳)와 방 그룹 범위(`bots/room.ts` `buildRoom`)가 그걸 쓴다. 프로젝트 범위 질문은 그대로다. 증거: 단위 `src/main/state/question-counts.test.ts`(`visibleQuestions` 가 `version-mismatch`·`missing` 에서 빈 목록, 그룹 0 은 프로젝트 합에 안 더함)·`src/main/bots/room.test.ts`(질문 줄만 빠지고 같은 그룹 메시지는 남음), e2e `e2e/chat-project-sidebar.spec.ts` 의 "버전이 다른 그룹의 질문은 그룹·프로젝트 머리와 `전체` 줄·방에 들어가지 않는다(AI-04)". 고치기 전 코드로 되돌려 빌드하면 같은 e2e 가 `Expected: "질문 1" / Received: "질문 2"` 로, 방 줄 단언(`toHaveCount(0)`)이 `Received: 1` 로 실패하고 단위 새 테스트도 `question:g1/q-g1` 이 남아 실패한다.
- 프로젝트 상태 파일 버전 불일치(낮음): 봇 질문 상태 파일(`readProjectSnapshot`)이 버전 불일치여도 알리는 곳이 없고 `전체` 방에 답할 수 있는 줄로 보이며 수에도 들어간다. 앱과 하네스 CLI 버전이 다를 때만 생긴다. 후속 후보: 숨김 + `role=status` 안내 한 줄(문구는 목업과 함께 확정). 버전이 다른 파일에 답을 쓰면 어떻게 되는지는 확인하지 않았다.
- 삭제 중·삭제 실패 프로젝트(낮음) **처리됨(2026-12-14, `후속-삭제중질문수`, `8ae805b`)**: 그 프로젝트의 그룹은 주기 대상(`src/main/state/pump-targets.ts` `pumpGroupIds`)에서 빠져 수가 마지막 값에 머물렀고, 삭제가 실패한 채 남으면 틀린 `질문 N` 이 보일 수 있었다. 이제 `src/main/state/question-counts.ts` `snapshot` 이 `deleting !== null` 인 프로젝트와 그 소속 그룹의 수를 싣지 않아 그룹·프로젝트 머리와 `전체` 합계에서 빠진다. 저장한 수는 남겨 두어 삭제가 취소되면(`deleting` → null) 다시 보인다. 증거: 단위 `src/main/state/question-counts.test.ts` 가 삭제 중 프로젝트의 그룹·프로젝트 수가 빠지고 정상 프로젝트가 그대로이며 취소 시 복원됨을 확인하고, e2e `e2e/chat-project-sidebar.spec.ts` 의 "삭제 중·삭제 실패 프로젝트의 질문은 그룹·프로젝트 머리와 `전체` 줄의 수에 들어가지 않는다(후속-삭제중질문수)" 가 삭제 실패 프로젝트의 그룹을 골라 `harness:snapshot` 이 상태를 다시 읽어 질문 카드가 그려진 뒤에도 그룹·프로젝트 배지와 `전체` 수에 0 을 확인한다. 고치기 전 코드로 빌드하면 같은 e2e 가 `locator('.grp[data-group="g2"] .grp-head .grp-q')` `Expected: 0 / Received: 1` 로, 단위 새 테스트가 삭제 중 그룹·프로젝트 수가 남아 `deepStrictEqual` 로 실패한다.
- 삭제 중 프로젝트의 질문 카드·답변(낮음): 삭제 실패 프로젝트의 그룹을 선택하면 질문 카드는 그려지는데 배지는 0이다. `harness:answer` 에는 삭제 중 가드가 없어 답하면 질문한 세션을 재개하려 한다. 후속 후보: 삭제 중 프로젝트에서 카드 숨김과 답변 거부를 함께 다룬다.
- 정의 없는 그룹(낮음): 그룹 정의(`groups.json`) 없이 세션·하네스에서만 알게 된 `프로젝트 없음` 그룹은 세지 않는다. SPEC §8 에 그렇게 적었다. 이런 그룹이 실제로 생기는 경로는 확인하지 못했다.
- 시작 직후 Bots 탭 `0` 단언(낮음): 새 e2e 의 첫 Bots 탭 `0` 단언은 상태가 오기 전 기본값과 같아 혼자서는 빈 통과가 가능하다. 뒤 단언(`2`)이 실제 합계를 확인한다.

#### 리뷰 후속 관측 (UX-02)

항목으로 아직 올리지 않았다. 올릴지는 사용자가 정한다.

- 일시 실패 한 번의 배너(중간): 외부 터미널 관리 도구 확인이 한 번만 실패해도 `외부 연결 끊김` 배너가 뜨고 다음 확인에서 사라진다. 상태 pill 은 그동안 `외부 터미널 관리 도구 확인 중` 이다. SPEC 수용기준 3(호출이 실패하면 배너가 뜨고 마지막 성공 값이 유지된다)과 같은 기존 규칙이라 고치지 않았다. 디바운스는 폴러 의미를 바꾼다. **처리됨(2026-12-14, `후속-배너깜박임`, `405b9ba`)**: 이번 실행에서 성공한 뒤 2회 연속 실패해야 끊긴 것으로 보고, 성공이 한 번도 없으면 첫 실패부터 끊긴다. 판정은 이전 외부 연동 모듈 `health.ts` 하나가 만들고 배너·pill·실행 버튼이 함께 따르므로 일시 실패 한 번에는 배너가 뜨지 않고 pill 도 `연결됨` 그대로다. 수동 `다시 시도` 도 확인 한 번으로 센다. 검증: 이전 외부 연동 모듈 `health.test.ts` 6건(고치기 전 코드에서 2건 실패), `e2e/banner.spec.ts` 의 끊김 테스트가 배너와 함께 pill `외부 터미널 관리 도구 연결 없음` 을 확인, 전체 `npx playwright test` 159 pass / 1 skip / 0 fail.
- 닫기 키의 그룹(낮음): 닫기 요청은 종류만 보내고 그룹은 main 의 `lastGroupId` 로 정한다. 그룹을 바꾸는 요청과 닫기가 겹치면 다른 그룹의 키를 기억할 수 있다.
- 닫기 요청 실패(낮음): 렌더러는 닫기 버튼을 누르면 먼저 화면에서 배너를 숨긴다. main 요청이 실패하면 기억되지 않아 다음 상태 푸시에서 배너가 돌아온다.
- 겹친 상태 계산(낮음): `statusOf` 호출이 겹치면 먼저 시작한 계산이 늦게 끝나 오래된 하네스 판정을 마지막으로 밀 수 있다. 다음 변화 때 바로잡힌다.
- 읽기 일시 오류(낮음): `src/main/harness/bridge.ts` 는 상태 파일 읽기 오류를 모두 `missing` 으로 본다. `syncGroup` 은 읽기 전에 mtime 을 기록하므로, 일시 오류 한 번이면 다음 파일 변화까지 `하네스 상태 파일이 없습니다` 배너가 남을 수 있다.
- 검증 범위(낮음): `ok` → 버전 불일치, 그룹 전환에 따른 배너 변화는 단위 테스트(`harness-watch.test.ts`)만 다룬다. e2e 는 없다.

#### 리뷰 후속 관측 (UX-07)

항목으로 아직 올리지 않았다. 올릴지는 사용자가 정한다. 첫 항목(초안 소실)은 후속 작업으로 처리했다.

- 화면 전환 때 초안 소실(높음으로 지적됨): 채팅·Bots·인라인 대화의 입력 초안은 컴포넌트 로컬 상태라, 화면이 바뀌면 사라진다(`src/renderer/src/views/BotsView.tsx:32`, `src/renderer/src/App.tsx:93-95`). 내비 탭·`검색` 버튼에서도, 포커스가 입력 밖일 때의 `Ctrl K` 에서도 같다. UX-07 은 입력 안의 `Ctrl K` 만 무시하고, 입력 밖은 내비 탭과 같은 화면 이동으로 정했다(SPEC-ade §5 6항). 초안을 화면 사이에 보존하는 것은 그때 범위 밖이라 고치지 않았다. **처리됨(2026-12-13, `후속-입력초안`, `e734050`)**: 초안을 세션·방별 모듈 저장소(`src/renderer/src/chat/drafts.ts`)에 메모리로 두어 내비 탭·`검색`·`Ctrl K` 로 화면이 바뀌어도 그 세션·방의 초안이 남고(앱을 다시 시작하면 사라진다), 보드 인라인 대화와 채팅 입력창은 같은 세션의 초안을 함께 쓴다. 보내기 성공 시 보낸 대상의 초안만 지우고(보내는 동안 더 쓴 글은 유지), 실패·취소·확인 창 닫기에서는 남긴다. 초안을 다시 열면 커서는 끝·`@` 후보 메뉴는 닫힌 채로 시작한다. 검증: `e2e/chat-drafts.spec.ts` 5건, 전체 `npx playwright test` 157 pass / 1 skip / 0 fail.
- 화면 전환 알림(낮음): 버튼·단축키로 히스토리 화면이 되어도 화면 전환을 알리는 live region 은 없다. 포커스가 검색 입력으로 가므로 보조기술은 입력 이름을 읽는다.
- 버튼 접근 이름(낮음): `검색` 버튼의 접근 이름·배치는 UX-08 소관이라 손대지 않았다.
- 실제 입력기·OS 확인(낮음): 한글 입력 상태는 `key` `ㅏ`·`code` `KeyK` 를 합성한 이벤트로만 확인했다. 실제 Windows 한글 IME 와 macOS `⌘K` 는 사람이 확인하지 않았다.

#### 리뷰 후속 관측 (UX-12)

항목으로 아직 올리지 않았다. 올릴지는 사용자가 정한다.

- 사이드바·보드 미커밋 표시(중간): 사이드바 `wt-dirty`(`src/renderer/src/shell/Sidebar.tsx`)와 보드 카드(`src/renderer/src/board/NodeCard.tsx`)는 여전히 `WorktreeView.dirty`(`src/renderer/src/state/hooks.ts`, 항상 `false`)를 읽는다. 이번 수정은 삭제 확인 대화상자만 main 에 물어본다. **처리됨(2026-12-13, `후속-미커밋표시`, `6a17c40`)**: main 이 10초마다(그룹을 바꾸면 즉시) 선택된 그룹의 워크트리만 `git status --porcelain` 으로 읽어 `worktree-changes` 푸시로 보내고, 렌더러 `useVisibleWorktrees` 가 그룹 맵의 `dirty` 만 `WorktreeView.dirty` 로 쓴다. `git status` 는 `GIT_OPTIONAL_LOCKS=0` 으로 index.lock 을 잡지 않고, 앞선 훑기가 끝나기 전에는 건너뛰며 git 호출은 동시 2개다. 실패·폴더 없음·git 저장소 아님은 표시하지 않는다. 검증: `src/main/git/dirty-poller.test.ts` 7건, `e2e/worktree-dirty.spec.ts` 2건(생성·커밋·삭제로 나타남·사라짐, git 아닌 폴더 없음), 전체 `npx playwright test` 159 pass / 1 skip / 0 fail, `npm test` 1056 pass.
- 상세 미커밋 줄 없음(낮음): 보드 인스펙터의 워크트리 상세에는 미커밋 여부 줄이 없다. 이번 범위는 사이드바·보드 카드 표시뿐이다.
- 강제 삭제 선택지(낮음): 이 대화상자의 삭제는 `--force` 를 쓰지 않아 미커밋 변경이 있으면 외부 터미널 관리 도구가 거부할 수 있다. 거부 뒤 강제로 지우는 선택지는 없다. 외부 터미널 관리 도구의 실제 거부 문구·종료 코드는 재지 않았다(`git worktree remove` 의 거부와 외부 터미널 관리 도구의 `worktree rm --help` 의 `--force` 설명이 근거).
- 무시 파일(낮음): `.gitignore` 로 무시된 파일은 미커밋으로 세지 않는다. 지우면 사라지지만 경고하지 않는다.
- 천장 경로 표기(낮음, 추정): `GIT_CEILING_DIRECTORIES` 에 넘기는 부모 경로는 realpath 가 아니다. 정션·짧은 이름·드라이브 문자 대소문자 차이로 git 이 천장을 다른 경로로 보면 빈 `.git` 폴더에서 위쪽 저장소를 읽는 틈이 다시 열릴 수 있다. 재현하지 않았다.
- 테스트 공백(낮음): gitdir 이 천장 바깥에 있는 워크트리, `delete-wire.ts` 의 실행 실패(code -1) 문구 변화(`git: ` 접두가 빠짐), 폴더 없음(`absent`) e2e 는 단언하지 않는다. 실제 git 테스트 일부는 영어 git 문구(`not a git repository`)에 기대어 번역된 git 에서 실패할 수 있다.
- 프로젝트 삭제의 다른 git 호출(낮음, 범위 밖): `src/main/projects/delete-wire.ts` 의 브랜치 조회·삭제 `git -C <repoPath>` 는 천장을 쓰지 않는다. 저장소 경로는 사용자가 등록한 git 저장소라 위험은 작다.
- 목업 사용자 확인: 2026-12-07 사용자가 확인했다(아래 `사용자 확인과 결정 (2026-12-07)`).

#### 리뷰 후속 관측 (UX-10)

항목으로 아직 올리지 않았다. 올릴지는 사용자가 정한다.

- 허브 미기동 e2e 의 한계(낮음): `e2e/group-delete.spec.ts` 의 `삭제 확인을 여는 것만으로 …` 는 미리보기 답이 온 뒤 외부 터미널 관리 도구 호출 로그를 한 번 읽는다. 핸들러가 답 뒤에 비동기로 허브를 띄우게 바뀌면 잡지 못한다. 배선 단위 테스트는 없다.
- 자동 선택과 보던 프로젝트(낮음): 상태를 따라 고른 그룹이 다른 프로젝트 소속이면 `lastProjectId`(보던 Bots 방)와 선택 그룹의 소속이 갈릴 수 있다. 보던 방을 바꾸지 않으려고 일부러 둔 것이다.
- 확인 중 타임아웃 없음(낮음): 미커밋·실행 중 세션 확인 답이 오지 않으면 `삭제` 는 계속 막히고 취소만 된다.
- 미리보기 스캔 비용(낮음): `group:delete-preview` 는 열 때마다 세션 폴더를 새로 훑고 스캔 캐시를 갱신한다. 사용자 상태는 바꾸지 않는다.
- 테스트 공백(낮음): 프로젝트 삭제로 여러 그룹이 한 번에 빠지는 경우의 선택 이동 e2e 가 없다. `mock/_check.js` 는 새 목업 상태를 문자열 포함으로만 본다. e2e 의 `HARNESS_CLI` 경로가 `process.cwd()` 에 기댄다.
- 외부 터미널 관리 도구 실제 거부 문구(낮음): 부분 실패 문구의 거부 사유는 가짜 외부 터미널 관리 도구로만 확인했다. 실제 외부 터미널 관리 도구가 미커밋 워크트리 삭제를 거부할 때의 문구는 재지 않았다([[90-reference/ux-ax-audit]] `리뷰 후속 관측 (UX-12)` 와 같은 한계).
- 목업 사용자 확인: 2026-12-07 사용자가 확인했다(아래 `사용자 확인과 결정 (2026-12-07)`).

#### 리뷰 후속 관측 (UX-13)

항목으로 아직 올리지 않았다. 올릴지는 사용자가 정한다.

- 적재 전 보드 깜박임(낮음): **처리됨(2026-12-14, `4bbe477`)**: AppState `startupLoaded` 가 서기 전(시작 상태·설정 읽기 완료, 읽기 실패도 완료로 본다)에는 `.views` 본문 섹션과 topbar 제목·설명·`워크트리`·`새 세션` 버튼을 그리지 않는다. 뷰 탭·사이드바는 그대로 보이고, 적재 중 누른 탭 선택은 유지되며, 설정 읽기에 실패하면 기본 설정으로 본문을 그린다(빈 화면 없음). 증거: `e2e/first-run.spec.ts` 새 2건 — `상태·설정을 읽기 전에는 화면 본문과 상단 제목·버튼을 그리지 않는다`(설정 읽기를 붙잡고 reload: `.views section`·뷰 4개·topbar 제목·버튼 0, 푼 뒤 `#view-chat`·제목 `대화`), `설정을 읽지 못하면 적재를 끝내고 기본 설정(보드)으로 본문을 그린다`(`app:settings:get` 이 던지게 하고 reload: `#view-board`·제목 `상태 보드`). 고치기 전 코드에서는 첫 테스트가 `Expected: 0` `Received: 1`(`locator('.views section')`, `e2e/first-run.spec.ts:196`)로 실패했다. 게이트: `npm test` 1069 pass / 0 fail, `npm run build` exit 0, 전체 `npx playwright test` 161 passed / 1 skipped / 0 failed. 눈으로 확인하거나 시간을 재지는 않았다.
- 첫 실행에서 저장한 Bots 가 남음(낮음, 설계대로): 시작 규칙이 저장한 `view: 'bots'` 는 뒤에 프로젝트를 만들어도 남아 다음 실행도 Bots 로 열린다. view 는 마지막 화면이고 Bots 가 이 앱의 주 화면이라 그대로 두었다.
- 같은 화면 재선택도 선택으로 기록(낮음): 적재 중 이미 보이는 보드 탭을 다시 눌러도 `pickedView` 가 기록되어 시작 규칙을 건너뛴다. 사용자 동작이라 틀린 기록은 아니다.
- e2e 적재 완료 신호(낮음): `e2e/first-run.spec.ts` 의 적재 중 클릭 테스트는 외부 터미널 관리 도구 알약 `외부 터미널 관리 도구 연결됨` 을 적재 완료 신호로 쓴다. 그 사이 상태 푸시가 오면 덮어쓰기 검사 전에 단언이 지나갈 수 있다. 정상 경로에서는 같은 배치라 막혀 있다.
- 테스트 공백(낮음): settings 를 읽지 못한(null) 경로의 단위 테스트는 없다. e2e `설정을 읽지 못하면 적재를 끝내고 기본 설정(보드)으로 본문을 그린다`(`4bbe477`)가 읽기 실패 뒤 시작 규칙을 건너뛰고 기본 설정으로 그리는 것까지 확인한다.
- 설정 적재의 다른 필드(낮음, 기존): 적재 중 바꾼 다른 설정 필드는 읽어 온 옛 값에 덮일 수 있다. 이번에는 화면(view)만 지켰다.
- 읽기 실패 시 Bots 로 시작(낮음): `groups.json`·`projects.json` 을 읽지 못하면 목록이 비어 시작 규칙이 Bots 로 옮기고 저장한다. 데이터는 지우지 않고, 실패는 main 콘솔에만 남는다.
- 범위 밖: 실행 중 마지막 프로젝트·그룹을 지워도 화면을 옮기지 않는다. 프로젝트는 있고 그룹이 없을 때의 보드 빈 상태는 다루지 않았다.
- 목업 사용자 확인: 2026-12-07 사용자가 확인했다(아래 `사용자 확인과 결정 (2026-12-07)`).

#### 리뷰 후속 관측 (UX-14)

항목으로 아직 올리지 않았다. 올릴지는 사용자가 정한다.

- 혼합 프로젝트의 경로와 저장소(낮음): 경로로 저장소를 찾는 곳(`src/main/projects/wire.ts` `repoIdOfPath`·`외부 저장소 참조`)은 `project.path` 와 숨기지 않은 첫 저장소 id 를 짝짓는다. `project.path` 가 숨긴 저장소 경로면 둘이 다른 저장소를 가리킬 수 있다. 저장소별 경로(`repo list` 의 `path`)로 맞추는 것은 하지 않았다.
- 모두 숨긴 프로젝트(낮음, 규칙대로): 허브 `create-session` 과 프로젝트 서비스의 저장소 조회는 모두 숨긴 프로젝트에서 이전처럼 첫 저장소를 쓴다.
- 첫 성공 전 창(낮음): 앱을 켠 뒤 `repo list` 가 한 번도 성공하지 못하면 숨긴 프로젝트가 목록에 보인다.
- 폴링 비용(낮음): 폴링과 워크트리 생성마다 `repo list` 를 한 번 더 부른다(`project list` 와 병렬). 기준 시간을 재지 않았다.
- 테스트 공백(낮음): `listProjectsWithHidden` 래퍼와 `create-wire.ts` `resolveRepoId` 는 단위 테스트가 없다. 조합과 경로 매칭은 순수 함수로 고정했다. e2e 는 스냅샷 픽스처의 `hiddenRepoIds` 를 손으로 적어 main 의 `repo list` 읽기를 거치지 않는다.
- 목업 사용자 확인: 2026-12-07 사용자가 확인했다(아래 `사용자 확인과 결정 (2026-12-07)`).

#### 리뷰 후속 관측 (UX-15)

- 새 세션에서 고른 모델이 실행에 쓰이지 않고(이전 외부 연동 모듈 `agents.ts` 가 에이전트 런타임에 `--model` 을 붙이지 않음), 워크트리 추가의 모델 칸도 실행에 쓰이지 않았다(`worktree:create` 가 `model` 을 버렸다). 사용자 결정으로 목록 항목 `후속-새세션모델`·`후속-워크트리시작` 이 됐다.
- `후속-새세션모델` 해결(`e5001da`, 2026-12-13): 새 세션에서 고른 모델이 외부 터미널 관리 도구의 `agent launch --model <id>` 로 실행에 전달된다(`런타임 기본값` 이면 `--model` 없음). 워크트리 추가의 모델 칸도 실행에 쓰인다: 첫 프롬프트를 적으면 그 모델로 에이전트 런타임을 시작한다(`후속-워크트리시작` 해결, `f3c350c`).
- 빈 표 캐시(낮음): 에이전트 런타임이 exit 0 으로 표 없이 끝나면 빈 목록이 성공으로 캐시돼 앱을 다시 켤 때까지 `런타임 기본값` 만 보인다(`src/main/pi/models.ts`). 시작 때 미리 읽기로 사용자 동작 없이 굳는다. 실제 에이전트 런타임이 그런 출력을 내는지는 확인하지 않았다.
- 시작 직후 대화상자(낮음): 첫 읽기가 끝나기 전(Electron 첫 실행 약 21초)에 열면 읽는 중 문구가 여전히 보인다. 시작에서 열기까지의 시간은 재지 않았다.
- 테스트 공백(낮음): 시작 중 열린 대화상자가 진행 중 읽기에 합류해 호출이 한 번이라는 것, 시작 때 실패한 뒤 대화상자에서 다시 읽는 것은 e2e 가 없고 단위 `src/main/pi/models.test.ts` 가 맡는다. `mock/_check.js` 의 모델 선택 유지 검사는 문자열 포함만 본다.
- 문서·주석(낮음): `docs/10-architecture/mvp-app-and-harness.md` 의 `IPC 22채널` 수는 낡았다. 미리 읽기 설명이 `src/main/index.ts`·`use-pi-models.ts`·목업·`e2e/model-lists.spec.ts` 주석에 짧게 되풀이된다. 목업은 `런타임 기본값` 으로 만든 세션의 모델 칸에 그 글자를 그대로 적는다.

#### 리뷰 후속 관측 (AX-10)

- 완료 감사 대기에서 멈춤(중간, 4차): 지시문에 Goal 을 `auditing` 으로 올리는 경로가 없다(`audit start` 를 지웠다). 그래서 목표에 닿은 Loop 는 감사 대기에 머문다. 목록 항목 `후속-완료감사경로` 에서 다룬다.
- 허브 명령 목록의 `audit --goal --verdict`(중간, 4차): `src/main/preset.ts` 허브 명령 목록에 남아 [[30-specs/SPEC-hub-orchestration]] 의 `verdict 기록은 감사 결과 채널로만` 과 어긋난다. 허브의 `완료 주장은 goal complete`(낮음)도 Audit 승인이 없으면 `audit-required` 로 거부된다. 둘 다 `후속-완료감사경로` 에서 정한다.
- `세부 범위` 예외(중간, 5차): 승인 범위 문장의 `측정 기준·세부 범위처럼 … 만 ask 로 묻는다` 가 5회차와 같은 범위 질문을 다시 열 수 있다. 사용자가 승인한 문구라 그대로 두었다. 6·8회차는 PASS 였다.
- 프로젝트 없음 경로(낮음): `--parent-goal` 값 검증이 없다. 허브 소유 하위 Goal 이 감사 중이면 허브 쓰기가 막힌다. `--writer hub` 리터럴은 허브 세션 id 로 풀리지 않는다. 목록 항목 `프로젝트필수그룹` 에서 이 경로가 사라진다.
- 테스트 공백(낮음): 허브 명령 목록 테스트는 `audit start` 부재만 단언하고 `audit finish` 부재는 단언하지 않는다(지금 문자열은 없다).
- 시나리오 1~7회차 숫자는 `state.jsonl` 줄 수 집계였다(후속 6 에서 바꿈). 6회차의 여분 Loop·Goal 은 임시 폴더가 정리되어 확인하지 못했다.
- e2e 흔들림(낮음): `e2e/chat-live.spec.ts:414`·`:540` 이 다른 에이전트 세션이 돌던 부하 중 실패하고 단독 재실행에서 통과했다(2026-12-08). 마지막 전체 실행 2회는 0 failed.

#### 리뷰 후속 관측 (AX-11)

- 취소 경로가 없다(중간): 화면·IPC 어디에도 질문을 취소하는 코드가 없어서 남은 수를 0 으로 만들 방법이 사용자에게 없다. 취소가 생기면 마지막 남은 질문을 지나칠 때도 재개문은 나가야 하고, 그때는 답이 없으니 고정문(`질문에 답변이 기록되었습니다.`)에 남은 수를 붙이는 형식이 쓰인다.
- 거의 동시에 두 카드를 답하면(중간): 두 요청이 같은 스냅샷을 읽어 둘 다 `1건` 남았다고 말할 수 있다. 그러면 `0건` 재개문이 한 번도 나가지 않는다. 상태 파일 append 를 작성자별로 직렬화하지 않으며, `packages/harness/src/cli.ts:3` 주석은 여전히 한 작성자를 전제한다.
- 이미 답한 질문 id 로 다시 답하면(낮음): 덮어쓰고 재개문을 또 보낸다(같은 답에 재개문이 두 번). 멱등 처리는 이번 범위 밖이다.
- 한 번에 1~4질문 묶기(중간): [[30-specs/SPEC-hub-orchestration]] 176·185 의 `질문을 1~4개 묶어 한 번에` 는 구현에 없다. 프리셋 문구만 결정마다 `ask` 를 하나씩 남기게 바꿨다.
#### 범위 밖 관측 (AX-12)

- 그룹 범위 `say --group` 은 고치지 않았다(사용자 결정, 2026-12-09). `src/main/pi/deliver.ts` `deliverBatch` 는 `planDelivery` 실패(`plan.action === 'fail'`)와 `sendPrompt`·`resume` 실패를 모두 메시지의 `failed` 기록(`input.append(settled(...))`)으로만 남기고 보낸 세션에 알리지 않는다(코드 읽기, 실행 실측 아님). [[30-specs/SPEC-hub-orchestration]] 오류 표 356행(`에이전트 메시지 수신 세션이 삭제됨` → `전달하지 않음, 보낸 세션에 실패 알림`, `받는 세션이 없어 메시지를 전달하지 못했습니다.`)이 약속한 보낸 세션 알림을 이 경로는 지키지 않는다. 프로젝트 범위의 알림 형식·재개 맵은 이 경로에 적용되지 않는다.
- 보낸 세션 알림은 보낸 본문 전체를 되돌려 보내고(길이 상한 없음) 실패한 메시지마다 1건이다. 같은 배치에서 N건이 실패하면 N개 프롬프트가 간다. 알림을 받은 에이전트가 같은 없는 이름으로 다시 `say` 하면 실패 → 알림이 반복된다(알림은 메시지로 기록되지 않아 시스템 자체가 도는 순환은 아니다). 본문 길이 상한과 한 배치의 알림을 묶을지는 사용자 결정 대기(코드 읽기·단위 테스트 기준 관측, 실제 에이전트 실측 아님).

#### 범위 밖 관측 (AI-06)

- `src/main/ipc.ts:822` 의 지역 함수 `answerQuestion` 은 질문의 `status` 를 보지 않고 찾은 질문에 `answeredQuestion(...)` 을 다시 만들어 append 한다(이미 `answered` 인 질문도 `find` 로 찾히면 그대로 다시 기록된다). `harness:answer`(`src/main/ipc.ts:665`)도 상태를 확인하지 않는다. 그래서 이미 답한 질문에 다시 답하면 answered 레코드가 한 번 더 append 되고 세션 재개가 다시 불릴 수 있다(코드 읽기, 실행 실측 아님). 화면 상태(선택·잠금·오류)는 성공하면 그 질문 기록에서 지우므로, Bots 방에서는 성공 응답과 하네스 푸시 사이에 카드가 잠깐 다시 눌릴 수 있다(실제 IPC 는 응답 전에 기록하므로 창이 짧고, 실측하지 않았다). main 의 상태 검사는 사용자 결정 대기다.
- [[30-specs/SPEC-hub-orchestration]] §8 172행은 "그 질문의 고른 선택지는 `답하기` 버튼으로 한 번에 제출한다" 고 적었지만, 같은 절 173행은 "한 번의 질문 묶음에 여러 질문이 있으면 카드에 모두 표시하고 한 번에 제출한다" 고 적고 대화형 카드는 질문마다 `답하기` 로 따로 보낸다. 이번 변경은 카드 안 질문 하나의 선택·잠금만 다루고 질문 묶음 제출 방식은 바꾸지 않았다(기존 레코드 단위 동작). 문구를 맞출지는 사용자 결정 대기다.

#### 사용자 확인과 결정 (2026-12-07)

사용자가 돌아와 질문 도구 사용을 다시 허용했다(2026-12-06 의 자율 결정 지시를 대신한다).

- 목업 확인: AI-04 질문 배지, UX-07 검색, UX-12 워크트리 삭제, UX-10 그룹 삭제, UX-14 숨긴 저장소, UX-02 배너, UX-13 첫 실행 목업을 캡처로 보고 모두 그대로 확정했다. UX-15 목업은 확정하면서 앱 시작 때 목록 미리 읽기를 더했다.
- 위 리뷰 후속 관측 중 목록 항목으로 올린 것: `후속-세션터미널`(UX-11 워크트리당 터미널 기록), `후속-끝난세션전송`(UX-11 전송 전 상태 검사), `후속-낡은터미널`(UX-11), `후속-입력초안`(UX-07 화면 전환 초안 소실), `후속-미커밋표시`(UX-12 사이드바·보드), `후속-배너깜박임`(UX-02 일시 실패), `후속-첫실행깜박임`(UX-13), `후속-버전불일치배지`(AI-04), `후속-삭제중질문수`(AI-04), `후속-새세션모델`·`후속-워크트리시작`(UX-15). 나머지는 관측으로 둔다.
- 새 기능 요청: 봇·허브가 워크트리 없이 질문용 세션(질의자)을 만드는 기능을 목록 항목 `질의자세션` 으로 올렸다. 기획 결정은 그 항목이 [[30-specs/SPEC-bots]] 에 적는다.

### 항목으로 올리지 않은 관측

- 봇이 사용자에게 레코드 id 를 말한다는 인계 관측: 로그에서 id 가 보이는 곳은 봇·허브의 터미널 최종 출력이다(`C:/tmp/gpd-bots/main-scenario-bots.log:2`, `scenario-bots-pass.log` 허브b). 사용자에게 보이는 `say --to 사용자` 본문에 id 가 들어갔는지는 로그로 확인하지 못했다. 확인되면 봇·허브 지시문에 "레코드 id 를 사용자에게 말하지 않는다" 를 넣는 항목으로 올린다.
- 시나리오마다 남는 숨김 외부 터미널 관리 도구 등록 3개: 사용자에게 보이는 영향은 UX-14(목록 노출)다. 등록 자체는 외부 터미널 관리 도구 CLI 에 제거 명령이 없어 앱이 지울 수 없다.
- 에이전트 런타임 시작마다 나오는 `Warning: No project session found with id …`: 터미널에만 보이고 앱 화면에는 나오지 않는다.
- `프로젝트 없음` 그룹에 다른 그룹의 워크트리가 보이는 것: 의도된 옛 동작이다(`src/renderer/src/state/project-tree.ts:55` 주석).
- 픽스처 프로젝트 삭제 미리보기의 `fatal: not a git repository`: 픽스처 워크트리 폴더가 git 이 아니어서 생긴 것이다.
- 리뷰 파일(`review-03*.md`, `review-04a~g.md`)의 낮음 항목은 코드 품질·문서 정합 항목이라 이 감사의 UI/UX·AX 범위에 넣지 않았다.

### 결정 재검토 제안

| 제안 | 결정 | 이유 |
| --- | --- | --- |
| PowerShell 실행 정책이 `Restricted` 인 PC 에서 봇·허브를 띄울 때 원인을 알리기 | 결정 26(`PowerShell 래퍼(.ps1)` 사용, Restricted 미지원, `src/main/pi/launch.ts:21`) | Restricted 에서 `PowerShell 래퍼(.ps1)` 이 막히는 것은 실측됐지만([[30-specs/SPEC-bots]] 실측 절), 그때 사용자에게 무엇이 보이는지는 재지 않았다. 지원 범위를 바꾸지 않고 실패 사유만 알릴지는 사용자 결정이 필요하다 |

## 참고 오픈소스

| 자료 | 가져온 것 | 적용 항목 |
| --- | --- | --- |
| WAI-ARIA Authoring Practices Guide (W3C) | Tabs·Combobox·Dialog(Modal) 키보드·역할 패턴 | UX-05, AI-05, UX-06 |
| Electron (`titleBarOverlay`) | OS 창 버튼을 웹 타이틀바 위에 겹치는 방식과 CSS `env(titlebar-area-*)` | UX-01 |
| React Flow (xyflow) | 키보드로 고르는 노드, 휠 확대·드래그 이동 조작 | UX-03, UX-04 |
| `@github/text-expander-element` | 멘션 후보를 화살표·Enter 로 고르는 입력 보조 | AI-05 |
| Command Line Interface Guidelines (clig.dev) | 도움말 구성, 오타 제안, 다음 행동을 알려 주는 오류 | AX-01, AX-02 |

## 제안

이번 목표에서 구현하지 않은 아이디어다. 구현하려면 별도 결정이 필요하다.

| 제안 | 구현하지 않은 이유 |
| --- | --- |
| 세션 재개·중단 버튼(SPEC-ade 상세의 재개·중단, 종료 세션에 `재개할까요?`) | 외부 터미널 관리 도구 `agent launch` 가 에이전트 런타임 플래그(`--session`·`--continue`)를 넘기지 못해 같은 세션을 이어 붙일 수 없다(이전 외부 연동 모듈 `agents.ts`). 런타임 결정([[ADR-0004-external-terminal-manager-removal-then-agent-runtime-fork]])과 함께 다뤄야 한다 |
| 사용자가 직접 시작한 세션에 하네스 안내 자동 주입 | 외부 터미널 관리 도구 실행 경로에 시스템 프롬프트를 넣을 방법이 없다. 허브가 만드는 자식 세션은 AX-07 로 안내한다 |
| 오케스트레이션 화면에서 run·worker 조작 | SPEC 제외 범위(읽기 전용) |
| 앱에서 Goal·List·Loop·Audit·TODO 생성·수정 | SPEC-hub-orchestration 제외 범위(에이전트만 CLI 로 쓴다) |
| OS 알림·소리로 질문 대기 알림 | SPEC-hub-orchestration 제외 범위. 앱 안 표시는 AI-04 로 보강한다 |
| 글자 크기(표시 배율) 설정 | 글자 크기는 목업 디자인 토큰 결정이다([[ADR-0008-mock-first-design]]). 모든 화면의 밀도를 바꾸므로 디자인 결정이 먼저 필요하다 |
| 워크트리 숨김, 앱에서 프로젝트 추가, 세션 이름 변경 | SPEC 에는 있으나 화면·목업 설계가 없는 새 기능이다. 목업 설계부터 별도로 진행해야 한다 |

상위: [[90-reference/index]]
