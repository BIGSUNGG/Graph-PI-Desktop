---
type: reference
status: draft
updated: 2026-12-15
tags: [llm-wiki, embedding, license, research]
---

# LLM Wiki v2 임베딩 스택 라이선스 검토

한 줄 요약: LLM Wiki v2의 의미 검색에 쓸 임베딩 모델·ONNX 변환본·리랭커·런타임과 Hugging Face 다운로드 조건을 1차 출처로 확인한 상용 라이선스 검토 보고서다.

관련 문서: [[90-reference/llm-wiki-v2-research]], [[10-architecture/llm-wiki-v2-design]]

확인일: 2026-12-15. 확인 방법: Hugging Face(이하 HF) 모델 API·`README.md`/`LICENSE` raw 파일, HF ToS·Hub 문서, GitHub 저장소와 npm registry·unpkg 패키지 메타데이터 직접 확인. 법률 자문이 아니며, 최종 배포 전 법무 검토가 필요하다.

## 1. 요약

- **후보 모델의 라이선스는 확인됐다.** Qwen3-Embedding-0.6B는 Apache-2.0, bge-m3·multilingual-e5-small/base·KURE-v1은 MIT, gte-multilingual-base·snowflake-arctic-embed-m-v2.0·BGE-m3-ko는 Apache-2.0으로 모델 카드 frontmatter와 HF API에 표기돼 있다. 단, 이들 HF 모델 저장소에는 `LICENSE` 파일이 없고, GitHub 코드 저장소나 카드 선언이 근거다.
- **출력 표기 의무·이용자 수 제한·AUP 조항은 확인한 모델 카드와 라이선스에서 찾지 못했다.** 다만 카드에 학습 데이터 라이선스가 상세히 공개된 모델은 드물어, 학습 데이터 자체의 권리 정리는 별도 검증이 필요하다.
- **명확히 제외**: `google/embeddinggemma-300m`은 Gemma 라이선스에 수동 승인 게이트(`gated: manual`)로 자동 다운로드와 상용 이용 조건이 맞지 않고, `jinaai/jina-embeddings-v3`는 CC-BY-NC-4.0(비상업)이다.
- **조건부**: `nomic-ai/nomic-embed-text-v2-moe`는 Apache-2.0 표기이지만 공식 블로그의 "commercial inquiries, please contact sales" 문구와의 관계를 묻는 HF 토론 #23이 답변 없이 열려 있다. 나머지 ONNX 변환 저장소 다수는 라이선스 메타데이터가 비어 있어 원본 라이선스 사본을 직접 첨부해야 한다.
- **런타임**: transformers.js·@huggingface/tokenizers는 Apache-2.0, onnxruntime-node/web은 MIT로 상용 이용이 가능하다. 다만 `onnxruntime-node`와 transformers.js를 패키징하면 `onnxruntime.dll`·DirectML 등 네이티브 바이너리가 포함되고, npm 패키지에 `ThirdPartyNotices.txt`가 없어서 Electron 앱 쪽에서 라이선스 사본과 고지 파일을 함께 배포해야 한다. transformers.js가 함께 설치하는 `sharp`의 Windows 사전 빌드 libvips는 LGPL-3.0-or-later여서 조건부다.
- **HF 다운로드**: 추천 후보는 모두 `gated: false`라 공개 URL에서 로그인 없이 내려받을 수 있다. HF ToS는 공개 콘텐츠의 자동 다운로드를 금지하지 않고 콘텐츠 라이선스를 그대로 유지하지만, 앱이 최종 사용자 대신 내려받을 때 HF 약관의 "You" 범위가 어떻게 적용되는지는 명시가 없다. 미러·재배포는 각 모델 라이선스가 허용하는 범위에서 라이선스 사본·고지를 유지하면 가능하다.
- **상용 가능 후보 우선순위(요약)**: ① `snowflake-arctic-embed-m-v2.0` ② `Qwen3-Embedding-0.6B` ③ `gte-multilingual-base` ④ `multilingual-e5-base` ⑤ `multilingual-e5-small` ⑥ `bge-m3` ⑦ 한국어 특화 `KURE-v1`·`BGE-m3-ko`. 상세 근거와 한계는 §5.

## 2. 임베딩 모델

### 2.1 라이선스·게이트·제약

| 모델 | 모델 카드 license 필드 | 저장소 LICENSE 원문 | 학습 데이터·출력·사용 제한 | gated | 1차 출처 URL |
| --- | --- | --- | --- | --- | --- |
| Qwen/Qwen3-Embedding-0.6B | `license: apache-2.0` (frontmatter, HF API·태그 동일) | HF 모델 저장소에 LICENSE 파일 없음(raw `/LICENSE` = Entry not found). GitHub `QwenLM/Qwen3-Embedding` API `license: null`, raw `LICENSE` 404 | 카드·저장소에서 학습 데이터 유래 제약, 출력 귀속, 사용자 수 제한, AUP 문구를 찾지 못함. 카드에 학습 데이터 상세 없음 | false | [모델 카드](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B) |
| BAAI/bge-m3 | `license: mit` | HF 모델 저장소에 LICENSE 파일 없음. GitHub FlagEmbedding `LICENSE`는 MIT License(Copyright 2022 staoxiao) | 카드에 학습 데이터 라이선스 제약·출력 귀속·사용자 수 제한·AUP 문구 없음 | false | [모델 카드](https://huggingface.co/BAAI/bge-m3), [FlagEmbedding LICENSE](https://github.com/FlagOpen/FlagEmbedding/blob/master/LICENSE) |
| nomic-ai/nomic-embed-text-v1.5 | `license: apache-2.0` | HF 모델 저장소에 LICENSE 파일 없음. GitHub contrastors `LICENSE` Apache-2.0 | 학습 데이터는 contrastors 저장소에 전체 공개. 카드에 별도 이용 제한·출력 귀속·사용자 수 제한 없음. **영어 전용** | false | [모델 카드](https://huggingface.co/nomic-ai/nomic-embed-text-v1.5), [contrastors LICENSE](https://github.com/nomic-ai/contrastors/blob/main/LICENSE) |
| nomic-ai/nomic-embed-text-v2-moe | `license: apache-2.0` | HF 모델 저장소에 LICENSE 파일 없음. GitHub contrastors `LICENSE` Apache-2.0 | 가중치·코드·학습 데이터 공개를 카드가 주장. 카드 자체에 AUP·출력 귀속·사용자 수 제한 없음. **단, 공식 블로그의 "For commercial inquiries, please contact sales" 문구와 Apache-2.0의 관계를 묻는 HF 토론 #23이 무응답 상태** | false | [모델 카드](https://huggingface.co/nomic-ai/nomic-embed-text-v2-moe), [토론 #23](https://huggingface.co/nomic-ai/nomic-embed-text-v2-moe/discussions/23) |
| intfloat/multilingual-e5-small | `license: mit` | HF 모델 저장소에 LICENSE 파일 없음 | 카드에 학습 데이터 유래 제약·출력 귀속·사용자 수 제한·AUP 문구 없음 | false | [모델 카드](https://huggingface.co/intfloat/multilingual-e5-small) |
| intfloat/multilingual-e5-base | `license: mit` | HF 모델 저장소에 LICENSE 파일 없음 | 카드에 학습 데이터 유래 제약·출력 귀속·사용자 수 제한·AUP 문구 없음(다국어 데이터 혼합으로 계속 학습했다고만 기재) | false | [모델 카드](https://huggingface.co/intfloat/multilingual-e5-base) |
| Alibaba-NLP/gte-multilingual-base | `license: apache-2.0` | HF 모델 저장소에 LICENSE 파일 없음 | 카드에 제약·AUP 문구 없음. Alibaba Cloud의 상업 API 모델은 오픈소스 모델과 "완전히 동일하지 않다"고 별도 기재 | false | [모델 카드](https://huggingface.co/Alibaba-NLP/gte-multilingual-base) |
| Snowflake/snowflake-arctic-embed-m-v2.0 | `license: apache-2.0` | HF 모델 저장소에 LICENSE 파일 없음 | 카드 원문: "Arctic is licensed under the Apache-2. The released models can be used for commercial purposes free of charge." 그 밖의 AUP·출력 귀속·사용자 수 제한 없음 | false | [모델 카드](https://huggingface.co/Snowflake/snowflake-arctic-embed-m-v2.0) |
| nlpai-lab/KURE-v1 | `license: mit` | HF 모델 저장소에 LICENSE 파일 없음. GitHub nlpai-lab/KURE MIT | 카드에 `License: MIT` 표기, 학습 데이터 절 존재. 별도 AUP·출력 귀속·사용자 수 제한 없음 | false | [모델 카드](https://huggingface.co/nlpai-lab/KURE-v1) |
| dragonkue/BGE-m3-ko | `license: apache-2.0` | HF 모델 저장소에 LICENSE 파일 없음 | bge-m3를 한국어 데이터로 추가 학습했다고 기재. 별도 AUP·출력 귀속·사용자 수 제한 없음 | false | [모델 카드](https://huggingface.co/dragonkue/BGE-m3-ko) |
| nlpai-lab/KURE-v3 | `license: apache-2.0` | 저장소에 `LICENSE`(Apache-2.0), `LICENSE-OpenMDW-1.1`, `NOTICE` 존재 | base는 `nvidia/Nemotron-3-Embed-1B-BF16`(HF API `license: other`, OpenMDW-1.1). 카드는 Apache-2.0을 선언하지만 원본의 OpenMDW-1.1·NOTICE 유지 의무가 함께 붙는다. 1.1B로 소형 후보 밖 | false | [모델 카드](https://huggingface.co/nlpai-lab/KURE-v3) |
| google/embeddinggemma-300m | 카드 `license: gemma` | 게이트 때문에 raw 파일 접근 시 "Access ... is restricted ... Please log in" 응답 | Gemma 별도 약관·이용 제한 정책이 적용되고, 약관 동의 절차가 필요 | **manual** | [모델 카드](https://huggingface.co/google/embeddinggemma-300m) |
| jinaai/jina-embeddings-v3 | `license: cc-by-nc-4.0` | HF 모델 저장소에 LICENSE 파일 없음 | 카드 원문: 모델은 CC BY-NC 4.0이며 상업적 사용 문의는 영업팀에 연락하라고 안내 | false | [모델 카드](https://huggingface.co/jinaai/jina-embeddings-v3) |

- 위 "LICENSE 파일 없음" 확인에는 HF API 파일 목록과 raw `LICENSE` 요청(Entry not found)을 사용했다. MIT·Apache-2.0은 라이선스 선언만으로도 적용되지만, 재배포 시에는 **저작권 고지와 라이선스 전문 사본**을 앱 쪽에서 직접 첨부해야 한다.
- gated가 아닌 후보의 카드와 라이선스에서 "출력에 모델명 표기" 같은 의무, 사용자 수 제한, 사용 제한 정책(AUP) 조항은 찾지 못했다. 이는 "해당 문구가 없다"는 뜻이고, 학습 데이터 자체의 권리 정리를 확인한 것은 아니다. Gemma는 게이트 때문에 카드 원문을 읽지 못해 이 확인에서 제외했다.

### 2.2 크기·한국어·성능 근거

| 모델 | 파라미터(출처) | 차원 | 최대 입력 | 한국어 | 성능 수치(출처) |
| --- | --- | --- | --- | --- | --- |
| multilingual-e5-small | 117,654,272 (HF API) | 384 | 512 | 지원(언어 태그 94개에 ko) | 이번에 확인한 카드 표에 비교 수치 없음 |
| multilingual-e5-base | 278,044,162 (HF API) | 768 | 512 | 지원(언어 태그 94개에 ko) | Nomic v2 카드 비교표: BEIR 48.88 / MIRACL 62.30. Snowflake 카드 표: BEIR 51.4 / MIRACL 54.0 |
| nomic-embed-text-v1.5 | 136,731,648 (HF API) | 768 | 8192 | **없음(영어 전용)** | 비교 대상에서 제외 |
| nomic-embed-text-v2-moe | 475,292,928 전체 / 305M active (HF API·카드) | 768 (MRL) | 512 | 지원(언어 태그 101개에 ko) | Nomic v2 카드 비교표: BEIR 52.86 / MIRACL 65.80 |
| gte-multilingual-base | 305,369,089 (HF API) | 768 | 8192 | 지원(언어 태그 75개에 ko) | Nomic v2 카드 비교표(mGTE Base): BEIR 51.10 / MIRACL 63.40. Snowflake 카드 표(gte): BEIR 51.1 / MIRACL 52.3 |
| snowflake-arctic-embed-m-v2.0 | 305,368,320 전체 / 113M non-emb (HF API·카드) | 768 | 8192 | 지원(언어 태그 74개에 ko) | Snowflake 카드 표: BEIR 55.4 / MIRACL 55.2 / CLEF Focused 51.7 / CLEF Full 53.9 |
| Qwen3-Embedding-0.6B | 595,776,512 (HF API) | 1024 (MRL 32~1024) | 32K 컨텍스트 | 100개 이상 언어 지원(카드) | Qwen 카드 벤치마크 표: Mean(Task) 64.33 |
| bge-m3 | 약 568M (Nomic v2·Snowflake 비교표 표기; HF API에 safetensors 합계 없음) | 1024 | 8192 | 100개 이상 언어 지원(카드) | Nomic v2 카드: BEIR 48.80 / MIRACL 69.20. Snowflake 카드: BEIR 48.8 / MIRACL 56.8 |
| KURE-v1 | 567,754,752 (HF API) | 1024 | 8192 | 한국어·영어 특화(카드) | 카드에 한국어 검색에서 다국어 모델을 크게 앞선다고 주장하나, 이번에 확인한 카드에 비교 수치 없음 |
| BGE-m3-ko | 567,754,752 (HF API) | 1024 | 8192 | 한국어·영어(한국어 데이터 추가 학습) | 확인한 카드에 비교 수치 없음 |
| KURE-v3 | 1,140,918,272 (HF API) | 2048 (MRL 256~2048) | 8192 | 한국어·영어 | 카드 주장: MTEB(kor,v2) Retrieval nDCG@10 0.8027(자체 보고) |

- 성능 수치는 모두 **모델 제공자가 자기 카드에 게시한 값**이며 평가 데이터·조건이 다르다. 같은 모델(bge-m3, e5-base, gte)도 인용한 카드에 따라 수치가 달라지므로, 서로 다른 카드의 수치를 한 표에서 직접 비교하면 안 된다.

### 2.3 ONNX 변환본

| 변환 저장소 | 라이선스 메타데이터 | base_model | 저장소 LICENSE 파일 | 판정과 근거 | 1차 출처 URL |
| --- | --- | --- | --- | --- | --- |
| onnx-community/Qwen3-Embedding-0.6B-ONNX | 없음(null) | Qwen/Qwen3-Embedding-0.6B | 없음 | **조건부**: 원본 Apache-2.0 파생물로 보이지만 변환 저장소 자체엔 라이선스 선언이 없음. 배포 시 원본 카드·Apache-2.0 사본과 출처 표시 필요 | [저장소](https://huggingface.co/onnx-community/Qwen3-Embedding-0.6B-ONNX) |
| Xenova/bge-m3 | `mit` | BAAI/bge-m3 | 없음 | **원본과 동일(MIT)** 표기 확인 | [저장소](https://huggingface.co/Xenova/bge-m3) |
| Xenova/multilingual-e5-small | 없음(null) | intfloat/multilingual-e5-small | 없음 | **조건부**: 원본 MIT 파생물이나 변환 저장소엔 라이선스 표기 없음 | [저장소](https://huggingface.co/Xenova/multilingual-e5-small) |
| Xenova/multilingual-e5-base | 없음(null) | intfloat/multilingual-e5-base | 없음 | **조건부**: 원본 MIT 파생물이나 변환 저장소엔 라이선스 표기 없음 | [저장소](https://huggingface.co/Xenova/multilingual-e5-base) |
| onnx-community/gte-multilingual-base | 없음(null) | Alibaba-NLP/gte-multilingual-base | 없음 | **조건부**: 원본 Apache-2.0 파생물이나 변환 저장소엔 라이선스 표기 없음 | [저장소](https://huggingface.co/onnx-community/gte-multilingual-base) |

- 위 변환 저장소는 모두 `gated: false`다.
- HF API 검색에서 snowflake-arctic-embed-m-v2.0의 커뮤니티 ONNX 변환본(`electroglyph/...`, `license: apache-2.0` 태그)과 KURE-v1·리랭커의 커뮤니티 변환본도 확인했다. 비공식 변환본은 저장소마다 라이선스 표기가 달라 개별 확인이 필요하다.
- 변환본은 원본을 ONNX로 바꾼 파생물이므로 원본 라이선스가 승계된다고 보는 것이 자연스럽지만, 저장소 자체에 라이선스 선언이 없는 경우 "명시적 동일 라이선스"라고 단정하지 않고 조건부로 분류했다.

## 3. 리랭커

_리랭커는 설계에서 아직 채택이 정해지지 않은 선택 후보다. 1차 출처 확인 결과만 적는다._

| 모델 | license 필드 | 저장소 LICENSE | 크기 | gated | 판정·주의 | 1차 출처 URL |
| --- | --- | --- | --- | --- | --- | --- |
| BAAI/bge-reranker-v2-m3 | `license: apache-2.0` | HF 모델 저장소에 LICENSE 파일 없음. FlagEmbedding GitHub LICENSE는 MIT(코드 저장소 기준) | 567,755,777 (HF API) | false | **상용 가능**. 모델 카드 선언은 Apache-2.0. 학습 데이터 제약·AUP·출력 귀속 문구 없음. ONNX 변환본은 커뮤니티 저장소만 확인 | [모델 카드](https://huggingface.co/BAAI/bge-reranker-v2-m3) |
| Qwen/Qwen3-Reranker-0.6B | `license: apache-2.0` | HF 모델 저장소에 LICENSE 파일 없음 | 595,776,512 (HF API) | false | **상용 가능**. base_model은 Qwen/Qwen3-0.6B-Base. AUP·출력 귀속·사용자 수 제한 문구 없음 | [모델 카드](https://huggingface.co/Qwen/Qwen3-Reranker-0.6B) |

- 리랭커도 모델 저장소에 `LICENSE` 파일이 없다. Electron 앱에 모델을 동봉·배포하려면 Apache-2.0 전문과 저작권 고지를 별도로 첨부해야 한다.

## 4. 런타임·저장소

### 4.1 버전·라이선스·고지 의무

확인일 2026-12-15 npm registry 최신 메타데이터와 unpkg 패키지 파일 목록 기준.

| 구성 요소 | 버전 | 라이선스 | Electron 앱 배포 시 고지 의무 | Windows x64 지원 | 1차 출처 URL |
| --- | --- | --- | --- | --- | --- |
| `@huggingface/transformers` (transformers.js) | 4.3.2 | Apache-2.0 | 패키지에 `LICENSE`(11,358바이트) 포함. `NOTICE` 파일 없음. Apache-2.0에 따라 라이선스 사본·저작권 고지 유지, 수정 시 변경 표시 | 순수 JS/TS + 네이티브 런타임 의존 | [npm](https://www.npmjs.com/package/@huggingface/transformers), [LICENSE](https://github.com/huggingface/transformers.js/blob/main/LICENSE) |
| `@huggingface/tokenizers` | 0.2.0 | Apache-2.0 | Apache-2.0 사본·고지 포함 | 패키지 자체는 JS/네이티브 바인딩 구조(실행 검증 안 함) | [npm](https://www.npmjs.com/package/@huggingface/tokenizers) |
| `@huggingface/jinja` | ^0.5.10 | MIT | MIT 저작권·허가 문구 포함 | JS | [npm](https://www.npmjs.com/package/@huggingface/jinja) |
| `onnxruntime-node` | 1.31.1 (transformers.js 4.3.2는 1.30.0 고정 의존) | MIT | npm 패키지에 LICENSE·ThirdPartyNotices 파일 없음. 배포 시 MIT 전문과 저장소의 `ThirdPartyNotices.txt`(334,780자, 다수 서드파티 고지 포함)를 함께 포함해야 함 | 지원. Windows x64용 `onnxruntime.dll`, `DirectML.dll`, `dxcompiler.dll`, `onnxruntime_binding.node` 포함. Node.js v16+(v20+ 권장), Electron v15+(v28+ 권장) | [npm](https://www.npmjs.com/package/onnxruntime-node), [LICENSE](https://github.com/microsoft/onnxruntime/blob/main/LICENSE), [ThirdPartyNotices.txt](https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt) |
| `onnxruntime-web` | 1.31.1 (transformers.js 4.3.2는 1.31.0-dev 스냅숏 고정) | MIT | MIT 전문 포함. WebAssembly 빌드는 별도 서드파티 고지 확인 필요 | 브라우저/WASM, Node 호환 | [npm](https://www.npmjs.com/package/onnxruntime-web) |
| `sharp` | 0.35.6 (transformers.js는 ^0.35.4 요청) | Apache-2.0 (패키지 LICENSE Apache-2.0) | Apache-2.0 고지 포함. 아래 `@img/sharp-*` LGPL 바이너리 주의 | Node.js >= 20.9.0, Windows x64 사전 빌드 있음 | [npm](https://www.npmjs.com/package/sharp), [LICENSE](https://github.com/lovell/sharp/blob/main/LICENSE) |
| `@img/sharp-win32-x64` / `@img/sharp-libvips-win32-x64` | 0.35.6 / 1.3.5 | 각각 `Apache-2.0 AND LGPL-3.0-or-later` / `LGPL-3.0-or-later` | **조건부**: LGPL-3.0-or-later 고지·라이선스 사본 첨부, libvips 소스 제공 또는 서면 약정 등 LGPL 조건을 배포 방식에 맞게 확인해야 함 | Windows x64 사전 빌드 libvips 바이너리 제공 | [sharp-win32-x64](https://www.npmjs.com/package/@img/sharp-win32-x64), [sharp-libvips-win32-x64](https://www.npmjs.com/package/@img/sharp-libvips-win32-x64) |
| `sqlite-vec` | 0.1.9 | MIT OR Apache-2.0 | 선택한 라이선스(MIT 또는 Apache-2.0)의 사본·고지 포함 | optionalDependencies에 `sqlite-vec-windows-x64` 존재. 단 pre-v1 "breaking changes" 경고 및 Windows 로드 실패 이슈 보고 있음 | [npm](https://www.npmjs.com/package/sqlite-vec), [저장소](https://github.com/asg017/sqlite-vec) |

- transformers.js 4.3.2의 `package.json` 의존성: `sharp ^0.35.4`, `onnxruntime-web 1.31.0-dev.20260914-8d85527a0`, `onnxruntime-node 1.30.0`, `@huggingface/jinja ^0.5.10`, `@huggingface/tokenizers ^0.2.0`.
- `onnxruntime-node`는 Electron의 메인 프로세스에서 Node API로 로드하는 네이티브 모듈이다. Windows x64 바이너리가 패키지에 들어 있으나, asar 아카이브 안/밖 배치와 실제 Electron 버전 호환은 실행 검증이 필요하다(이 작업에서는 코드 변경·설치를 하지 않아 미확인).

### 4.2 Electron 번들 고지 체크리스트

- 앱의 "오픈소스 라이선스" 화면/파일에 최소한 다음을 포함한다.
  - Apache-2.0 전문과 해당 구성 요소의 저작권 고지: transformers.js, @huggingface/tokenizers, sharp, (사용 시) Apache-2.0 모델.
  - MIT 전문과 저작권 고지: onnxruntime-node, onnxruntime-web, @huggingface/jinja, MIT 모델, (사용 시) sqlite-vec.
  - `onnxruntime`의 `ThirdPartyNotices.txt` 전문(저장소에서 복사).
  - LGPL-3.0-or-later 전문과 libvips 고지: `sharp`의 Windows 바이너리를 포함하는 경우. libvips 소스 제공/서면 약정 등 LGPL 요구 사항은 배포 형태에 맞게 확인한다.
  - 모델 라이선스 원문 사본: 모델 저장소에 LICENSE 파일이 없는 경우가 많으므로 Apache-2.0/MIT 표준 전문과 모델 카드의 저작권자·출처 URL을 함께 기록한다.
  - (KURE-v3를 쓰지 않는다면 불필요) OpenMDW-1.1 전문과 `NOTICE` 유지.
- 모델 다운로드 시점에 사용자에게 라이선스·출처를 보여주고, 로컬 모델 폴더에 라이선스 파일을 함께 저장하는 것이 고지 의무 이행에 단순하다. 단, 이는 제안이며 설계 승인 사항이 아니다.

### 4.3 sqlite-vec 사용 가능성 메모

- 라이선스는 MIT OR Apache-2.0으로 상용 이용에 문제없다.
- npm `optionalDependencies`에 Windows x64 사전 빌드가 있어 Windows 지원 자체는 표기돼 있다. 다만 저장소 README가 pre-v1이며 "expect breaking changes"라고 경고하고, 이전 조사 보고서([[90-reference/llm-wiki-v2-research]])에 Windows 로드 실패 사례([openclaw #68892](https://github.com/openclaw/openclaw/issues/68892))가 있다. 이번 작업에서 로드 테스트는 하지 않았다.

## 5. Hugging Face 다운로드 조건

### 5.1 확인 결과

- **게이트**: 이번에 확인한 후보 중 `google/embeddinggemma-300m`만 `gated: manual`이고, 나머지(Qwen3-Embedding-0.6B, bge-m3, nomic v1.5/v2, multilingual-e5-small/base, gte-multilingual-base, snowflake-arctic-embed-m-v2.0, KURE-v1, BGE-m3-ko, KURE-v3, bge-reranker-v2-m3, Qwen3-Reranker-0.6B, ONNX 변환본들)는 모두 `gated: false`다. 공개 모델 raw 파일은 로그인 없이 내려받는 것을 직접 확인했다.
- **약관 원문(2026-12-15 확인)**:
  - HF ToS: 콘텐츠에 합리적이고 관례적인 라이선스 고지가 있으면 그 라이선스 조건이 유지되며, 어느 당사자도 해당 라이선스 고지를 제거할 수 없다. 사용자가 내려받은 콘텐츠는 사용자 위험과 콘텐츠에 붙은 조건에 따른다.
  - HF ToS: 사용자가 공개한 콘텐츠에 대해 HF 플랫폼을 통해 사용·표시·복제·배포·파생물 작성 권한을 부여한다는 조항이 있으나, 이는 플랫폼 내 사용 권한이며 모델 자체 라이선스를 바꾸지 않는다.
  - HF ToS·Hub 다운로드/게이트 문서 어디에서도 "앱이 최종 사용자 PC에서 공개 모델을 자동으로 내려받는 행위"를 금지하는 조항은 찾지 못했다. gated 모델은 "인증된 사용자만 파일 다운로드 가능"이라고 문서화돼 있다.
- **앱이 대신 내려받기**: 공개·비게이트 모델을 앱이 자동으로 받는 것은 HF ToS가 명시적으로 금지하지 않는다. 다만 ToS는 HF 서비스를 이용하는 주체에게 적용되고, 최종 사용자에게 별도 HF 약관 동의를 받아야 하는지에 대한 명시는 없다(미확인). 모델 라이선스 의무는 앱 배포자가 부담하므로, 다운로드 전에 앱이 해당 라이선스 고지를 제공하는 편이 안전하다.
- **미러·재배포**: HF ToS는 콘텐츠 라이선스를 제거하지 못하게 할 뿐 재배포 권한을 추가로 주지 않는다. Apache-2.0·MIT 모델은 각 라이선스 조건(사본·고지·변경 표시)을 지키면 앱에 모델을 미러링·번들할 수 있다. gated 모델은 저작권자의 접근 통제와 약관에 따라야 하므로 자동 미러링 대상에서 제외한다.
- **속도 제한**: HF 문서는 익명 사용자(IP당) 기준 500 API 요청·3,000 resolver 요청·100 페이지/5분 창을 안내하며 값은 변경될 수 있다고 밝힌다. 첫 실행 다운로드는 재시도·이어받기·캐시를 설계해야 한다.
- 참고: HF 문서의 제한 수치는 서비스 정책이므로 구현 시점에 다시 확인한다.

1차 출처:

- [HF Terms of Service](https://huggingface.co/terms-of-service)
- [Downloading models](https://huggingface.co/docs/hub/en/models-downloading)
- [Gated models](https://huggingface.co/docs/hub/en/models-gated)
- [Security tokens](https://huggingface.co/docs/hub/en/security-tokens)
- [Rate limits](https://huggingface.co/docs/hub/rate-limits)

## 6. 결론 표

분류 기준: "상용 가능"은 라이선스상 상용 이용·재배포가 허용되고 고지 의무가 표준적인 경우, "조건부"는 추가 확인·협의·상속 조건이 붙는 경우, "제외"는 상용 이용이 불가하거나 자동 다운로드 조건이 맞지 않는 경우다.

| 모델이나 라이브러리 | 라이선스 | 상용 이용 | 재배포 | 고지 의무 | 주의 사항 | 1차 출처 URL |
| --- | --- | --- | --- | --- | --- | --- |
| Qwen3-Embedding-0.6B | Apache-2.0 | 상용 가능 | 허용(조건 충족 시) | Apache-2.0 사본·저작권 고지·변경 표시 | HF 저장소에 LICENSE 파일 없음. 카드 frontmatter가 근거. 학습 데이터 상세 없음 | [모델 카드](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B) |
| bge-m3 | MIT | 상용 가능 | 허용 | MIT 사본·저작권 고지 | HF 저장소에 LICENSE 파일 없음. GitHub FlagEmbedding MIT | [모델 카드](https://huggingface.co/BAAI/bge-m3) |
| nomic-embed-text-v1.5 | Apache-2.0 | 상용 가능(영어 전용) | 허용 | Apache-2.0 사본·고지 | 한국어 미지원으로 이번 후보 순위 제외 | [모델 카드](https://huggingface.co/nomic-ai/nomic-embed-text-v1.5) |
| nomic-embed-text-v2-moe | Apache-2.0 | **조건부**: 카드상 Apache-2.0이나 "commercial inquiries → sales" 블로그 문구와의 관계가 미해소 | 허용(조건 충족 시) | Apache-2.0 사본·고지 | HF 토론 #23 무응답. 상용 도입 전 저작자 확인 권장 | [모델 카드](https://huggingface.co/nomic-ai/nomic-embed-text-v2-moe), [토론 #23](https://huggingface.co/nomic-ai/nomic-embed-text-v2-moe/discussions/23) |
| multilingual-e5-small | MIT | 상용 가능 | 허용 | MIT 사본·고지 | HF 저장소에 LICENSE 파일 없음. 성능 비교 수치 미확인 | [모델 카드](https://huggingface.co/intfloat/multilingual-e5-small) |
| multilingual-e5-base | MIT | 상용 가능 | 허용 | MIT 사본·고지 | HF 저장소에 LICENSE 파일 없음 | [모델 카드](https://huggingface.co/intfloat/multilingual-e5-base) |
| gte-multilingual-base | Apache-2.0 | 상용 가능 | 허용 | Apache-2.0 사본·고지 | HF 저장소에 LICENSE 파일 없음. 별도 Alibaba Cloud 상업 API와 혼동 주의 | [모델 카드](https://huggingface.co/Alibaba-NLP/gte-multilingual-base) |
| snowflake-arctic-embed-m-v2.0 | Apache-2.0 | 상용 가능 | 허용 | Apache-2.0 사본·고지 | 카드에 "commercial purposes free of charge" 명시. HF 저장소에 LICENSE 파일 없음 | [모델 카드](https://huggingface.co/Snowflake/snowflake-arctic-embed-m-v2.0) |
| KURE-v1 | MIT | 상용 가능 | 허용 | MIT 사본·고지 | 한국어 특화. 카드에 비교 성능 수치 미확인 | [모델 카드](https://huggingface.co/nlpai-lab/KURE-v1) |
| BGE-m3-ko | Apache-2.0 | 상용 가능 | 허용 | Apache-2.0 사본·고지 | bge-m3 한국어 추가 학습 파생. 비교 성능 수치 미확인 | [모델 카드](https://huggingface.co/dragonkue/BGE-m3-ko) |
| KURE-v3 | Apache-2.0 + OpenMDW-1.1 고지 | **조건부**: 원본 Nemotron의 OpenMDW-1.1·NOTICE 유지 필요 | 허용(조건 충족 시) | Apache-2.0 + OpenMDW-1.1 전문·NOTICE 유지 | 1.1B로 소형 기준 밖. 원본 라이선스 상속 범위 확인 필요 | [모델 카드](https://huggingface.co/nlpai-lab/KURE-v3) |
| google/embeddinggemma-300m | Gemma 라이선스 | **제외** | 약관 동의 필요 | 별도 약관·고지 | `gated: manual`(로그인·승인 필요), 자동 다운로드 불가, 별도 이용 제한 정책 | [모델 카드](https://huggingface.co/google/embeddinggemma-300m) |
| jina-embeddings-v3 | CC-BY-NC-4.0 | **제외** | 비상업 한정 | 저작자 표시 등 | 비상업 전용. 상업 사용은 별도 문의 | [모델 카드](https://huggingface.co/jinaai/jina-embeddings-v3) |
| onnx-community/Qwen3-Embedding-0.6B-ONNX | 라이선스 메타데이터 없음(원본 Apache-2.0) | **조건부**: 원본 Apache-2.0 승계 소지, 저장소 선언 없음 | 허용(원본 조건 충족 시) | 원본 Apache-2.0 사본·고지·출처 표시 | 변환 저장소에 LICENSE 없음 | [저장소](https://huggingface.co/onnx-community/Qwen3-Embedding-0.6B-ONNX) |
| Xenova/bge-m3 | MIT | 상용 가능 | 허용 | MIT 사본·고지 | 변환 저장소에 LICENSE 파일 없음, `license: mit` 태그만 | [저장소](https://huggingface.co/Xenova/bge-m3) |
| Xenova/multilingual-e5-small | 라이선스 메타데이터 없음(원본 MIT) | **조건부**: 원본 MIT 승계 소지, 저장소 선언 없음 | 허용(원본 조건 충족 시) | 원본 MIT 사본·고지 | 변환 저장소에 LICENSE 없음 | [저장소](https://huggingface.co/Xenova/multilingual-e5-small) |
| Xenova/multilingual-e5-base | 라이선스 메타데이터 없음(원본 MIT) | **조건부**: 원본 MIT 승계 소지, 저장소 선언 없음 | 허용(원본 조건 충족 시) | 원본 MIT 사본·고지 | 변환 저장소에 LICENSE 없음 | [저장소](https://huggingface.co/Xenova/multilingual-e5-base) |
| onnx-community/gte-multilingual-base | 라이선스 메타데이터 없음(원본 Apache-2.0) | **조건부**: 원본 Apache-2.0 승계 소지, 저장소 선언 없음 | 허용(원본 조건 충족 시) | 원본 Apache-2.0 사본·고지 | 변환 저장소에 LICENSE 없음 | [저장소](https://huggingface.co/onnx-community/gte-multilingual-base) |
| BAAI/bge-reranker-v2-m3 | Apache-2.0 | 상용 가능 | 허용 | Apache-2.0 사본·고지 | HF 저장소에 LICENSE 파일 없음. FlagEmbedding GitHub는 MIT | [모델 카드](https://huggingface.co/BAAI/bge-reranker-v2-m3) |
| Qwen3-Reranker-0.6B | Apache-2.0 | 상용 가능 | 허용 | Apache-2.0 사본·고지 | HF 저장소에 LICENSE 파일 없음 | [모델 카드](https://huggingface.co/Qwen/Qwen3-Reranker-0.6B) |
| @huggingface/transformers 4.3.2 | Apache-2.0 | 상용 가능 | 허용 | Apache-2.0 사본·고지, 수정 표시 | 패키지에 LICENSE 포함, NOTICE 없음. 의존성으로 LGPL libvips(sharp) 유입 | [LICENSE](https://github.com/huggingface/transformers.js/blob/main/LICENSE) |
| onnxruntime-node 1.31.1 / 1.30.0 | MIT | 상용 가능 | 허용 | MIT 전문 + ThirdPartyNotices.txt | npm 패키지에 라이선스·고지 파일이 없어 앱에서 직접 포함. Windows x64 바이너리 포함 | [LICENSE](https://github.com/microsoft/onnxruntime/blob/main/LICENSE), [ThirdPartyNotices.txt](https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt) |
| onnxruntime-web 1.31.1 | MIT | 상용 가능 | 허용 | MIT 사본·고지 | transformers.js 4.3.2는 dev 스냅숏 1.31.0-dev 고정 | [npm](https://www.npmjs.com/package/onnxruntime-web) |
| @huggingface/tokenizers 0.2.0 | Apache-2.0 | 상용 가능 | 허용 | Apache-2.0 사본·고지 | transformers.js의 의존성 | [npm](https://www.npmjs.com/package/@huggingface/tokenizers) |
| sharp 0.35.6 + @img/sharp-win32-x64 / libvips-win32-x64 | Apache-2.0 AND LGPL-3.0-or-later / LGPL-3.0-or-later | **조건부**: LGPL 의무 확인 필요 | 허용(LGPL 조건 준수 시) | Apache-2.0 + LGPL-3.0-or-later 사본·고지, libvips 소스 제공/서면 약정 등 | transformers.js가 설치. Windows x64 사전 빌드 존재. Node.js >=20.9.0 | [npm sharp-win32-x64](https://www.npmjs.com/package/@img/sharp-win32-x64), [npm libvips](https://www.npmjs.com/package/@img/sharp-libvips-win32-x64) |
| sqlite-vec 0.1.9 | MIT OR Apache-2.0 | 상용 가능 | 허용 | 선택 라이선스 사본·고지 | pre-v1 불안정 경고, Windows 로드 실패 이슈 보고 | [npm](https://www.npmjs.com/package/sqlite-vec), [저장소](https://github.com/asg017/sqlite-vec) |

## 7. 한국어 지원 상용 가능 후보 순위

기준: 크기(파라미터·비임베딩 파라미터)와 다국어 성능(출처가 있는 수치만). 성능 수치는 벤더 자체 보고이고 평가 조건이 달라 절대 비교가 아니다. 라이선스가 명확한 후보를 우선했다.

1. **Snowflake/snowflake-arctic-embed-m-v2.0** — 305M 전체(비임베딩 113M), Apache-2.0, 카드에 상용 무료 이용 명시. 한국어 포함 74개 언어 태그. 자체 카드 표에서 BEIR 55.4, MIRACL 55.2로 305M급 및 568M급 비교군보다 높은 수치를 보고했다. 라이선스 문구와 크기·성능 근거가 가장 균형 있다.
2. **Qwen3-Embedding-0.6B** — 596M, Apache-2.0, 100개 이상 언어. 카드 벤치마크 Mean(Task) 64.33으로 인용한 수치 중 가장 높다(다른 벤치마크라 직접 비교 불가). 1순위보다 약 2배 크지만 품질 상한을 노릴 때 적합하다.
3. **Alibaba-NLP/gte-multilingual-base** — 305M, Apache-2.0, 한국어 포함 75개 언어. Nomic v2 카드 표에서 mGTE Base BEIR 51.10/MIRACL 63.40, Snowflake 카드 표에서 gte BEIR 51.1/MIRACL 52.3으로 수치가 갈리지만 크기 대비 준수한 다국어 성능 근거가 있다.
4. **intfloat/multilingual-e5-base** — 278M, MIT, 한국어 포함 94개 언어. 라이선스가 단순하고 크기가 작다. 카드별 수치는 BEIR 48.88/51.4, MIRACL 62.30/54.0로 엇갈린다.
5. **intfloat/multilingual-e5-small** — 118M, MIT, 한국어 포함 94개 언어. 가장 작아 Electron 번들·첫 다운로드 부담이 최소다. 확인한 카드 표에 성능 수치가 없어 품질은 별도 측정이 필요하다.
6. **BAAI/bge-m3** — 약 568M, MIT, 100개 이상 언어. 생태계가 넓지만 크기가 크고, 인용한 두 카드의 MIRACL 수치가 69.20/56.8로 엇갈려 품질 비교 근거가 약하다.
7. **한국어 특화: nlpai-lab/KURE-v1(MIT), dragonkue/BGE-m3-ko(Apache-2.0)** — 둘 다 약 568M, 한국어·영어 지원, bge-m3 기반 또는 bge-m3 기반 파생으로 라이선스는 상용 가능하다. KURE-v1은 카드에서 한국어 검색 성능 우위를 주장하지만 이번에 확인한 카드에 비교 수치가 없고, BGE-m3-ko도 비교 수치가 없어 일반 후보보다 아래에 두었다. 한국어 위키 품질이 중요하면 별도 평가로 순위를 올릴 수 있다.

- 조건부 후보: `KURE-v3`(1.14B, OpenMDW-1.1 고지 상속 확인 필요), `nomic-embed-text-v2-moe`(상업 문의 블로그 문구 미해소). 순위에서 제외.
- 제외: `jina-embeddings-v3`(비상업), `google/embeddinggemma-300m`(수동 게이트·Gemma 약관), `nomic-embed-text-v1.5`(영어 전용).
- ONNX 실행을 전제로 하면 Xenova/bge-m3만 변환 저장소에 MIT 표기가 있고, 나머지는 원본 라이선스 사본·출처를 직접 고지해야 한다.

## 8. 조사 기록과 미확인 사항

- 웹 검색(`web_search`)은 총 13회 수행했다. 그 밖의 확인은 HF API, raw README/LICENSE, HF ToS·Hub 문서, GitHub API, npm registry, unpkg 메타데이터 직접 조회로 수행했다(2026-12-15).
- 미확인·확인 필요:
  - 이 문서는 법률 검토가 아니다. 최종 상용 배포 전 각 라이선스의 의무 이행 방식(특히 LGPL-3.0-or-later libvips, OpenMDW-1.1 상속, HF ToS의 최종 사용자 적용 범위)을 법무로 확인해야 한다.
  - 대부분 HF 모델 저장소에 `LICENSE` 파일이 없고 카드 frontmatter·태그가 유일한 선언이다. 카드 선언과 별도 라이선스 파일의 법적 효력 차이는 확인하지 않았다.
  - 학습 데이터 라이선스·출처는 모델 카드 수준만 확인했고 감사하지 않았다.
  - ONNX 변환 저장소는 라이선스 메타데이터가 비어 있는 경우가 많아 파생물 승계를 추정으로 분류했다.
  - Electron 앱에서 transformers.js·onnxruntime-node·sqlite-vec를 실제로 설치·로드·패키징해 검증하지 않았다(이 작업은 조사이며 코드 변경 없음). asar 패키징, 네이티브 바이너리 로드, Windows DirectML 동작은 미확인이다.
  - 성능 수치는 전부 모델 제공자 자체 보고이며, 독립 평가나 이 프로젝트 데이터(한국어 위키)에서의 측정은 하지 않았다.
- 관련 조사: [[90-reference/llm-wiki-v2-research]] (이전 조사에서 라이선스 미확인으로 남았던 항목을 이 문서에서 1차 출처로 갱신).
