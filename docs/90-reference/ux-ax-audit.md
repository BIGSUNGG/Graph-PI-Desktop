---
type: reference
status: active
updated: 2026-12-06
tags: [ux, ax, a11y, audit]
---

# UI/UX·AX 개선 감사 레지스터

한 줄 요약: 앱 화면과 에이전트가 쓰는 표면을 UI/UX·AI 상호작용·AX·접근성 네 렌즈로 점검하고, 찾은 개선 항목의 근거·설계·버린 대안·검증·커밋·리뷰를 한 곳에 기록한다.

관련 문서: [[SPEC-graph-pi-ade]], [[SPEC-hub-orchestration]], [[ADR-0008-mock-first-design]], [[ADR-0009-hub-command-channel]]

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
| AX-03 | 하네스 CLI | 동작 | 작성자 기본값이 `cli` 라 허브·자식 세션이 매번 `--writer`·`--session` 을 직접 넣어야 한다(`cli.ts` run·build) | Pi 가 도구 실행에 넣는 `PI_SESSION_ID` 를 `--writer`·`--session`·`--from` 의 기본값으로 쓴다. 명시한 값이 항상 우선한다 | `packages/harness/src/cli-session.test.ts`(PI_SESSION_ID 기본 기록자·명시값 우선·공백 값·`say --session` 의 from 기본값·`audit skip --by` 기본값 9건), 자식 프로세스 테스트·시나리오·캡처 스크립트가 PI_SESSION_ID 를 지우고 실행, [[30-specs/SPEC-hub-orchestration]] §11 | 완료 | `e891c08` | PASS — 리뷰어 `team_20261127091611_61ce62fe12dc143e`(1차 `team_20261127052336_12c9ad41df433d60` 는 README 문구와 캡처 스크립트의 PI_SESSION_ID 누수로 반려), 워커 `team_20261126150132_9629a5aa41f68047`·반려 수정 `team_20261127060128_3c6e787943038a63`·MINOR 수정 `team_20261130131702_eba93347b5730df6`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 지적(README·주석·도움말의 from 기본값 문구, 빈 환경 값 주석, 실제 형식의 goal id)은 수정 워커가 반영. 테스트의 childEnv 중복과 `--writer ` 처리는 후속 |
| AX-04 | 하네스 CLI | 동작 | `show` 가 그룹 스냅샷 전체 JSON 을 한 번에 출력해 에이전트가 필요한 항목을 찾기 어렵다 | `show <종류> [--id] [--session] [--status]` 필터를 더하고, 인자 없는 `show` 는 그대로 둔다 | 예정: CLI 단위 테스트 | 대기 | — | — |
| AX-05 | 하네스 CLI | 동작·계약 | 허브가 자식 세션 ID 를 알 방법이 없다. `orca worktree create` 결과에 Pi 세션 ID 가 없고 앱만 파일 스캔으로 찾는다 | `sessions` 명령이 그룹 경로와 Pi 세션 헤더를 읽어 `session <id> cwd=… started=…` 목록을 출력한다 | 예정: CLI 단위 테스트, 신규 ADR | 대기 | — | — |
| AX-06 | 하네스 CLI | 동작 | CLI 를 부를 때마다 Node `MODULE_TYPELESS_PACKAGE_JSON` 경고가 출력돼 에이전트 도구 출력이 오염된다(`src/shared/contract/harness.ts`) | `src/shared/package.json` 에 `"type": "module"` 을 둔다 | `packages/harness/src/cli-stderr.test.ts`(`help` 와 상태를 쓰는 명령의 stderr 가 빈 문자열 2건), [[30-specs/SPEC-hub-orchestration]] §11 | 완료 | `ed97a30` | PASS — 리뷰어 `team_20261126081610_902775c810d646f4`, 워커 `team_20261126070832_699737cf795aefc7`·MINOR 수정 `team_20261126085039_499af494e4230700`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 지적(자식 환경의 `NODE_OPTIONS`·`NODE_NO_WARNINGS` 격리, stderr 빈 문자열 단언)은 수정 워커가 반영 |
| AX-07 | 허브 지시문 | 동작 | 허브 지시문이 도움말·세션 조회·조회 필터를 알리지 않고, 자식 세션에 하네스 사용법을 전할 방법을 주지 않으며 `--writer hub` 를 고정한다(`src/main/preset.ts` hubSystemPrompt) | 도움말·`sessions`·`show` 필터·기본 작성자를 안내하고, 자식 세션 첫 프롬프트에 붙일 하네스 안내 블록을 만든다 | 예정: `src/main/preset.test.ts` | 대기 | — | — |
| AX-08 | 질문 흐름 | 동작 | 답변 뒤 재개 프롬프트가 고정 문장이라 세션이 답 내용을 따로 조회해야 한다(`src/main/harness/resume.ts` RESUME_PROMPT) | 재개 프롬프트에 질문별 답을 함께 넣는다 | `src/main/harness/resume.test.ts`(답·다중 선택·답 없음·제어 문자·길이 상한·손상 레코드 19건), 실제 Orca 로 `npm run smoke:resume` 7단계, [[30-specs/SPEC-hub-orchestration]] §8 | 완료 | `677530c` | PASS — 리뷰어 `team_20261126083649_4c2f38020879c3af`, 워커 `team_20261126065028_04d5b97fb4460f21`·`team_20261126080939_7ee4bce20ccfe453`·MINOR 수정 `team_20261126085042_5218d2e523c14ee0`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 지적(길이 상한, 손상 레코드에서 throw)은 수정 워커가 반영. 스모크 임시 저장소가 남는 것은 Orca CLI 에 제거 명령이 없어 주석으로 한계를 남겼다 |
| AX-09 | 메시지 흐름 | 동작 | 에이전트 메시지를 받는 세션에 본문만 전달돼 누가 보냈는지, 어떻게 답하는지 모른다(`src/main/ipc.ts` 메시지 전달) | 전달문에 발신 세션과 답장 명령을 붙인다 | `src/main/pi/messages.test.ts`(전달문 형식·허브 표기·제목 없음·제어 문자·따옴표·문자열이 아닌 값·발신 세션 판정 15건), [[30-specs/SPEC-hub-orchestration]] §7·상태·오류 처리 | 완료 | `2177ac3` | PASS — 리뷰어 `team_20261126132614_07f63b315b9eb211`, 워커 `team_20261126103256_15c015c7aa6bde11`·MINOR 수정 `team_20261126145521_5fa95b51e942d32e`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 6건(문자열이 아닌 값 방어, 발신 판정을 순수 함수로 모아 테스트, 답장 명령 인자 따옴표, 본문을 「」로 감싸 끝에 두기, 제목이 없으면 id 만, 길이 상한을 두지 않는 근거 주석)은 수정 워커가 반영 |
| AI-01 | 대화 | 동작 | 메시지를 세션 선택·전송 때만 읽어, 에이전트 응답·도구 출력이 다시 선택하기 전까지 보이지 않는다(`src/renderer/src/chat/MessageStream.tsx`) | 선택 세션 파일이 자라면 로딩 표시 없이 다시 읽고, 바닥 근처를 보고 있을 때만 자동 스크롤한다 | `e2e/chat-live.spec.ts`(세션 파일이 자라면 로딩 없이 새 메시지 표시, 바닥에서만 자동 스크롤, 위로 읽는 중 앵커 유지, 200개 상한에서 앵커가 잘린 경우, 세션 파일 삭제 시 `세션 없음` 5건; `--repeat-each=3` 반복 통과), `src/renderer/src/chat/live.test.ts`(32건), [[30-specs/SPEC-graph-pi-ade]] §3 | 완료 | — | PASS — 리뷰어 `team_20261130131658_ae92d702c97e8470`(3차; 1차 `team_20261126083651_543266e696ac25cf`·2차 `team_20261126145515_695d9129cbfc1a5a` 는 겹친 읽기에서 스크롤 계획이 덮이는 결함으로 반려 — 같은 방식이 2번 실패해 계획을 읽기 결과 배열에 묶는 방식으로 바꿈), 워커 `team_20261126071355_3210885144df0f4c`·`team_20261126080937_7ad4513d8c452355`·`team_20261126085044_3e25f8380caf6b50`·재작업 `team_20261127052441_28d43fb1276358ef`·`team_20261127060128_0df229abb8c70d91`·MINOR 수정 `team_20261130140833_452ce89860f23198`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 4건(공허한 e2e 주석, 적용 안 된 자동 갱신의 실패 표시 해제, 행 id 접두사 충돌, 세션 목록 미확정과 빈 목록 구분)은 수정 워커가 반영 |
| AI-02 | 질문 카드 | 동작·외형 | 옵션 하나를 누르면 레코드 전체가 답변 처리돼 여러 질문·다중 선택·직접 입력을 쓸 수 없고, 빈 설명에 ` — ` 가 남는다(`src/renderer/src/chat/QuestionCards.tsx`) | 목업을 먼저 고쳐 모든 질문, 단일·다중 선택, 직접 입력, 제출 버튼 하나, 제출 중 잠금, 오류 알림을 보여준다 | 예정: E2E, 캡처 | 대기 | — | — |
| AI-03 | 대화·인라인 대화 | 동작 | 전송 중 표시가 없고 상태 문구가 보조기술에 알려지지 않는다. 터미널이 없는 세션은 `터미널을 찾을 수 없습니다` 만 보인다(`Composer.tsx`, `InlineChat.tsx`, `ipc.ts` pi:send) | `전송 중…`·전달됨·실패 상태를 `role="status"` 로 알리고, 인라인 대화도 같게 하며, 종료 세션 오류를 원인과 다음 행동으로 바꾼다 | 예정: E2E | 대기 | — | — |
| AI-04 | 사이드바·타이틀바 | 동작·외형·계약 | 선택하지 않은 그룹은 질문 대기를 전혀 보여주지 않아 다른 그룹 에이전트의 질문을 놓친다(`src/renderer/src/shell/Sidebar.tsx` 그룹 머리) | 메인이 그룹별 대기 질문 수를 상태에 실어 보내고, 그룹 머리에 `질문 N` 배지, 타이틀바에 합계 버튼을 둔다 | 예정: E2E, 캡처, 신규 ADR | 대기 | — | — |
| AI-05 | 대화 | 동작 | `@` 참조 메뉴를 키보드로 고를 수 없고, 메뉴가 열려 있어도 Enter 가 전송한다(`Composer.tsx` 메뉴·키 처리) | 화살표로 후보 이동, Enter·Tab 선택, Escape 닫기, combobox·listbox 역할을 준다 | `e2e/refs.spec.ts`(화살표·Enter·Tab·Escape 로 후보 선택, 목록이 열린 동안 Enter 미전송, 만들기 행 처리), `src/renderer/src/chat/refMenuKeys.test.ts`(13건, 한글 조합·만들기 행·후보 없음), [[30-specs/SPEC-hub-orchestration]] §9.1 | 완료 | `ad27b80` | PASS — 리뷰어 `team_20261127052339_11e5c8a34a680085`(1차 `team_20261126132611_9b75da9b6e52fcc0` 는 만들기 행이 기본 후보가 되는 결함으로 반려), 워커 `team_20261126103258_fc4686b19c1aee0b`·반려 수정 `team_20261126145520_2d287f656db27436`·MINOR 수정 `team_20261127060127_65644a8624c45960`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 6건(후보 목록이 바뀔 때만 활성 초기화, 만드는 중 Enter 줄바꿈 방지, Enter 선택 e2e, 목업 blur 닫기, 준비 전 클릭 무시, 한글 조합 생산 경로)은 수정 워커가 반영했고, 수정 워커 프로세스가 마지막 검증 전에 끊겨 메인이 검증을 다시 돌렸다 |
| UX-01 | 창 | 동작·외형 | 창에 최소화·최대화·닫기 버튼이 없다(`src/main/index.ts` `frame: false`) | `titleBarStyle: 'hidden'` 과 `titleBarOverlay` 로 OS 창 버튼을 타이틀바 색에 맞춰 띄우고, 타이틀바가 버튼 자리를 비운다 | `e2e/window-controls.spec.ts`(창 버튼 자리·오버레이가 타이틀바 띠와 겹침, 확대 0.8·1.25·1.1 에서 높이 추종, 저장된 확대로 시작 3건, 시험용 사용자 데이터 폴더 격리), `src/shared/window-chrome.test.ts`(4건), 목업 `mock/index.html` 창 버튼 자리, 캡처 `mock/_evidence/review/UX-01/capture/view-board.png`·`view-chat.png`, [[30-specs/SPEC-graph-pi-ade]] §1 | 완료 | `f8b1b90` | PASS — 리뷰어 `team_20261127052333_f4a63f946430d060`(확대 재작업 재검토, 1차 `team_20261126132613_b91a39ae3fa2d88f` PASS 뒤 확대 비율에서 어긋남을 메인이 발견해 재작업), 워커 `team_20261126085944_9bbc122d945545ce`·확대 재작업 `team_20261126145518_9ccf22b23b6d28a0`·MINOR 수정 `team_20261127091612_ce6265c9a5c5a5e6`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 지적(확대 적용 확인, 한쪽 허용 오차, 과다 예약 상한, 시험 프로필 격리, 오래된 주석)은 수정 워커가 반영 |
| UX-02 | 배너·빈 상태 | 동작·외형 | `다시 시도` 버튼이 배너 가운데 떠 있다. 배너 역할이 없다. 한 번 닫으면 새 문제도 재시작 전까지 숨는다. 새 그룹마다 `하네스 상태 파일이 없습니다` 오경보가 뜬다. 오케스트레이션 오프라인 안내가 없다 | 버튼 배치를 고치고 `role="status"` 를 준다. 닫기를 종류별로 기억한다. 그룹 생성 때 빈 상태 파일을 만든다. 오프라인 빈 상태에 안내와 다시 연결 버튼을 둔다 | 예정: E2E, 캡처 | 대기 | — | — |
| UX-03 | 보드·전역 | 동작·외형 | 키보드 포커스 표시가 한 곳뿐이고, 보드 그래프가 `role="img"` 라 노드가 보조기술에 보이지 않으며 키보드로 고를 수 없다(`GraphCanvas.tsx`, `NodeCard.tsx`) | 전역 `:focus-visible` 링을 두고, 세션 노드·워크트리 카드를 이름·상태를 가진 키보드 버튼으로 만든다 | 예정: E2E, 캡처 | 대기 | — | — |
| UX-04 | 보드 | 동작·외형 | SPEC 과 목업의 `Ctrl` `+`/`-` 확대와 드래그 이동이 앱에 없고(커서만 손 모양), 그래프 영역이 내용 높이만 차지한다 | 보드 화면에서 `Ctrl` `+`/`-`/`0`·`Ctrl`+휠 확대, 빈 곳 드래그 이동을 넣고 그래프 영역이 보드 높이를 채운다 | 예정: E2E, 캡처 | 대기 | — | — |
| UX-05 | 탭 | 동작 | 화면 전환·인스펙터·히스토리 기간 탭이 클릭으로만 바뀐다 | 화살표·Home·End 와 roving tabindex 로 탭 키보드 조작을 넣는다 | `e2e/keyboard-tabs.spec.ts`(탭 목록 3종의 화살표·Home·End·끝 순환·Tab 정지·aria-orientation·aria-controls 3건), `src/renderer/src/shell/tablist.test.ts`(9건), [[30-specs/SPEC-graph-pi-ade]] §7 | 완료 | `4c06dca` | PASS — 리뷰어 `team_20261126065025_b80cded546f5da81`, 워커 `team_20261126060744_12c276ba6d17755b`·MINOR 수정 `team_20261126070831_ab6e7a476ebbf2e9`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 7건 — 공허한 Tab 단언·속성 단언 누락·범위 밖 색인·DOM 순서 의존은 수정 워커가, `<main>` 패널 문장·커밋 범위·대장/일지는 메인이 반영 |
| UX-06 | 다이얼로그 | 동작 | 다이얼로그가 열려도 포커스가 옮겨지지 않고, Tab 이 뒤 화면으로 빠지며, 닫은 뒤 포커스가 돌아오지 않는다. 일부 라벨·오류가 보조기술과 연결되지 않는다(`DialogHost.tsx`, `GroupCreateDialog.tsx`; 이 대화상자는 단위 19에서 지워졌고 같은 규칙이 `e2e/bots-project-dialogs.spec.ts`의 프로젝트·그룹 대화상자 포커스 테스트로 이어진다) | 첫 입력 포커스, Tab 순환, 닫을 때 복귀, 오류 `role="alert"`, 라벨 연결 | `e2e/dialog-focus.spec.ts`(새 그룹·워크트리 추가·워크트리 삭제 확인의 첫 포커스·Tab 순환·Esc 복귀·오류 알림, 선택 목록 Esc 4건), `src/renderer/src/dialogs/focus.test.ts`(18건), `src/renderer/src/dialogs/returnFocusWatch.test.ts`(6건), [[30-specs/SPEC-graph-pi-ade]] §7 | 완료 | `166be92` | PASS — 리뷰어 `team_20261126083650_461f10b06212259d`, 워커 `team_20261126070833_5dab5a7a2bfb6250`·`team_20261126080935_e6c96e9eda778efd`·MINOR 수정 `team_20261126085825_17b2501db46af2c3`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 지적 6건(배경 `inert`, 삭제 뒤 포커스 복귀, `data-initial-focus`, e2e 선택자 단일화, 라벨 연결, 보이는 요소 판정)은 수정 워커가 반영 |
| UX-07 | 사이드바 | 동작 | `검색 Ctrl K` 버튼이 아무 동작도 하지 않고 `Ctrl+K` 처리도 없다(`Sidebar.tsx` nav-search) | 버튼과 `Ctrl+K` 가 히스토리 화면으로 옮기고 검색 입력에 포커스한다. 목업도 같은 동작으로 고친다 | 예정: E2E | 대기 | — | — |
| UX-08 | 사이드바 | 동작 | 워크트리 행 `aria-expanded="true"` 고정, 그룹 머리 펼침 상태 없음, 상태 점·`?` 가 색·툴팁뿐, `+` 이름 없음, 선택하지 않은 그룹의 워크트리 수가 0 으로 보인다 | 선택은 `aria-current`, 그룹 머리는 `aria-expanded`, 상태·질문 대기는 숨김 텍스트, `+` 는 `aria-label`, 모르는 워크트리 수는 숨긴다 | `e2e/sidebar-a11y.spec.ts`(선택·펼침·상태·이름 속성, Orca 미연결 때 수 숨김 2건), [[30-specs/SPEC-graph-pi-ade]] §7 | 완료 | `009b333` | PASS — 리뷰어 `team_20261126081736_1ee2387abd65f449`, 워커 `team_20261126071709_eedf1f2d9b8a2ea7`·MINOR 수정 `team_20261126085043_6f45ee3919a33f44`, 모델 opencode-go/deepseek-v4.1-flash. MINOR 지적(비활성 그룹 선택 때 펼침, 그룹 머리 `aria-current`, 장식 기호 `aria-hidden`, 상태 라벨 공용 모듈, `reachable:false` 수 숨김)은 수정 워커가 반영. 목업은 이미 모르는 수를 그리지 않아 바꾸지 않았다 |
| UX-09 | 사이드바·다이얼로그 | 동작·외형·계약 | 그룹 머리 `⋯` 가 동작하지 않는다. 목업과 SPEC-graph-pi-ade §6.6 의 그룹 편집(이름·부모 저장소·메모)이 앱에 없다 | `⋯` 버튼으로 그룹 편집 다이얼로그를 열고 새 IPC 로 저장한다 | 예정: E2E, 캡처, 신규 ADR | 대기 | — | — |
| UX-10 | 다이얼로그 | 동작·외형 | `group:delete` IPC 가 있지만 화면에서 부를 곳이 없어 그룹을 지울 수 없다. 목업에는 워크트리·실행 중 세션·미커밋 경고를 보여주는 삭제 확인이 있다 | 그룹 편집의 `그룹 삭제` → 확인 다이얼로그 → 그룹 워크트리를 Orca 에서 지운 뒤 그룹을 지운다. 실패하면 그룹을 남기고 사유를 보여준다 | 예정: E2E, 캡처 | 대기 | — | — |

## 항목 상세

### AX-01 하네스 CLI 도움말

- 버린 대안: `commander`·`yargs` 도입(반복 플래그와 하위 명령 파서를 통째로 바꿔야 해 범위가 크다), README 보강만(에이전트는 실행 중 README 를 보지 않는다).
- 참고: clig.dev 의 도움말·오타 제안 원칙.

### AX-02 하네스 CLI 입력 검증

- 버린 대안: `node:util` `parseArgs` strict 모드로 교체(반복 플래그·위치 인자 규칙을 다시 짜야 한다), 경고만 출력(에이전트가 잘못된 기록을 모른 채 진행한다).
- 참고: clig.dev 의 실행 가능한 오류 메시지 원칙.

### AX-03 세션 ID 기본값

- 근거 자료: Pi 는 bash 도구 실행 환경에 `PI_SESSION_ID` 를 넣는다(pi-coding-agent `docs/environment-variables.md`). 앱의 세션 ID 도 세션 파일 이름 접미사와 같다.
- 버린 대안: 지시문에 세션 ID 를 박아 넣기(자식 세션마다 다르고 허브가 알 수 없다).

### AX-04 `show` 필터

- 버린 대안: 별도 명령 여러 개(`goals`, `todos` …)로 나누기(명령 수가 늘어 도움말이 길어진다).

### AX-05 `sessions` 명령

- 버린 대안: 앱이 세션 목록 파일을 따로 써 두기(새 데이터 파일과 동기화 규칙이 생긴다), 자식 세션이 스스로 등록하기(지시를 따르지 않으면 영영 모른다).

### AX-06 CLI 경고 제거

- 사전 확인(2026-11-26): `src/shared/package.json` 을 둔 상태에서 `npm run typecheck`·`npm run build` 가 통과하고 CLI 출력에 경고가 없었다.
- 버린 대안: 루트 `package.json` 에 `"type": "module"`(electron-vite 출력 형식이 바뀔 위험), 실행 명령에 `--disable-warning` 추가(모든 호출 명령이 길어진다).

### AX-07 허브 지시문

- 버린 대안: 자식 세션에 앱이 직접 지시를 주입(Orca `agent launch` 에 시스템 프롬프트 경로가 없다 — [[#제안]] 참고).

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

- 근거 자료: SPEC-graph-pi-ade 의 보드 조작(`Ctrl` `+`/`-`, 드래그 이동), 목업 `setZoom`.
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
| 세션 재개·중단 버튼(SPEC-graph-pi-ade 상세의 재개·중단, 종료 세션에 `재개할까요?`) | Orca `agent launch` 가 Pi 플래그(`--session`·`--continue`)를 넘기지 못해 같은 세션을 이어 붙일 수 없다(`src/main/orca/agents.ts`). 런타임 결정([[ADR-0004-orca-removal-then-pi-runtime-fork]])과 함께 다뤄야 한다 |
| 사용자가 직접 시작한 세션에 하네스 안내 자동 주입 | Orca 실행 경로에 시스템 프롬프트를 넣을 방법이 없다. 허브가 만드는 자식 세션은 AX-07 로 안내한다 |
| 오케스트레이션 화면에서 run·worker 조작 | SPEC 제외 범위(읽기 전용) |
| 앱에서 Goal·List·Loop·Audit·TODO 생성·수정 | SPEC-hub-orchestration 제외 범위(에이전트만 CLI 로 쓴다) |
| OS 알림·소리로 질문 대기 알림 | SPEC-hub-orchestration 제외 범위. 앱 안 표시는 AI-04 로 보강한다 |
| 글자 크기(표시 배율) 설정 | 글자 크기는 목업 디자인 토큰 결정이다([[ADR-0008-mock-first-design]]). 모든 화면의 밀도를 바꾸므로 디자인 결정이 먼저 필요하다 |
| 워크트리 숨김, 앱에서 프로젝트 추가, 세션 이름 변경 | SPEC 에는 있으나 화면·목업 설계가 없는 새 기능이다. 목업 설계부터 별도로 진행해야 한다 |

상위: [[90-reference/index]]
