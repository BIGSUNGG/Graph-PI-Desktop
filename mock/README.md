# 목업

이 디렉터리는 기획 확인용 목업이다. React + Astryx + Vite로 만들었으며 실제 Pi 하네스 패키지나 Orca 연동은 없다.

## 실행 (저장소 루트의 `node_modules` 사용)

```bash
cd mock
../node_modules/.bin/vite          # 개발 서버
../node_modules/.bin/vite build    # dist/ 생성
node inline.mjs                    # dist/single.html (단일 파일, file:// 에서 열림)
```

`dist/single.html`은 JS·CSS를 모두 인라인한 파일이다. 타입 검사는 `../node_modules/.bin/tsc -p mock/tsconfig.json`.
