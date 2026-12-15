---
type: reference
status: draft
updated: 2026-12-15
tags: [llm-wiki, memory, rag, research]
---

# LLM Wiki v2 조사 보고서

한 줄 요약: LLM Wiki 개편을 위한 외부 사례·논문·로컬 검색 기술·평가 방법을 조사하고, 라이선스와 함께 설계 선택지의 근거를 정리한 보고서다.

관련 문서: [[10-architecture/llm-wiki]], [[30-specs/SPEC-llm-wiki]], [[20-decisions/ADR-0016-llm-wiki]], [[10-architecture/mvp-app-and-harness]]

## 1. 요약

- Karpathy의 LLM Wiki는 원본 소스·LLM 생성 위키·스키마의 3계층, ingest/query/lint 3동작, 내용 중심 `index.md`와 시간순 `log.md`를 제안한다. 정량 평가는 없는 아이디어 문서다.
- 메모리 논문들은 계층형 컨텍스트(MemGPT/Letta), 성찰·검색 점수(Generative Agents), 노트 간 연결·진화(A-MEM), ADD/UPDATE/DELETE/NOOP 통합(Mem0), 이중 시간축 그래프(Zep/Graphiti)를 다룬다.
- 코딩 에이전트 생태계는 `AGENTS.md`·`CLAUDE.md` 계층, aider의 심볼 기반 저장소 맵, CodeWiki류 자동 문서 생성, 코드 참조 노후화 검사로 갈라진다.
- 문서-코드 불일치는 드물지 않다. 상위 1000개 GitHub 프로젝트 중 1/4 이상이 최소 한 개의 오래된 코드 요소 참조를 가졌다는 조사가 있다.
- 신선도·충돌·출처는 커밋 해시만으로는 부족하며, 심볼 앵커·검증 시각·유효 기간·출처 에피소드 같은 추가 메타데이터가 필요하다는 근거가 있다.
- 검색은 앱이 이미 쓰는 SQLite FTS5(BM25)가 기본 후보이고, sqlite-vec·LanceDB·QMD·transformers.js 같은 로컬 선택지를 라이선스와 Windows 지원 여부로 비교했다.
- 일부 모델은 비상업 또는 자체 약관이라 주의가 필요하다(jina-embeddings-v3 CC-BY-NC-4.0, embeddinggemma Gemma Terms of Use).
- 평가는 검색 재현율, 근거 충실도(Ragas Faithfulness), 인용 정확도, 토큰·지연, 자체 정의가 필요한 stale 비율로 나눌 수 있다.

## 2. 조사 결과

### Q1. Karpathy LLM Wiki 패턴

- 1차 출처: [llm-wiki.md gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) (2026-04-04 작성; LLM 에이전트에게 복사해 주는 아이디어 파일). 작성자 언급 X 게시물: [2026-04-02](https://x.com/karpathy/status/2039805659525644595), [2026-04-04](https://x.com/karpathy/status/2040470801506541998).
- RAG와의 대비: 질의 시점에 원본 청크를 검색해 지식을 매번 재발견하는 대신, LLM이 소스 사이에서 마크다운 기반의 지속적 위키를 증분 작성·유지한다. 새 소스는 요약·엔티티 페이지·주제 페이지 갱신과 모순 기록으로 통합된다("wiki is a persistent, compounding artifact").
- 3계층: 불변 원본 소스(raw sources), LLM 생성 위키(요약·엔티티·개념·비교·개요·종합), 스키마(CLAUDE.md/AGENTS.md 같은 구조·관례·워크플로 지침).
- 3동작: Ingest(소스 읽기 → 요약 페이지 → index 갱신 → 엔티티/개념 페이지 갱신 → log 추가; 소스 하나가 10~15개 페이지를 건드릴 수 있음), Query(페이지 검색·읽기 → 인용 포함 종합; 좋은 답은 새 페이지로 저장 가능), Lint(페이지 간 모순, 새 소스로 대체된 주장, 고아 페이지, 페이지 없는 개념, 누락 상호참조, 데이터 공백 점검).
- `index.md`: 내용 중심 카탈로그(링크 + 한 줄 요약 + 날짜/소스 수 같은 메타데이터, 카테고리별, ingest마다 갱신). 질의 시 먼저 index를 읽는다. 작성자는 "약 100개 소스·수백 페이지" 규모까지는 임베딩 RAG 없이 잘 동작한다고 주장하지만 이는 정성적 언급이고 측정 근거는 없다.
- `log.md`: 시간순 append-only 기록(ingest/query/lint), `## [2026-04-02] ingest | Article Title` 같은 일관된 접두사로 `grep "^## \[" log.md | tail -5` 가능.
- 도구: 규모가 커지면 페이지 검색 엔진이 가장 먼저 필요하다고 하며 [qmd](https://github.com/tobi/qmd)(하이브리드 BM25/벡터 + 로컬 LLM 재랭킹 CLI·MCP)를 예로 든다.
- 부가: 위키는 git 저장소로 두고 Obsidian을 IDE로 쓰는 구성을 언급한다. [awesome-llm-wiki 기초 자료 목록](https://gavischneider.github.io/awesome-llm-wiki/foundations/)이 gist와 X 게시물을 1차 자료로 나열한다. "Karpathy 본인 위키가 약 100개 글·40만 단어"라는 2차 블로그 주장([Pith](https://pithlab.app/llm-wiki/karpathy))은 1차 확인 못 했다.

### Q2. 에이전트 메모리·지식 구조 논문

- **MemGPT** ([arXiv:2310.08560](https://arxiv.org/abs/2310.08560)): OS 계층형 메모리에서 착안한 가상 컨텍스트 관리. 메모리 계층 간 데이터 이동과 제어 흐름 인터럽트로 고정 컨텍스트 한계를 넘는다. 문서 분석·멀티세션 대화로 평가(초록에 수치 없음). Letta 문서에 따르면 메모리 블록은 프롬프트에 항상 붙는 코어 메모리이고, archival memory는 도구로 호출해야 하는 벡터 DB이며 에이전트가 쉽게 수정·삭제하지 못한다([memory blocks](https://docs.letta.com/v1-sdk/memory/memory-blocks), [context hierarchy](https://docs.letta.com/v1-sdk/memory/context-hierarchy/index.md), [archival memory](https://docs.letta.com/v1-sdk/memory/archival-memory)).
- **Generative Agents** ([arXiv:2304.03442](https://arxiv.org/abs/2304.03442)): 자연어 경험 기록(memory stream), 시간 경과에 따른 상위 수준 성찰(reflection), 계획 행동용 동적 검색. 초록은 관찰·계획·성찰 절제 실험이 모두 신빙성에 중요하다고 보고하며 25개 에이전트 샌드박스를 사용한다고 밝힌다(재현·검색 점수 세부 수식은 원문 확인 필요).
- **A-MEM** ([arXiv:2502.12110](https://arxiv.org/abs/2502.12110), NeurIPS 2025): Zettelkasten 영감. 새 메모리마다 맥락 설명·키워드·태그가 있는 구조화 노트를 만들고, 과거 메모리와의 의미 있는 연결(link)을 생성하며, 새 메모리가 기존 메모리의 맥락 표현·속성을 갱신하는 "memory evolution"을 수행한다. 6개 기반 모델 실험에서 SOTA 베이스라인보다 개선됐다고 보고(초록에 수치 없음). 코드 [A-mem](https://github.com/WujiangXu/A-mem) — 라이선스 별도 확인 필요(미확인).
- **Mem0** ([arXiv:2504.19413](https://arxiv.org/abs/2504.19413)): 대화에서 두드러진 정보를 추출·통합·검색한다. LOCOMO 벤치마크에서 LLM-as-a-Judge 기준 OpenAI 대비 26% 상대 개선, 그래프 메모리 변형은 베이스 Mem0보다 약 2% 높은 종합 점수, 전체 컨텍스트 대비 p95 지연 91% 감소·토큰 비용 90% 이상 절감을 보고. 논문은 기존 메모리와 비교해 ADD/UPDATE/DELETE/NOOP를 LLM이 고르는 절차를 설명하는데, 오픈소스 SDK가 2026년 시점에 논문과 달리 단일 패스 ADD-only로 바뀌었다는 2차 분석([aiagentmemory.org](https://aiagentmemory.org/articles/mem0-building-production-ready-ai-agents/))이 있어 SDK 실제 동작은 미확인. 코드 [mem0](https://github.com/mem0ai/mem0) Apache-2.0.
- **Zep / Graphiti** ([arXiv:2501.13956](https://arxiv.org/abs/2501.13956)): Graphiti는 비정형 대화와 구조화 비즈니스 데이터를 동적으로 합성하며 과거 관계 이력을 유지하는 시간지향 지식 그래프다. DMR 벤치마크 94.8% vs MemGPT 93.4%, LongMemEval 정확도 최대 18.5% 개선·지연 90% 감소를 보고. Graphiti 엣지는 `valid_at`/`invalid_at`(세상 시간: 사실이 참인 구간), `created_at`/`expired_at`(기록 시간: 기록·모순 학습 시각), `episodes`(출처 에피소드) 필드를 가진다([edge_operations.py](https://github.com/getzep/graphiti/blob/main/graphiti_core/utils/maintenance/edge_operations.py)). 미래 `invalid_at` 엣지가 생성 시점에 이미 expired 처리되는 버그 보고가 있다([issue #2012](https://github.com/getzep/graphiti/issues/2012)). 코드 [graphiti](https://github.com/getzep/graphiti) Apache-2.0, [zep](https://github.com/getzep/zep) Apache-2.0.
- **GraphRAG** ([arXiv:2404.16130](https://arxiv.org/abs/2404.16130)): LLM이 소스 문서로 엔티티 지식 그래프를 만들고, 밀접한 엔티티 그룹(계층적 커뮤니티)별 요약을 미리 생성한 뒤, 질의 시 각 요약의 부분 답을 모아 최종 답을 만든다. 약 100만 토큰 데이터셋의 전역 감각 질문에서 기존 RAG보다 포괄성·다양성이 크게 개선됐다고 보고.
- **HippoRAG** ([arXiv:2405.14831](https://arxiv.org/abs/2405.14831), NeurIPS 2024): LLM + 지식 그래프 + Personalized PageRank. 멀티홉 QA에서 기존 SOTA보다 최대 20% 개선, 단일 단계 검색이 반복 검색 기반 IRCoT와 비슷하거나 낫고 10~30배 저렴·6~13배 빠르다고 보고. HippoRAG 2 ([arXiv:2502.14802](https://arxiv.org/abs/2502.14802), ICML 2025)는 연상 메모리 과제에서 기존 SOTA 임베딩 대비 7% 개선을 보고. 코드 [HippoRAG](https://github.com/OSU-NLP-Group/HippoRAG) MIT.
- **RAPTOR** ([arXiv:2401.18059](https://arxiv.org/abs/2401.18059)): 청크를 재귀적으로 임베딩·클러스터링·요약해 요약 트리를 만들고 여러 추상화 수준을 함께 검색한다. GPT-4로 QuALITY에서 절대 정확도 +20%, 멀티스텝 추론 QA에서 SOTA를 보고.
- **LightRAG** ([arXiv:2410.05779](https://arxiv.org/abs/2410.05779)): 텍스트 인덱싱에 그래프 구조와 벡터 표현을 함께 쓰고 저수준·고수준 이중 검색과 새 데이터를 위한 증분 업데이트 알고리즘을 제시한다. 코드 [LightRAG](https://github.com/HKUDS/LightRAG) MIT.
- **Voyager** ([arXiv:2305.16291](https://arxiv.org/abs/2305.16291)): 실행 가능한 코드 스킬 라이브러리를 계속 키우며 환경 피드백·실행 오류·자기 검증으로 스킬을 개선한다. 이전 SOTA 대비 고유 아이템 3.3배, 이동 거리 2.3배, 기술 트리 마일스톤 최대 15.3배 빠름을 보고.
- **Reflexion** ([arXiv:2303.11366](https://arxiv.org/abs/2303.11366)): 언어적 강화학습. 피드백에 대해 언어로 성찰한 내용을 에피소드 메모리 버퍼에 저장해 다음 시도에 재사용한다. HumanEval pass@1 91% vs 이전 SOTA GPT-4 80%를 보고.
- 2025~2026 서베이 검색으로 존재 확인(원문 미열람, 미확인으로 둠): [Memory for Autonomous LLM Agents (arXiv:2603.07670)](https://arxiv.org/abs/2603.07670), [Memory in the Age of AI Agents (arXiv:2512.13564)](https://arxiv.org/abs/2512.13564), [From Storage to Experience (arXiv:2605.06716)](https://arxiv.org/abs/2605.06716), [Anatomy of Agentic Memory (arXiv:2602.19320)](https://arxiv.org/abs/2602.19320), [Graph-based Agent Memory (arXiv:2602.05665)](https://arxiv.org/abs/2602.05665), [ACM TOIS 설문 (10.1145/3748302)](https://dl.acm.org/doi/full/10.1145/3748302).

### Q3. 코딩 에이전트 저장소 지식 도구·관례

- **AGENTS.md** ([agents.md](https://agents.md/), [저장소](https://github.com/agentsmd/agents.md/)): "에이전트용 README"로 불리는 개방형 마크다운 형식. 6만 개 이상 오픈소스 프로젝트가 사용한다고 소개한다. 스키마·YAML frontmatter가 강제되지 않으며, 일반 관례로 해당 디렉터리와 하위 트리에 적용되고 충돌 시 대상 파일에 가장 가까운 파일이 우선한다. 단 이는 관례이고 도구마다 부모 파일 포함·대체 방식이 다를 수 있다([agents.cli 정리](https://www.agentscli.com/foundations/rules/)). MIT 라이선스.
- **Claude Code 메모리 계층**([메모리 문서](https://code.claude.com/docs/en/memory)): 관리 정책 → 사용자 메모리(`~/.claude/CLAUDE.md`) → 프로젝트 메모리(`CLAUDE.md`) → 로컬 프로젝트 메모리(`CLAUDE.local.md`)로 나뉘고 함께 병합된다. 하위 디렉터리 메모리는 해당 디렉터리 작업 시 적용된다. 문서는 CLAUDE.md가 규칙 강제 수단이 아니라고 명시한다.
- **DeepWiki**([CognitionAI/deepwiki](https://github.com/CognitionAI/deepwiki), [deepwiki.org](https://deepwiki.org/)): 공개 GitHub 저장소에 소스 연결 설명·구조·다이어그램이 있는 브라우저 위키를 자동 생성하는 호스팅 서비스. GitHub 저장소 페이지에서 라이선스 표기를 확인하지 못했다. 커뮤니티 자체호스팅 구현 [deepwiki-open](https://github.com/AsyncFuncAI/deepwiki-open)은 MIT 라이선스다.
- **Google Code Wiki**([2025-11-13 블로그](https://developers.googleblog.com/introducing-code-wiki-accelerating-your-code-understanding/)): 저장소를 지속적으로 갱신되는 구조화 위키로 유지하는 플랫폼을 소개했다. 세부 기능·가격은 원문 블로그를 더 읽지 않아 미확인.
- **CodeWiki (FSoft)**([저장소](https://github.com/FSoft-AI4Code/CodeWiki/), [ACL 2026 Findings 논문](https://aclanthology.org/2026.findings-acl.288/)): 저장소 의존성 그래프를 만들고 모듈 계층으로 쪼갠 뒤 에이전트가 모듈별 페이지와 개요를 작성한다(Mermaid 다이어그램, 11개 언어, 증분 갱신). MIT 라이선스, Python 3.12+.
- **aider 저장소 맵**([문서](https://aider.chat/docs/repomap.html), [repomap.py](https://github.com/Aider-AI/aider/blob/main/aider/repomap.py), [tree-sitter 소개 글](https://aider.chat/2023/10/22/repomap.html)): tree-sitter 태그 쿼리로 주요 클래스·함수와 시그니처를 뽑아 파일 간 그래프를 만들고, 채팅 중인 파일 쪽으로 편향된 그래프 순위(개인화 PageRank)로 컨텍스트에 넣을 부분을 고른다. Apache-2.0.
- **문서-코드 드리프트**: [arXiv:2307.04291](https://arxiv.org/abs/2307.04291)은 이전 연구에서 상위 1000개 GitHub 프로젝트 중 1/4 이상이 최소 한 개의 오래된 코드 요소 참조를 포함했다고 밝히고, PR마다 이를 스캔하는 GitHub Actions 도구를 제시한다. 2024년 연구로는 추적 링크 복구를 이용한 아키텍처 문서 불일치 탐지([KIT](https://publikationen.bibliothek.kit.edu/en/1000170590)), 설계-구현-문서 드리프트 연구([Romeo 2024](https://folia.unifr.ch/documents/329459/files/Romeo_2024_ACM_ICPC.pdf))가 있다. [arXiv:2610.27381](https://arxiv.org/abs/2610.27381)은 AI 생성 PR 중 63.2%가 문서 변경 없이 코드를 바꿨다고 보고하지만, 이는 동반 변경 패턴이지 코드 변경 자체가 문서 노후화의 증거는 아니다.
- 참고 도구(라이선스 미확인, 채택 표에는 넣지 않음): [docdiff](https://github.com/StevenBock/docdiff), [doc-drift-checker](https://jthegunner.dev/projects/doc-drift-checker), [doc-lag](https://github.com/marketplace/actions/doc-lag), [Elastic docs-patrol](https://github.com/elastic/ai-github-actions/blob/main/.github/workflows/gh-aw-docs-patrol.md).

### Q4. 신선도·검증·출처·충돌 해소

- 현재 구현은 페이지 메타데이터에 기록한 `verified_commit`과 `source_files`를 기준으로 `git diff --name-only`를 읽을 때 계산한다([[10-architecture/llm-wiki]]). 코드 변경 파일과 문서 연결만 알려줄 뿐, 문서 내용이 실제로 틀어졌는지는 판단하지 못한다.
- 파일·줄 앵커의 한계: 표현식·심볼 참조가 리팩터링으로 깨지는 사례가 많다([arXiv:2307.04291](https://arxiv.org/abs/2307.04291): 상위 1000개 저장소의 1/4 이상). 심볼 수준 앵커는 tree-sitter 태그처럼 구문 트리에서 정의 위치·시그니처를 추출해 만들 수 있다([aider repomap.py](https://github.com/Aider-AI/aider/blob/main/aider/repomap.py)).
- 이중 시간축: Graphiti는 사실의 참·거짓 구간(`valid_at`/`invalid_at`)과 기록·모순 학습 시각(`created_at`/`expired_at`)을 분리하고 엣지에 출처 에피소드를 연결한다([edge_operations.py](https://github.com/getzep/graphiti/blob/main/graphiti_core/utils/maintenance/edge_operations.py), [arXiv:2501.13956](https://arxiv.org/abs/2501.13956)). 미래 `invalid_at`이 이미 expired로 기록되는 사례가 보고됐다([issue #2012](https://github.com/getzep/graphiti/issues/2012)).
- 출처 표현: W3C PROV-O 권고는 엔티티·활동·에이전트와 생성·사용·무효화 관계로 출처를 교환하는 온톨로지를 정의한다([PROV-O](https://www.w3.org/TR/prov-o/)). 위키 페이지에 가벼운 필드(소스, 커밋, 확인 시각)를 두는 방식과 이런 표준 모델을 쓰는 방식을 비교할 수 있다.
- 충돌·통합 정책: Mem0 논문은 검색된 유사 메모리와 비교해 ADD/UPDATE/DELETE/NOOP를 고르는 방식을 쓴다([arXiv:2504.19413](https://arxiv.org/abs/2504.19413)). A-MEM은 새 노트가 기존 노트의 연결·맥락을 갱신하는 진화를 제안한다([arXiv:2502.12110](https://arxiv.org/abs/2502.12110)).
- 이력 보존 주의: Mem0의 DELETE는 하드 삭제라 정정 이력이 사라진다는 2차 분석이 있다([agentic-memory 분석](https://github.com/lhl/agentic-memory/blob/HEAD/ANALYSIS-arxiv-2504.19413-mem0.md)). Graphiti는 이력을 남기되 시간 필드 버그 사례가 있다. Karpathy gist는 모순을 지우지 않고 명시적으로 기록하라고 말한다([gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)).

### Q5. 다중 에이전트 쓰기 동시성·권한

- SQLite는 WAL 모드에서 동시 읽기는 허용하지만 동시 쓰기는 하나만 허용한다. `BEGIN IMMEDIATE`는 쓰기 트랜잭션을 시작 시점에 선점해 경합을 일찍 표면화하고, `busy_timeout`·재시도가 필요하다([SQLite WAL](https://www.sqlite.org/wal.html), [SQLite transaction](https://www.sqlite.org/lang_transaction.html)). 이는 "단일 writer + 트랜잭션" 옵션의 근거다.
- CRDT: [Yjs](https://github.com/yjs/yjs) MIT, [Automerge](https://github.com/automerge/automerge) MIT는 여러 작성자의 동시 편집 병합을 제공한다. 다만 마크다운 페이지의 의미 단위 편집·충돌 해소를 어떻게 매핑할지는 별도 설계가 필요하다(출처는 라이선스·기능 소개까지).
- append-only 이벤트 로그: 현재 하네스 세션 기록이 JSONL append-only이고 파생 인덱스가 SQLite FTS5라는 것은 [[10-architecture/mvp-app-and-harness]]에 있다. Karpathy gist의 `log.md`와 기존 위키의 `.meta/requests.jsonl`도 append-only다([[30-specs/SPEC-llm-wiki]]). 이력 보존·감사에는 유리하지만, 조회용 스냅샷·압축 정책이 필요하다.
- 쓰기 권한 분리: Letta에서 코어 메모리 블록은 에이전트가 갱신하지만 archival memory는 에이전트가 직접 수정·삭제하지 못한다([Letta archival memory](https://docs.letta.com/v1-sdk/memory/archival-memory), [memory blocks](https://docs.letta.com/v1-sdk/memory/memory-blocks)). 현재 위키의 "knowledge 역할만 CLI로 쓰기 + 나머지는 읽기/요청" 모델([[10-architecture/llm-wiki]])과 비교할 수 있는 사례다.
- 승인·제안 큐는 외부 1차 문헌을 찾지 못했다(미확인). 설계 시사점으로만 제시한다.

### Q6. 로컬 검색 기술 후보와 라이선스

- **전문 검색**: `node:sqlite`의 `DatabaseSync`는 SQLite FTS5 가상 테이블을 바로 만들 수 있고, 외부 확장 로딩은 `{ allowExtension: true }`로 연 뒤 `loadExtension()`을 쓴다([Node.js SQLite 문서](https://nodejs.org/api/sqlite.html)). 이 앱은 이미 `node:sqlite` + FTS5를 세션 인덱스에 쓴다([[10-architecture/mvp-app-and-harness]]).
- **벡터**: [sqlite-vec](https://github.com/asg017/sqlite-vec/blob/main/site/getting-started/installation.md)는 MIT, Windows 프리빌트 확장을 배포하고 Node 예시에서 `new DatabaseSync(':memory:', { allowExtension: true })`에 `sqliteVec.load(db)`를 쓰는 방법을 보여준다. 다만 다른 프로젝트에서 Windows에서 로딩 실패 사례가 보고됐다([openclaw issue #68892](https://github.com/openclaw/openclaw/issues/68892)). [LanceDB](https://github.com/lancedb/lancedb/blob/main/Cargo.toml)는 Apache-2.0이며 Node SDK가 네이티브이고 Windows x64/ARM64 빌드를 제공한다([npm @lancedb/lancedb](https://www.npmjs.com/package/%40lancedb%2Flancedb)).
- **QMD**([저장소](https://github.com/tobi/qmd), [LICENSE](https://github.com/tobi/qmd/blob/main/LICENSE) MIT): Node ≥22, `better-sqlite3`·`sqlite-vec`·`node-llama-cpp` 기반. BM25(FTS5) + 벡터 검색 + LLM 리랭킹을 RRF(k=60, 상위 30개 후보, 위치 가중 블렌딩)로 합친다. 기본 GGUF 모델은 embeddinggemma-300M(~300MB), qwen3-reranker-0.6b(~640MB), qmd-query-expansion-1.7B(~1.1GB)이며 최초 사용 시 HuggingFace에서 자동 다운로드해 `~/.cache/qmd/models/`에 캐시한다. macOS는 Homebrew SQLite가 필요하다고 문서에 적혀 있고 Windows·Electron 패키징은 확인하지 못했다. 다국어는 `QMD_EMBED_MODEL`로 Qwen3-Embedding을 지정할 수 있다고 안내한다.
- **로컬 추론 런타임**: [transformers.js](https://github.com/huggingface/transformers.js) Apache-2.0, [onnxruntime](https://github.com/microsoft/onnxruntime) MIT(온디바이스 ONNX 실행), [node-llama-cpp](https://www.npmjs.com/package/node-llama-cpp) MIT(GGUF).
- **임베딩 모델 라이선스**: [BAAI/bge-m3](https://huggingface.co/BAAI/bge-m3) MIT, [nomic-embed-text-v1.5](https://huggingface.co/nomic-ai/nomic-embed-text-v1.5) Apache-2.0, [Qwen3-Embedding](https://huggingface.co/Qwen/Qwen3-Embedding-8B/blob/main/LICENSE) Apache-2.0. [jina-embeddings-v3](https://huggingface.co/jinaai/jina-embeddings-v3)는 CC-BY-NC-4.0으로 비상업 제한, [embeddinggemma](https://gemma.ai/resources/terms/)는 Gemma Terms of Use라는 별도 약관이라 주의 대상이다.
- **JS 전문 검색 라이브러리**: [FlexSearch](https://github.com/nextapps-de/flexsearch) Apache-2.0, [MiniSearch](https://www.npmjs.com/package/minisearch) MIT.
- **지식 그래프·메모리 구현체 라이선스**: Graphiti Apache-2.0, Mem0 Apache-2.0, LightRAG MIT, HippoRAG MIT, Letta Apache-2.0, Zep Apache-2.0.

### Q7. 위키 품질 평가 방법

- **검색 품질**: 질의 집합에 대한 recall@k, precision@k, MRR 등을 쓸 수 있다(표준 정보검색 지표).
- **답변 근거성**: Ragas의 Faithfulness는 응답의 모든 주장이 검색된 컨텍스트로부터 추론 가능한지 판정해 0~1 점수를 낸다([Ragas Faithfulness](https://docs.ragas.io/en/latest/concepts/metrics/available_metrics/faithfulness/)). Ragas는 답변 정확도, 인용 정확도 등 지표를 제공한다([Ragas 개요](https://docs.ragas.io/en/stable/concepts/metrics/overview/)). Apache-2.0([저장소](https://github.com/vibrantlabsai/ragas)).
- **토큰·지연 절감**: Mem0는 p95 지연 91% 감소·토큰 비용 90% 이상 절감([arXiv:2504.19413](https://arxiv.org/abs/2504.19413)), Zep는 LongMemEval 지연 90% 감소([arXiv:2501.13956](https://arxiv.org/abs/2501.13956))를 보고했다.
- **stale 비율**: "stale ratio"라는 표준 지표는 찾지 못했다(미확인). 자체 정의(예: 앵커 검증 실패 페이지 수 / 전체 페이지 수, 소스 변경 후 미갱신 페이지 비율)가 필요하다.
- **커버리지·활성도**: 고아 페이지, 깨진 위키링크, 페이지 없는 개념 수는 Karpathy gist의 lint 항목이다([gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)).

## 3. 후보 기술 비교표

| 이름 | 용도 | 라이선스 | 로컬 여부 | Windows/Electron | 비고 | 출처 |
| --- | --- | --- | --- | --- | --- | --- |
| node:sqlite | 내장 SQLite, FTS5 | MIT (Node.js) | 로컬 | Electron 메인 프로세스에서 현재 사용 중 | 외부 확장은 allowExtension 필요 | [docs](https://nodejs.org/api/sqlite.html), [Node LICENSE](https://github.com/nodejs/node/blob/main/LICENSE) |
| SQLite FTS5 | BM25 전문 검색 | Public Domain (SQLite) | 로컬 | 현재 코드에서 사용 중 | 별도 npm 의존성 없음 | [SQLite FAQ](https://www.sqlite.org/copyright.html), [Node docs](https://nodejs.org/api/sqlite.html) |
| sqlite-vec | SQLite 벡터 검색 확장 | MIT | 로컬 | Windows 프리빌트 존재, Electron 통합 미확인 | 서드파티 Windows 로딩 이슈 보고 있음 | [설치 문서](https://github.com/asg017/sqlite-vec/blob/main/site/getting-started/installation.md), [issue](https://github.com/openclaw/openclaw/issues/68892) |
| LanceDB | 로컬 벡터 DB | Apache-2.0 | 로컬 | Node SDK 네이티브, Windows x64/ARM64 빌드, Electron 미확인 | Rust 기반 | [Cargo.toml](https://github.com/lancedb/lancedb/blob/main/Cargo.toml), [npm](https://www.npmjs.com/package/%40lancedb%2Flancedb) |
| QMD | 마크다운 하이브리드 검색 CLI/MCP/SDK | MIT | 로컬(최초 모델 다운로드에 네트워크 필요) | Node ≥22, Electron 패키징 미확인 | BM25+벡터+LLM 리랭킹, better-sqlite3/sqlite-vec/node-llama-cpp | [저장소](https://github.com/tobi/qmd), [LICENSE](https://github.com/tobi/qmd/blob/main/LICENSE) |
| transformers.js | 로컬 임베딩 추론 | Apache-2.0 | 로컬 | Electron 미확인 | ONNX Runtime 사용 | [LICENSE](https://github.com/huggingface/transformers.js/blob/main/LICENSE) |
| onnxruntime-node | ONNX Node 바인딩 | MIT | 로컬 | Electron 미확인 | 네이티브 바이너리 | [LICENSE](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) |
| node-llama-cpp | GGUF 로컬 추론 | MIT | 로컬 | Electron 미확인 | QMD가 사용 | [npm](https://www.npmjs.com/package/node-llama-cpp) |
| FlexSearch | JS 전문 검색 | Apache-2.0 | 로컬 | Electron 미확인 | | [저장소](https://github.com/nextapps-de/flexsearch) |
| MiniSearch | JS 전문 검색 | MIT | 로컬 | Electron 미확인 | | [npm](https://www.npmjs.com/package/minisearch) |
| bge-m3 | 다국어 임베딩 모델 | MIT | 로컬 | 모델 추론 런타임별 상이(미확인) | | [HF](https://huggingface.co/BAAI/bge-m3) |
| nomic-embed-text-v1.5 | 임베딩 모델 | Apache-2.0 | 로컬 | 미확인 | | [HF](https://huggingface.co/nomic-ai/nomic-embed-text-v1.5) |
| Qwen3-Embedding | 다국어 임베딩 모델 | Apache-2.0 | 로컬 | 미확인 | CJK 포함 다국어(QMD README 언급) | [HF LICENSE](https://huggingface.co/Qwen/Qwen3-Embedding-8B/blob/main/LICENSE) |
| embeddinggemma | 임베딩 모델 | Gemma Terms of Use | 로컬 | 미확인 | OSI 오픈소스 아님, 약관 주의 | [약관](https://gemma.ai/resources/terms/) |
| jina-embeddings-v3 | 다국어 임베딩 모델 | CC-BY-NC-4.0 | 로컬 | 해당 없음 | 비상업 제한으로 제외 | [HF](https://huggingface.co/jinaai/jina-embeddings-v3) |
| Yjs | CRDT 동시 편집 | MIT | 로컬 | Electron 미확인 | | [저장소](https://github.com/yjs/yjs) |
| Automerge | CRDT 동시 편집 | MIT | 로컬 | Electron 미확인 | | [저장소](https://github.com/automerge/automerge) |
| Ragas | RAG 응답 평가 | Apache-2.0 | 평가 LLM 호출 여부에 따라 다름 | 앱 런타임 의존 아님(Python) | LLM 기반 지표 | [저장소](https://github.com/vibrantlabsai/ragas), [Faithfulness](https://docs.ragas.io/en/latest/concepts/metrics/available_metrics/faithfulness/) |
| Graphiti | 이중 시간축 지식 그래프 | Apache-2.0 | 로컬(그래프 DB 필요) | Electron 미확인 | Zep의 메모리 그래프 엔진 | [LICENSE](https://github.com/getzep/graphiti/blob/main/LICENSE), [arXiv](https://arxiv.org/abs/2501.13956) |
| Mem0 | 에이전트 메모리 레이어 | Apache-2.0 | 미확인 | Electron 미확인 | SDK와 논문 알고리즘 차이 주장 있음 | [LICENSE](https://github.com/mem0ai/mem0/blob/main/LICENSE), [논문](https://arxiv.org/abs/2504.19413) |
| LightRAG | 그래프+벡터 RAG | MIT | 로컬 | Python, Electron 미확인 | | [LICENSE](https://github.com/HKUDS/LightRAG/blob/main/LICENSE) |
| HippoRAG | KG+PageRank RAG | MIT | 로컬 | Python, Electron 미확인 | | [LICENSE](https://github.com/OSU-NLP-Group/HippoRAG/blob/main/LICENSE) |
| Letta | 에이전트 메모리 서버 | Apache-2.0 | 로컬 | Electron 미확인 | MemGPT 구현체 | [LICENSE](https://github.com/letta-ai/letta/blob/main/LICENSE) |
| Zep | 메모리 서비스 | Apache-2.0 | 셀프호스팅 가능 여부 미확인 | Electron 미확인 | | [저장소 목록](https://github.com/orgs/getzep/repositories) |
| aider repo map | 저장소 심볼 맵 | Apache-2.0 | 로컬 | Python, Electron 미확인 | tree-sitter + 그래프 순위 | [LICENSE](https://github.com/Aider-AI/aider/blob/main/LICENSE.txt) |
| CodeWiki (FSoft) | 저장소 문서 자동 생성 | MIT | 로컬(LLM 키 필요) | Python 3.12+ | 의존성 그래프 기반 모듈 페이지 | [저장소](https://github.com/FSoft-AI4Code/CodeWiki/) |
| DeepWiki (Cognition) | 호스팅 저장소 위키 | 라이선스 미표기 | 원격 호스팅 | 해당 없음 | 재사용·셀프호스팅 제외 | [저장소](https://github.com/CognitionAI/deepwiki) |
| deepwiki-open | 자체호스팅 위키 생성 | MIT | 로컬 | 미확인 | DeepWiki 커뮤니티 구현 | [LICENSE](https://github.com/AsyncFuncAI/deepwiki-open/blob/main/LICENSE) |
| AGENTS.md | 에이전트 지침 파일 규약 | MIT | 파일 규약 | 해당 없음 | 계층 적용, 가장 가까운 파일 우선 관례 | [agents.md](https://agents.md/), [저장소](https://github.com/agentsmd/agents.md/) |

## 4. 설계 시사점 (근거 → 시사점)

아래는 결정이 아니라 선택지다.

1. **인덱스 구조** — 근거: Karpathy `index.md`는 약 100개 소스 규모까지 임베딩 없이 쓸 수 있다는 정성 주장이 있고([gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)), 이 앱은 이미 SQLite FTS5 인덱스를 쓴다([[10-architecture/mvp-app-and-harness]]). → 시사점: (A) 마크다운 `index.md`만 유지, (B) SQLite FTS5 파생 인덱스만 유지, (C) 사람이 읽는 `index.md` + 파생 FTS5 인덱스를 둘 다 두는 하이브리드 중 선택.
2. **신선도 판정** — 근거: 커밋 파일 diff는 내용 오류를 판별하지 못하고, 코드 요소 참조 노후화가 흔하며([arXiv:2307.04291](https://arxiv.org/abs/2307.04291)), 심볼 추출은 tree-sitter로 가능하다([aider](https://github.com/Aider-AI/aider/blob/main/aider/repomap.py)). → 시사점: (A) 현행 `verified_commit` + 파일 diff 유지, (B) 파일 해시/내용 지문 기반, (C) tree-sitter 심볼 앵커 + 검증 실패 플래그, (D) 이중 시간축(`valid_from`/`invalid_from` 유사 필드, [Graphiti](https://github.com/getzep/graphiti/blob/main/graphiti_core/utils/maintenance/edge_operations.py)) 중 선택.
3. **충돌·갱신 정책** — 근거: Mem0의 ADD/UPDATE/DELETE/NOOP([arXiv:2504.19413](https://arxiv.org/abs/2504.19413)), A-MEM의 연결·진화([arXiv:2502.12110](https://arxiv.org/abs/2502.12110)), Karpathy의 모순 명시 기록([gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)). → 시사점: (A) LLM이 기존 페이지와 비교해 추가/수정/폐기/유지를 결정, (B) 삭제 대신 `superseded_by`·폐기 사유를 남기는 append-only 정정 체인, (C) knowledge 역할 제안 → 승인 큐 적용 중 선택. 하드 삭제는 이력 손실 위험([2차 분석](https://github.com/lhl/agentic-memory/blob/HEAD/ANALYSIS-arxiv-2504.19413-mem0.md)).
4. **출처·검증 메타데이터** — 근거: Graphiti의 에피소드 출처와 시간 필드([edge_operations.py](https://github.com/getzep/graphiti/blob/main/graphiti_core/utils/maintenance/edge_operations.py)), W3C PROV-O([PROV-O](https://www.w3.org/TR/prov-o/)). → 시사점: (A) 최소 필드(소스 URL·커밋·확인 시각·담당 역할), (B) PROV-O 축약 모델(생성 활동·사용 엔티티·무효화), (C) 별도 출처 저장소 없이 본문 인용만 유지 중 선택.
5. **동시성** — 근거: SQLite WAL 단일 writer·`BEGIN IMMEDIATE`([SQLite WAL](https://www.sqlite.org/wal.html)), Yjs/Automerge CRDT([Yjs](https://github.com/yjs/yjs), [Automerge](https://github.com/automerge/automerge)), 기존 append-only JSONL 패턴([[10-architecture/mvp-app-and-harness]]). → 시사점: (A) 단일 writer 직렬화 + busy timeout, (B) append-only 이벤트 로그 + 파생 상태 재구성, (C) CRDT 기반 페이지 편집 중 선택.
6. **검색 방식** — 근거: FTS5 내장([Node docs](https://nodejs.org/api/sqlite.html)), sqlite-vec·LanceDB·QMD·transformers.js의 라이선스와 Windows 상태(위 표). → 시사점: (A) FTS5 BM25만, (B) FTS5 + sqlite-vec 하이브리드 RRF(+선택적 로컬 리랭커), (C) QMD 외부 CLI/MCP 의존, (D) LanceDB 벡터 전용 중 선택. 각각 Electron 재빌드·네이티브 모듈·모델 다운로드 부담이 다름.
7. **권한 모델** — 근거: Letta의 "코어 블록은 에이전트가 수정, archival은 도구로 읽기 중심"([Letta](https://docs.letta.com/v1-sdk/memory/archival-memory)), 현재 위키의 knowledge 단일 작성자·요청 큐([[10-architecture/llm-wiki]]). → 시사점: (A) 단일 작성자 유지, (B) 모든 역할이 제안만 쓰고 knowledge가 반영, (C) 역할별 페이지 영역 권한 분리 중 선택.
8. **평가 체계** — 근거: Ragas Faithfulness·인용 정확도([Ragas](https://docs.ragas.io/en/stable/concepts/metrics/overview/)), Mem0/Zep의 토큰·지연 보고([arXiv:2504.19413](https://arxiv.org/abs/2504.19413), [arXiv:2501.13956](https://arxiv.org/abs/2501.13956)). → 시사점: (A) 골든 질의셋으로 recall@k·Faithfulness·토큰/지연 측정, (B) 자체 stale 비율·고아 페이지·깨진 링크 정적 점검, (C) 둘 다 최소 스크립트로 두기 중 선택.

## 5. 조사하지 못한 것·불확실

- Karpathy LLM Wiki 패턴의 독립적 정량 평가·대규모 유지보수 비용 연구는 찾지 못했다. gist의 "100개 소스까지 잘 동작"과 2차 블로그의 "40만 단어"는 검증되지 않은 주장이다.
- Mem0 논문과 2026년 오픈소스 SDK의 알고리즘 차이 주장은 2차 글만 확인했고 SDK 코드를 읽지 않았다.
- A-MEM 저장소 라이선스, bge-reranker/Qwen3-Reranker 등 리랭커 모델 라이선스, 2025~2026 서베이 원문은 미확인이다.
- sqlite-vec·LanceDB·QMD·transformers.js를 이 Electron 앱에 실제로 넣어 Windows에서 돌려보지 않았다. QMD는 macOS에서 Homebrew SQLite가 필요하다는 요구만 문서에서 확인했다.
- "stale ratio"의 표준 정의는 찾지 못했다.
- DeepWiki(Cognition) 저장소의 라이선스 표기는 확인하지 못했다. Google Code Wiki는 블로그 소개 수준만 읽었다.
- 논문 성능 수치는 저자 보고이며 재현하지 않았다.
- 현재 위키 문서의 내부 근거는 [[10-architecture/llm-wiki]], [[30-specs/SPEC-llm-wiki]], [[10-architecture/mvp-app-and-harness]]를 참조했다.

## 6. 참고 자료

- Karpathy, llm-wiki.md: https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f
- Karpathy X 게시물: https://x.com/karpathy/status/2039805659525644595 , https://x.com/karpathy/status/2040470801506541998
- awesome-llm-wiki 기초 자료: https://gavischneider.github.io/awesome-llm-wiki/foundations/
- Pith 2차 글: https://pithlab.app/llm-wiki/karpathy
- MemGPT: https://arxiv.org/abs/2310.08560
- Generative Agents: https://arxiv.org/abs/2304.03442
- A-MEM: https://arxiv.org/abs/2502.12110
- Mem0 논문: https://arxiv.org/abs/2504.19413
- Zep 논문: https://arxiv.org/abs/2501.13956
- GraphRAG: https://arxiv.org/abs/2404.16130
- HippoRAG: https://arxiv.org/abs/2405.14831 , HippoRAG 2: https://arxiv.org/abs/2502.14802
- RAPTOR: https://arxiv.org/abs/2401.18059
- LightRAG: https://arxiv.org/abs/2410.05779
- Voyager: https://arxiv.org/abs/2305.16291
- Reflexion: https://arxiv.org/abs/2303.11366
- 서베이 검색 결과(원문 미열람): https://arxiv.org/abs/2603.07670 , https://arxiv.org/abs/2512.13564 , https://arxiv.org/abs/2605.06716 , https://arxiv.org/abs/2602.19320 , https://arxiv.org/abs/2602.05665 , https://dl.acm.org/doi/full/10.1145/3748302
- Letta 문서: https://docs.letta.com/v1-sdk/memory/memory-blocks , https://docs.letta.com/v1-sdk/memory/archival-memory , https://docs.letta.com/v1-sdk/memory/context-hierarchy/index.md
- Graphiti: https://github.com/getzep/graphiti , https://github.com/getzep/graphiti/blob/main/graphiti_core/utils/maintenance/edge_operations.py , https://github.com/getzep/graphiti/issues/2012
- Mem0 저장소: https://github.com/mem0ai/mem0 , 2차 분석: https://github.com/lhl/agentic-memory/blob/HEAD/ANALYSIS-arxiv-2504.19413-mem0.md
- AGENTS.md: https://agents.md/ , https://github.com/agentsmd/agents.md/ , https://www.agentscli.com/foundations/rules/
- Claude Code 메모리: https://code.claude.com/docs/en/memory
- DeepWiki: https://github.com/CognitionAI/deepwiki , https://deepwiki.org/ , https://github.com/AsyncFuncAI/deepwiki-open/blob/main/LICENSE
- Google Code Wiki: https://developers.googleblog.com/introducing-code-wiki-accelerating-your-code-understanding/
- CodeWiki: https://github.com/FSoft-AI4Code/CodeWiki/ , https://aclanthology.org/2026.findings-acl.288/
- aider repo map: https://aider.chat/docs/repomap.html , https://github.com/Aider-AI/aider/blob/main/aider/repomap.py , https://aider.chat/2023/10/22/repomap.html , https://github.com/Aider-AI/aider/blob/main/LICENSE.txt
- 문서 드리프트: https://arxiv.org/abs/2307.04291 , https://publikationen.bibliothek.kit.edu/en/1000170590 , https://folia.unifr.ch/documents/329459/files/Romeo_2024_ACM_ICPC.pdf , https://arxiv.org/abs/2610.27381
- PROV-O: https://www.w3.org/TR/prov-o/
- SQLite: https://www.sqlite.org/wal.html , https://www.sqlite.org/lang_transaction.html , https://www.sqlite.org/copyright.html
- Node.js SQLite: https://nodejs.org/api/sqlite.html , https://github.com/nodejs/node/blob/main/LICENSE
- sqlite-vec: https://github.com/asg017/sqlite-vec/blob/main/site/getting-started/installation.md , https://github.com/openclaw/openclaw/issues/68892
- LanceDB: https://github.com/lancedb/lancedb/blob/main/Cargo.toml , https://www.npmjs.com/package/%40lancedb%2Flancedb
- QMD: https://github.com/tobi/qmd , https://github.com/tobi/qmd/blob/main/LICENSE
- transformers.js: https://github.com/huggingface/transformers.js , https://github.com/huggingface/transformers.js/blob/main/LICENSE
- onnxruntime: https://github.com/microsoft/onnxruntime/blob/main/LICENSE
- node-llama-cpp: https://www.npmjs.com/package/node-llama-cpp
- FlexSearch: https://github.com/nextapps-de/flexsearch , MiniSearch: https://www.npmjs.com/package/minisearch
- 임베딩 모델: https://huggingface.co/BAAI/bge-m3 , https://huggingface.co/nomic-ai/nomic-embed-text-v1.5 , https://huggingface.co/Qwen/Qwen3-Embedding-8B/blob/main/LICENSE , https://huggingface.co/jinaai/jina-embeddings-v3 , https://gemma.ai/resources/terms/
- CRDT: https://github.com/yjs/yjs , https://github.com/automerge/automerge
- Ragas: https://github.com/vibrantlabsai/ragas , https://docs.ragas.io/en/latest/concepts/metrics/available_metrics/faithfulness/ , https://docs.ragas.io/en/stable/concepts/metrics/overview/
- LightRAG 저장소: https://github.com/HKUDS/LightRAG , HippoRAG 저장소: https://github.com/OSU-NLP-Group/HippoRAG , Letta 저장소: https://github.com/letta-ai/letta , Zep 저장소: https://github.com/orgs/getzep/repositories
- Mem0 SDK/논문 차이 2차 글: https://aiagentmemory.org/articles/mem0-building-production-ready-ai-agents/
