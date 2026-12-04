# 법무 계산 데스크

법정기간 마감일, 소송비용, 가사·상속 계산기를 한 페이지에 모은 정적 웹사이트입니다.
서버·DB 없이 HTML/CSS/JS만으로 동작하고, 입력값은 각 사용자의 브라우저 밖으로 나가지 않습니다.

## 파일 구성

| 파일 | 내용 |
|---|---|
| `index.html` | 화면 구조 |
| `css/style.css` | 디자인 (라이트·다크 모드) |
| `js/app.js` | 계산 로직 · 공휴일 표(2025~2027) · 절차 목록 |
| `manifest.webmanifest`, `sw.js` | 휴대폰 홈 화면 설치 · 오프라인 동작 |
| `icons/` | 파비콘, 앱 아이콘, 카톡 공유 미리보기 이미지(`og.png`) |

## 인터넷에 올리기 (무료)

### 방법 1. Netlify Drop — 가장 쉬움 (5분)
1. https://app.netlify.com/drop 접속 (무료 가입)
2. 이 폴더(`legal-calc-desk`) 통째로 끌어다 놓기
3. `https://임의이름.netlify.app` 주소가 바로 생김 → Site settings에서 이름 변경 가능
4. 수정할 때는 Deploys 탭에 폴더를 다시 끌어다 놓기

### 방법 2. GitHub Pages
1. GitHub에 새 저장소를 만들고 이 폴더의 파일을 올림
2. 저장소 Settings → Pages → Branch: `main` / `(root)` → Save
3. 1~2분 뒤 `https://아이디.github.io/저장소이름/` 에서 열림

### 방법 3. 내 컴퓨터에서만 보기
`index.html`을 더블클릭하면 브라우저에서 바로 열립니다 (오프라인 설치 기능만 빠짐).

## 소송비용액 확정 (판결문 AI 분석)

민사·가사 계산기 > "소송비용액 확정"에서 판결문(PDF·스캔본·사진)을 첨부하면 Gemini가 바로 읽고 심급별 소가, 상소 제기자, 소송대리인 여부, 주문의 소송비용 부담비율을 채웁니다. 금액 계산은 AI가 아니라 사이트의 계산식(인지법, 변호사보수 산입 규칙)으로 합니다.

### 링크만 있으면 누구나 쓰게 하기 — 중계 서버 (Cloudflare Workers, 무료)
사이트(GitHub Pages)에는 키를 숨길 곳이 없어서, 키를 보관하는 작은 중계 서버를 둡니다. 코드는 `worker/worker.js`입니다.

1. https://dash.cloudflare.com 가입 → **Workers & Pages** → **Create** → **Start with Hello World** → 이름 `legal-calc-ai` → **Deploy**
2. **Edit code** → 기존 코드를 모두 지우고 `worker/worker.js` 내용을 붙여 넣기 → **Deploy**
3. 워커의 **Settings → Variables and Secrets → Add** → Type **Secret**, 이름 `GEMINI_API_KEY`, 값에 Gemini 키 → **Deploy**
   - (선택) 일반 변수 `GEMINI_MODEL`로 모델 변경 (기본 `gemini-2.5-flash`)
4. 워커 주소(`https://legal-calc-ai.○○○.workers.dev`)를 `js/app.js`의 `const AI_PROXY="";` 따옴표 안에 넣기

보호 장치: 이 사이트 주소에서 온 요청만 받고, 판결문 파일(PDF·이미지, 최대 5개·15MB)만 받으며, 프롬프트는 서버가 정한 것만 씁니다. 비용은 키 주인에게 청구되므로 Google 쪽에서 예산 알림이나 한도를 걸어 두세요. `wrangler.toml`을 쓰면 IP당 분당 횟수 제한도 켤 수 있습니다.

### 개인 키로 쓰기 (선택)
계산기의 "내 Gemini 키 사용"에 자기 키를 넣으면 중계 서버를 거치지 않고 그 브라우저에서 Google로 직접 보냅니다.

무료 등급 키로 보낸 자료는 Google이 서비스 개선에 쓸 수 있으므로, 의뢰인 사건을 다루면 결제가 연결된 유료 등급 키를 쓰세요.

## 자주 고칠 곳

- **공휴일 추가(2028년 등)**: `js/app.js`의 `const HOL={...}`에 `"2028-01-01":"신정",` 형식으로 추가
- **절차 추가**: `js/app.js`의 `const P=[...]`에 같은 형식으로 한 줄 추가
- 파일을 고친 뒤에는 `sw.js`의 `VERSION`을 `"v2"`처럼 올려 주세요 (설치한 사람에게 새 버전이 반영됨)

## 유의

업무용 참고 도구입니다. 법적 효력이 없으며 실제 기산일·휴일 적용·금액은 사건 기록과 법원 안내로 확인해야 합니다.
