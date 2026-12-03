# 웹 버전 배포 가이드 (관리자용)

선생님들이 설치 없이 브라우저에서 쓸 수 있도록 `web/` 폴더를 GitHub Pages로 배포하는 방법입니다.
서버가 없고, 로그인 토큰은 각자의 브라우저 메모리에만 있다가 탭을 닫으면 사라집니다.

배포 주소(예상): `https://lingard09.github.io/transfer-ownership-on-google-drive/`

---

## 1. Google Cloud 프로젝트 만들기 (handong.edu 계정으로)

1. [Google Cloud Console](https://console.cloud.google.com/)에 **@handong.edu 계정**으로 로그인
2. 상단 프로젝트 선택 → **새 프로젝트**
   - **조직(Organization)이 `handong.edu`로 선택되어 있는지** 꼭 확인하세요. 그래야 ‘내부’ 앱으로 만들 수 있습니다.
3. **APIs & Services → Library** → `Google Drive API` 검색 → **Enable**

## 2. OAuth 동의 화면 (Google Auth Platform)

1. **APIs & Services → OAuth consent screen** (또는 Google Auth Platform → Branding/Audience)
2. User type: **Internal** (내부)
   - 내부 앱은 handong.edu 계정만 로그인할 수 있고, 테스트 사용자 등록이나 Google 앱 검증이 필요 없습니다.
   - Internal 선택지가 보이지 않으면 프로젝트가 handong.edu 조직 밖에 만들어진 것입니다. 1단계를 다시 확인하세요.
3. 앱 이름(예: `드라이브 소유권 넘기기`), 지원 이메일 입력 → 저장
4. **Data access(범위)** 에 `https://www.googleapis.com/auth/drive` 추가

## 3. OAuth 클라이언트 ID 만들기

1. **APIs & Services → Credentials → Create Credentials → OAuth client ID**
2. Application type: **Web application** (웹 애플리케이션)
3. **Authorized JavaScript origins** (승인된 자바스크립트 원본)에 추가:
   - `https://lingard09.github.io`
   - (로컬 테스트용, 선택) `http://localhost:8000`
4. Redirect URI는 필요 없습니다.
5. 생성 후 표시되는 **클라이언트 ID**(`xxxx.apps.googleusercontent.com`)를 복사

> 클라이언트 ID는 비밀 값이 아닙니다. 공개 저장소에 있어도 괜찮습니다.
> (Python CLI용 “Desktop app” 클라이언트와는 별개로 하나 더 만드는 것입니다.)

## 4. GitHub 설정

1. 저장소 **Settings → Secrets and variables → Actions → Variables** 탭 → **New repository variable**
   - Name: `GOOGLE_CLIENT_ID`
   - Value: 3단계에서 복사한 클라이언트 ID
2. 저장소 **Settings → Pages → Build and deployment → Source** 를 **GitHub Actions** 로 선택
3. **Actions** 탭 → `Deploy web app to GitHub Pages` → **Run workflow**
   (이후에는 `main` 브랜치의 `web/` 이 바뀔 때마다 자동 배포)

## 5. 확인

1. 배포 주소 접속 → **Google 계정으로 로그인**
2. 받을 사람 이메일 입력 → **넘길 파일 찾아보기** 로 목록이 나오면 성공입니다.
3. 처음에는 본인 테스트용 폴더를 하나 만들어 ‘특정 폴더’ 범위로 시험해 보세요.

## 로컬에서 미리 보기

```bash
cd web
# config.js 의 __GOOGLE_CLIENT_ID__ 를 실제 값으로 바꾼 뒤 (커밋하지 않아도 됨)
python3 -m http.server 8000
# http://localhost:8000 접속 (3단계에서 localhost:8000 을 원본에 추가해야 로그인 가능)
```

## 자주 나는 문제

| 증상 | 원인 / 해결 |
|------|-------------|
| 로그인 버튼이 비활성 상태 | `GOOGLE_CLIENT_ID` 변수가 없거나 배포가 다시 실행되지 않음 → 4단계 확인 후 Run workflow |
| `Error 400: redirect_uri_mismatch` / `origin_mismatch` | 3단계의 Authorized JavaScript origins 에 `https://lingard09.github.io` 가 정확히 들어있는지 확인 (끝에 `/` 없이) |
| `Error 403: org_internal` | handong.edu 가 아닌 계정으로 로그인함 |
| 로그인 팝업이 안 뜸 | 브라우저 팝업 차단 해제 |
| 목록 불러오기 403 | Google Drive API 가 Enable 되어 있는지 확인 |
