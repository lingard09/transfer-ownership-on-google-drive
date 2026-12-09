# 웹 버전 배포 가이드 (관리자용)

선생님들이 설치 없이 브라우저에서 쓸 수 있도록 `web/` 폴더를 **Vercel**에 배포하는 방법입니다.
서버가 없는 정적 사이트이고, 로그인 토큰은 각자의 브라우저 메모리에만 있다가 탭을 닫으면 사라집니다.

필요한 것은 두 가지입니다.

| 무엇 | 어느 계정으로 | 왜 |
|------|---------------|-----|
| **Google Cloud 프로젝트** (OAuth 클라이언트) | **부서 선생님·직원의 @handong.edu 계정** | ‘내부(Internal)’ 앱이어야 선생님들이 경고·제한 없이 로그인할 수 있음. 개인 Gmail 로는 내부 앱을 만들 수 없고, 학생 계정(@handong.ac.kr)으로 만든 내부 앱은 handong.ac.kr 이 별도 조직이면 선생님이 로그인할 수 없음 (아래 [계정 선택](#google-cloud-프로젝트를-어느-계정으로-만들까) 참고) |
| **Vercel 프로젝트** | 아무 계정 (개인 Gmail 가능) | 정적 파일 호스팅만 함. 나중에 부서로 옮길 수 있음 |

이 도구는 **handong.edu → handong.edu (선생님 → 선생님)** 이전만 다룹니다. 로그인 계정과 받는 사람 모두 @handong.edu 가 아니면 막힙니다 (`web/config.js` 의 `ALLOWED_DOMAIN`).

### 역할 분담 (근로학생이 배포를 맡는 경우)

| 누가 | 무엇을 | 문서 |
|------|--------|------|
| 부서 선생님·직원 (@handong.edu) | 1·2·4단계: Google Cloud 프로젝트와 OAuth 클라이언트 생성 → 클라이언트 ID 전달 | [GCP-SETUP-REQUEST.md](GCP-SETUP-REQUEST.md) 를 그대로 보내 드리면 됨 |
| 배포 담당 (Gmail 가능) | 3·5단계: Vercel 배포, 환경 변수 설정 | 이 문서 |
| 부서 선생님 | 6단계: 배포된 주소에서 시험 (학생 계정으로는 로그인 불가) | 이 문서 |

1·2·4단계를 부서 계정으로 해 두면 프로젝트가 처음부터 부서에 있으므로, 배포 담당자가 바뀌어도 로그인이 멈추지 않습니다.
4단계에는 3단계에서 정한 Vercel 주소가 필요하므로 **순서는 1·2 → 3 → 4 → 5 → 6** 입니다. (1·2·4단계를 한 번에 부탁하려면 Vercel 주소를 먼저 정해 두세요.)

---

## 1. Google Cloud 프로젝트 만들기

1. [Google Cloud Console](https://console.cloud.google.com/)에 **@handong.edu 계정**으로 로그인
2. 상단 프로젝트 선택 → **새 프로젝트**
   - **조직(Organization)이 `handong.edu`로 선택되어 있는지** 꼭 확인하세요. 그래야 ‘내부’ 앱으로 만들 수 있습니다.
3. **APIs & Services → Library** → `Google Drive API` 검색 → **Enable**
4. (인수인계 대비) **IAM & Admin → IAM → Grant access** 에서 부서 담당자 @handong.edu 계정을 **Owner** 로 추가

## 2. OAuth 동의 화면 (Google Auth Platform)

1. **APIs & Services → OAuth consent screen** (또는 Google Auth Platform → Branding/Audience)
2. User type: **Internal** (내부)
   - 내부 앱은 handong.edu 계정만 로그인할 수 있고, 테스트 사용자 등록이나 Google 앱 검증이 필요 없습니다.
   - Internal 선택지가 보이지 않으면 프로젝트가 handong.edu 조직 밖에 만들어진 것입니다. 1단계를 다시 확인하세요.
3. 앱 이름(예: `드라이브 소유권 넘기기`), 지원 이메일(부서 이메일 권장) 입력 → 저장
4. **Data access(범위)** 에 `https://www.googleapis.com/auth/drive` 추가

## 3. Vercel 프로젝트 만들기

1. [vercel.com](https://vercel.com) 로그인 → **Add New… → Project**
2. GitHub 저장소 `transfer-ownership-on-google-drive` 를 **Import**
3. 설정은 건드리지 않아도 됩니다. 저장소의 `vercel.json` 이 다음을 정해 둡니다.
   - Build Command: `sh scripts/vercel-build.sh` (클라이언트 ID 주입)
   - Output Directory: `web` (**`web/` 폴더만 공개**됩니다. Python 스크립트·테스트·문서는 올라가지 않음)
   - 보안 헤더 (다른 사이트에 iframe 으로 끼워 넣기 금지 등)
4. 일단 **Deploy**. 아직 클라이언트 ID 가 없으므로 “로그인 설정이 되어 있지 않아요” 안내가 뜨는 게 정상입니다.
5. 배포된 주소를 확인합니다. (예: `https://drive-ownership.vercel.app`)
   - 주소가 마음에 들지 않으면 **Settings → Domains** 에서 `xxx.vercel.app` 이름을 바꿀 수 있습니다.
   - **이 주소를 먼저 정한 뒤** 4단계로 가세요. 주소가 바뀌면 4단계를 다시 해야 합니다.

## 4. OAuth 클라이언트 ID 만들기

1. Google Cloud Console → **APIs & Services → Credentials → Create Credentials → OAuth client ID**
2. Application type: **Web application** (웹 애플리케이션)
3. **Authorized JavaScript origins** (승인된 자바스크립트 원본)에 3단계에서 정한 주소를 추가:
   - `https://drive-ownership.vercel.app` ← 실제 주소로, **끝에 `/` 없이**
   - (로컬 테스트용, 선택) `http://localhost:8000`
4. Redirect URI 는 필요 없습니다.
5. 생성 후 표시되는 **클라이언트 ID**(`xxxx.apps.googleusercontent.com`)를 복사

> 클라이언트 ID 는 비밀 값이 아닙니다. 공개 저장소나 브라우저에 보여도 괜찮습니다.
> (Python CLI 용 “Desktop app” 클라이언트와는 별개입니다.)

## 5. Vercel 에 클라이언트 ID 넣고 다시 배포

1. Vercel 프로젝트 → **Settings → Environment Variables**
   - Key: `GOOGLE_CLIENT_ID`
   - Value: 4단계의 클라이언트 ID
   - Environment: **Production** (Preview 도 체크해 두면 편함)
2. **Deployments** → 가장 최근 배포 → **⋯ → Redeploy**
   (이후에는 `main` 브랜치에 푸시할 때마다 자동 배포)

## 6. 확인

1. 배포 주소 접속 → **@handong.edu 계정으로 로그인** (학생 계정 @handong.ac.kr 으로는 로그인되지 않습니다)
2. 받을 사람 이메일 입력 → **넘길 파일 찾아보기** 로 목록이 나오면 성공입니다.
3. 처음에는 본인 테스트용 폴더를 하나 만들어 ‘특정 폴더’ 범위로, 동료 한 분께 시험해 보세요.

> **미리보기(Preview) 배포 주소에서는 로그인이 안 됩니다.** PR 마다 생기는 `xxx-git-브랜치-xxx.vercel.app` 주소는
> 4단계의 승인된 원본에 없기 때문입니다. 실제로 쓰는 주소(Production)에서만 확인하세요.

---

## Google Cloud 프로젝트를 어느 계정으로 만들까

**부서 선생님·직원의 @handong.edu 계정을 권장합니다.** 학생 계정(@handong.ac.kr)으로 만들면, handong.ac.kr 이 handong.edu 와 별도 조직일 경우 그 조직 사람(학생)만 로그인할 수 있는 앱이 되어 이 도구에는 쓸 수 없습니다. 개인 Gmail 계정으로 만들면 조직이 없어서 ‘외부(External)’ 앱만 만들 수 있고, 이 앱이 쓰는 드라이브 전체 권한(`auth/drive`)은 Google 이 **제한된 범위(restricted scope)** 로 분류합니다. 그러면:

| | handong.edu 계정 (Internal) | 개인 Gmail (External) |
|---|---|---|
| 누가 로그인 가능 | handong.edu 전원 | ‘테스트’ 상태: 등록한 테스트 사용자만 (최대 100명) |
| 로그인 화면 | 일반 동의 화면 | “Google 에서 확인하지 않은 앱” 경고 |
| 정식 공개하려면 | 필요 없음 | Google 앱 검증 + 제한 범위 보안 평가 필요 (시간·비용 큼) |
| 테스트 상태 로그인 유지 | — | 일정 기간마다 다시 동의해야 할 수 있음 |
| 학교 관리자 정책 | 내부 앱이라 대개 허용 | 확인 안 된 외부 앱을 막아 두었으면 **로그인 불가** |

부서 선생님 몇 분이 쓰는 정도라면 Gmail + 테스트 사용자 등록으로도 동작은 하지만(예전에 선생님들이 각자 프로젝트를 만들어 CLI 로 쓰신 방식이 이것), 공용 사이트에서는 쓰실 분을 매번 테스트 사용자로 먼저 등록해야 하고 경고 화면 때문에 안내가 어렵습니다.

또한 프로젝트 소유 계정이 사라지면(예: 근로 종료 후 계정 정리) **로그인이 멈춥니다.** 어느 계정으로 만들든 부서 담당자를 Owner 로 함께 등록해 두세요.

---

## 로컬에서 미리 보기

```bash
cd web
# config.js 의 __GOOGLE_CLIENT_ID__ 를 실제 값으로 바꾼 뒤 (커밋하지 않아도 됨)
python3 -m http.server 8000
# http://localhost:8000 접속 (4단계에서 localhost:8000 을 원본에 추가해야 로그인 가능)
```

브라우저 테스트(실제 계정 불필요)는 README 의 “웹 버전 테스트” 참고.

## 자주 나는 문제

| 증상 | 원인 / 해결 |
|------|-------------|
| “로그인 설정이 되어 있지 않아요” / 로그인 버튼 비활성 | Vercel 환경 변수 `GOOGLE_CLIENT_ID` 가 없거나, 넣은 뒤 Redeploy 를 안 함 → 5단계. Vercel 빌드 로그에 `WARNING: 환경 변수 GOOGLE_CLIENT_ID 가 없습니다` 가 보이는지 확인 |
| Vercel 빌드 실패 `GOOGLE_CLIENT_ID 형식이 이상합니다` | 값에 공백·따옴표가 섞임. `xxxx.apps.googleusercontent.com` 만 넣기 |
| `Error 400: origin_mismatch` / `redirect_uri_mismatch` | 4단계 승인된 원본이 실제 접속 주소와 정확히 같은지 확인 (`https://`, 끝에 `/` 없이). 미리보기 주소에서는 원래 안 됨 |
| `Error 403: org_internal` | handong.edu 가 아닌 계정으로 로그인함 |
| `Error 403: access_denied` (Gmail 프로젝트일 때) | 로그인한 분이 테스트 사용자로 등록되지 않음 |
| 로그인 팝업이 안 뜸 | 브라우저 팝업 차단 해제 |
| 목록 불러오기 403 | Google Drive API 가 Enable 되어 있는지 확인 |
| 작업 도중 “로그인 시간이 끝나서 잠시 멈췄어요” | 정상 동작. 1시간마다 버튼을 눌러 연장하면 이어서 진행 |
