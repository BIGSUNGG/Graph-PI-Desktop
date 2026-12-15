---
type: reference
status: active
updated: 2026-12-16
tags: [llm-wiki, embedding, onnx, reference]
---

# LLM Wiki v2 임베딩 S10 사전 검증

한 줄 요약: Snowflake/snowflake-arctic-embed-m-v2.0 리비전 `95c27414…`의 `onnx/model.onnx`(fp32)와 `tokenizer.json`을 onnxruntime-node·@huggingface/tokenizers로 실행해 S10 검증 1~6을 통과한 기록이다.

관련 문서: [[10-architecture/llm-wiki-v2-design]], [[90-reference/llm-wiki-v2-embedding-licenses]]

확인일: 2026-12-16. 실행 환경: Windows x64, Node.js(저장소 개발 셸), Electron 45.4.1(`ELECTRON_RUN_AS_NODE=1`), onnxruntime-node 1.31.1, @huggingface/tokenizers 0.2.0. Python 기준 출력은 uv Python 3.12 + `torch==2.5.1+cpu` + `transformers==4.46.3`로 같은 리비전의 `model.safetensors`를 실행해 만들었다.

## 1. 고정 값

| 항목 | 값 |
| --- | --- |
| 모델 저장소 | `Snowflake/snowflake-arctic-embed-m-v2.0` |
| 리비전 | `95c2741480856aa9666782eb4afe11959938017f` |
| ONNX 파일 | `onnx/model.onnx` (1,226,099,913 bytes, sha256 `c0c53d7f49a2db60761b92b7bbf5be87a7b3cf5d92dbbd7f1b5028bd5a40aa39`) |
| 토크나이저 파일 | `tokenizer.json` (17,083,009 bytes, sha256 `f1cc44ad7faaeec47241864835473fd5403f2da94673f3f764a77ebcb0a803ec`) |
| 합계 크기 | 1,243,182,922 bytes (약 1.2GB, 파일 2개) |
| 차원 | 768 |
| 풀링 | CLS(첫 토큰). ONNX의 `sentence_embedding` 출력도 CLS를 L2 정규화한 값과 코사인 1.0으로 같았다 |
| 접두어 | 쿼리에만 `query: `, 문서에는 없음 |
| 최대 입력 | 모델 카드 8192 tokens. API는 동적 입력 길이 |
| 라이선스 | Apache-2.0 (모델 카드 선언. HF 저장소에 `LICENSE` 파일은 없음) |
| 소스 | [모델 카드](https://huggingface.co/Snowflake/snowflake-arctic-embed-m-v2.0) |

- ONNX 입력은 `input_ids`, `attention_mask` 두 개(int64, `[1, seq]`)이고 출력은 `token_embeddings` `[1, seq, 768]`, `sentence_embedding` `[1, 768]`이다. 의미 검색에는 `sentence_embedding`을 그대로 써도 되지만 계획은 CLS + L2 정규화로 고정한다.
- `@huggingface/tokenizers` 0.2.0은 순수 JS·의존성 0개이며 네이티브 바인딩이 없다. `new Tokenizer(tokenizerJson, tokenizerConfig)`로 로드했고 `tokenizer_config.json` 없이 빈 객체를 넘겨도 인코딩 결과가 같았다.
- `onnxruntime-node` 1.31.1의 Windows x64 바이너리는 `node_modules/onnxruntime-node/bin/napi-v6/win32/x64/`에 있다(`onnxruntime_binding.node`, `onnxruntime.dll`, `DirectML.dll`, `dxcompiler.dll`).

## 2. 검증 결과

| 번호 | 기준 | 결과 |
| --- | --- | --- |
| 1 | 공식 저장소의 고정 리비전에 ONNX 파일 | 통과. HF 파일 트리 API에서 `onnx/model.onnx`와 LFS sha256·크기를 확인했고 내려받은 파일 해시가 일치했다 |
| 2 | onnxruntime-node 1.31.1 CPU가 로드 | 통과. 세션 생성 955ms(첫 로드, 모델 1.2GB), 이후 1회 임베딩 약 90~130ms(문장 1개, 19 토큰) |
| 3 | @huggingface/tokenizers로 한·영 토크나이즈 | 통과. `한국어 tokenizer 동작 확인`이 `<s>`, `▁한국어`, `▁to`, `ken`, `izer`… 8토큰으로 인코딩 |
| 4 | 모델 카드 파이썬 사용 예와 코사인 ≥ 0.99 | 통과. fp32 ONNX와 Python `torch` 기준 출력의 코사인 최솟값 `0.9999999999978582` (쿼리 1·문서 3). int8(`onnx/model_int8.onnx`)은 최소 `0.9485`로 0.99 미만이라 채택하지 않았다 |
| 5 | 호스트 Node와 패키지 앱 경로에서 네이티브 로드 | 통과(런타임). 같은 스크립트를 Node.js와 Electron 45.4.1 실행 파일(`ELECTRON_RUN_AS_NODE=1`)로 각각 실행해 둘 다 같은 코사인·토큰 결과를 냈다. asar로 묶인 배포 패키지 자체는 아직 빌드하지 않아 미확인이며 S12 패키징에서 다시 확인해야 한다 |
| 6 | 한국어 질의 10개 top-5가 키워드 전용보다 나음 | 통과. 20문서 코퍼스에서 우리 말 질의 10개의 정답 문서 top-5 포함: 임베딩 10/10, 공백 2글자 이상 키워드 겹침 6/10 |

- 4번의 Python 기준은 모델 카드의 Transformers 사용 예(`AutoModel.from_pretrained(..., add_pooling_layer=False, trust_remote_code=True)`, `model(**tokens)[0][:, 0]`, L2 정규화)를 따랐다. 로컬에 xformers가 없어 `config.json`의 `use_memory_efficient_attention`·`unpad_inputs`를 `false`로 바꿔 실행했고, 그 결과를 fp32 ONNX와 비교했다. 카드의 sentence-transformers 예(`prompt_name="query"`)는 사용하지 않았다.
- 6번의 코퍼스·질의·점수 함수는 일회성 spike 스크립트(`scripts/spike-embed.mjs`)의 고정 배열이다. 실제 위키 문서 품질 평가는 S16에서 따로 한다.
- spike 스크립트와 내려받은 모델 파일은 저장소에 남기지 않았다. 재현 시 같은 리비전 파일을 내려받아 같은 값을 확인하면 된다.

## 3. 선택과 폐기

- **fp32 `onnx/model.onnx` 채택**: int8 양자화본은 311MB로 작지만 Python fp32 기준과의 코사인 최솟값이 0.9485로 기준 0.99를 통과하지 못했다. fp32는 1.2GB로 크지만 기준을 사실상 완전히 재현한다(1.0). 다운로드 크기 부담은 [[10-architecture/llm-wiki-v2-design]] §6.6의 다운로드 알림·진행 표시가 담당한다.
- **토크나이저 단독 파일**: `tokenizer_config.json`을 추가로 내려받지 않아도 인코딩이 같아 한국어·영어 처리에 차이가 없었다. `MODEL_SPEC.files`는 `onnx/model.onnx`와 `tokenizer.json` 두 파일로 둔다.
- **대체 모델(D22 bge-m3, D27 Qwen3)으로 넘어가지 않는다**: S10 1~6을 통과했으므로 설계의 폴백 조건(통과하지 못할 때만 다음 후보)에 해당하지 않는다.

## 4. 남은 확인

- asar 패키지 안 Electron 앱에서 `onnxruntime-node` 네이티브 바이너리(`bin/napi-v6/win32/x64/*.dll`, `.node`)와 `@huggingface/tokenizers`가 실제로 로드되는지는 S12 패키징에서 확인한다. 현재는 Electron 런타임(개발 node_modules)에서 로드만 확인했다.
- 모델 폴더의 `LICENSE`·`NOTICE.md` 문구와 다운로드 구현은 S11에서 [[10-architecture/llm-wiki-v2-design]] §6.6·§9.3에 따라 만든다.
