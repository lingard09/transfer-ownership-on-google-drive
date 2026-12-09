# 웹 버전 배포 가이드 (처음 한 번)

선생님들이 설치 없이 브라우저에서 쓸 수 있도록 `web/` 폴더를 **Vercel**에 배포하는 방법입니다.
서버가 없는 정적 사이트이고, 로그인 토큰은 각자의 브라우저 메모리에만 있다가 탭을 닫으면 사라집니다.

배포가 끝난 뒤 평소 운영(사용 등록, 안내)은 [WORKSTUDY-GUIDE.md](WORKSTUDY-GUIDE.md) 를 보세요.

## 운영 방식

선생님이 로테이션되어도 멈추지 않도록, 모든 것을 **근로학생끼리 물려주는 부서 공용 Gmail 계정** 하나로 만듭니다.

| 구성 요소 | 계정 | 하는 일 |
|-----------|------|---------|
| Google Cloud 프로젝트 (OAuth 클라이언트) | 부서 공용 Gmail | 선생님 로그인 허가. **‘외부(External)’ + ‘테스트’ 상태**로, 등록된 선생님(테스트 사용자)만 로그인 |
| Vercel 프로젝트 | 부서 공용 Gmail | 웹페이지 호스팅 |
| GitHub 저장소 (소스 코드) | 부서 공용 Gmail 로 만든 GitHub 계정 권장 | 코드 보관, 푸시하면 Vercel 이 자동 배포 |

이 도구는 **handong.edu → handong.edu (선생님 → 선생님)** 이전만 다룹니다. 로그인 계정과 받는 사람 모두 @handong.edu 가 아니면 막힙니다 (`web/config.js` 의 `ALLOWED_DOMAIN`).

### 이 방식의 특징 (알고 쓰기)

- 쓰실 선생님을 그때그때 **테스트 사용자로 등록**해야 로그인됩니다 (근로학생이 1~2분). 동시에 최대 100명.
- 로그인할 때 **“Google에서 확인하지 않은 앱”** 화면이 나옵니다. [고급] → [이동]으로 넘어가면 됩니다.
  (드라이브 전체 권한은 Google 이 ‘제한된 범위’로 분류해서, 정식 공개하려면 비용이 큰 심사가 필요합니다. 그래서 *테스트* 상태로 운영합니다.)
- 예전에 선생님들이 각자 Google Cloud 프로젝트를 만들어 CLI 로 쓰셨던 것과 같은 방식이라, 학교 정책에 막히지 않는 것은 확인되었습니다.

---

## 1. 부서 공용 Gmail 준비

1. 공용 Gmail 로 로그인되는지 확인
2. **2단계 인증·복구 전화번호·복구 이메일을 개인이 아닌 부서 것으로** 설정 (근로학생이 바뀌어도 잠기지 않게)
3. 백업 코드를 발급해 부서에 보관

## 2. Google Cloud 프로젝트 만들기

1. [Google Cloud Console](https://console.cloud.google.com/) 에 **부서 공용 Gmail** 로 로그인 (처음이면 약관 동의, 결제 정보는 필요 없음)
2. 상단 프로젝트 선택 → **새 프로젝트** → 이름 `drive-ownership-transfer` → 만들기
3. **API 및 서비스 → 라이브러리** → `Google Drive API` 검색 → **사용**

## 3. OAuth 동의 화면 (Google Auth Platform)

1. **API 및 서비스 → OAuth 동의 화면** (또는 Google Auth Platform) → 시작하기
2. 앱 이름: `드라이브 소유권 넘기기`, 사용자 지원 이메일: 부서 공용 Gmail
3. 대상(사용자 유형): **외부(External)**
4. 연락처 이메일: 부서 공용 Gmail → 동의 → 만들기
5. **데이터 액세스 → 범위 추가 또는 삭제** → `https://www.googleapis.com/auth/drive` 직접 입력 → 추가 → 저장
6. **대상(Audience)** 화면에서 게시 상태가 **테스트(Testing)** 인지 확인
   - ⚠️ **“앱 게시(Publish app)” 는 누르지 마세요.**
7. **테스트 사용자 → + Add users** 에 시험할 선생님 이메일 한 명 추가 (7단계 확인용)

## 4. Vercel 프로젝트 만들기

1. [vercel.com](https://vercel.com) 에 **부서 공용 Gmail** 로 가입·로그인 (Hobby 무료 플랜)
2. **Add New… → Project** → GitHub 저장소 `transfer-ownership-on-google-drive` 를 **Import**
   - 저장소가 개인 GitHub 계정에 있으면 Vercel 에 그 GitHub 를 연결해야 합니다.
     **로테이션을 생각하면 공용 Gmail 로 GitHub 계정을 만들고 저장소를 그쪽으로 옮기는(Transfer) 것을 권장합니다.**
3. 설정은 건드리지 않아도 됩니다. 저장소의 `vercel.json` 이 다음을 정해 둡니다.
   - Build Command: `sh scripts/vercel-build.sh` (클라이언트 ID 주입)
   - Output Directory: `web` (**`web/` 폴더만 공개**됩니다. Python 스크립트·테스트·문서는 올라가지 않음)
   - 보안 헤더 (다른 사이트에 iframe 으로 끼워 넣기 금지 등)
4. 일단 **Deploy**. 아직 클라이언트 ID 가 없으므로 “로그인 설정이 되어 있지 않아요” 안내가 뜨는 게 정상입니다.
5. 배포된 주소를 확인합니다. (예: `https://drive-ownership.vercel.app`)
   - 주소를 바꾸려면 **Settings → Domains** 에서 `xxx.vercel.app` 이름 변경
   - **이 주소를 먼저 정한 뒤** 5단계로 가세요. 주소가 바뀌면 5단계를 다시 해야 합니다.

## 5. OAuth 클라이언트 ID 만들기

1. Google Cloud Console → **API 및 서비스 → 사용자 인증 정보 → + 사용자 인증 정보 만들기 → OAuth 클라이언트 ID**
2. 애플리케이션 유형: **웹 애플리케이션**
3. **승인된 자바스크립트 원본** 에 4단계 주소 추가:
   - `https://drive-ownership.vercel.app` ← 실제 주소로, **끝에 `/` 없이**
   - (로컬 테스트용, 선택) `http://localhost:8000`
4. 리디렉션 URI 는 비워 둠 → 만들기
5. **클라이언트 ID**(`xxxx.apps.googleusercontent.com`) 복사. *클라이언트 보안 비밀번호* 는 필요 없습니다.

> 클라이언트 ID 는 비밀 값이 아닙니다. 공개 저장소나 브라우저에 보여도 괜찮습니다.

## 6. Vercel 에 클라이언트 ID 넣고 다시 배포

1. Vercel 프로젝트 → **Settings → Environment Variables**
   - Key: `GOOGLE_CLIENT_ID` / Value: 5단계의 클라이언트 ID / Environment: **Production**
2. **Deployments** → 가장 최근 배포 → **⋯ → Redeploy**
   (이후에는 `main` 브랜치에 푸시할 때마다 자동 배포)

## 7. 확인

1. 3-7 에서 등록한 선생님께 부탁해 배포 주소 접속 → **@handong.edu 계정으로 로그인**
   - 근로학생 본인 계정(학생 계정·Gmail)으로는 도메인 제한 때문에 로그인되지 않습니다.
2. “확인되지 않은 앱” → [고급] → [이동], 권한 화면에서 드라이브 항목 체크
3. 받을 사람 이메일 입력 → **넘길 파일 찾아보기** 로 목록이 나오면 성공
4. 테스트용 폴더 하나를 ‘특정 폴더’ 범위로 동료 선생님께 넘겨 보기

> **미리보기(Preview) 배포 주소에서는 로그인이 안 됩니다.** PR 마다 생기는 주소는 5단계 승인된 원본에 없기 때문입니다.

## 8. 기록 남기기

[HANDOVER.md](HANDOVER.md) 의 빈칸(주소, 프로젝트 이름)을 채우고, 공용 Gmail 비밀번호·백업 코드는 **이 저장소가 아닌** 부서 인수인계 자료에 보관하세요.

---

## 안내 문구 바꾸기

로그인 버튼 아래 “처음 쓰시는 선생님은 부서에 먼저 사용 신청을…” 문구는 `web/config.js` 의 `SIGNUP_NOTICE` 입니다.
부서 이름·연락처를 넣고 싶으면 이 값을 고쳐 커밋하세요. 나중에 앱을 정식 공개(검증)하게 되면 `""` 로 비워 숨기면 됩니다.

## 로컬에서 미리 보기

```bash
cd web
# config.js 의 __GOOGLE_CLIENT_ID__ 를 실제 값으로 바꾼 뒤 (커밋하지 않아도 됨)
python3 -m http.server 8000
# http://localhost:8000 접속 (5단계에서 localhost:8000 을 원본에 추가해야 로그인 가능)
```

브라우저 테스트(실제 계정 불필요)는 README 의 “웹 버전 테스트” 참고.

## 자주 나는 문제

| 증상 | 원인 / 해결 |
|------|-------------|
| “로그인 설정이 되어 있지 않아요” / 로그인 버튼 비활성 | Vercel 환경 변수 `GOOGLE_CLIENT_ID` 가 없거나, 넣은 뒤 Redeploy 를 안 함 → 6단계. 빌드 로그에 `WARNING: 환경 변수 GOOGLE_CLIENT_ID 가 없습니다` 가 보이는지 확인 |
| Vercel 빌드 실패 `GOOGLE_CLIENT_ID 형식이 이상합니다` | 값에 공백·따옴표가 섞임. `xxxx.apps.googleusercontent.com` 만 넣기 |
| `Error 403: access_denied` | 로그인한 계정이 테스트 사용자로 등록되지 않음 → [WORKSTUDY-GUIDE 단계 1](WORKSTUDY-GUIDE.md#단계-1-테스트-사용자-등록) |
| `Error 400: origin_mismatch` / `redirect_uri_mismatch` | 5단계 승인된 원본이 실제 접속 주소와 정확히 같은지 확인 (`https://`, 끝에 `/` 없이). 미리보기 주소에서는 원래 안 됨 |
| “드라이브 권한을 허용해야 사용할 수 있어요” | 권한 화면에서 드라이브 항목 체크를 뺌 → 다시 로그인해서 체크 |
| “학교 계정으로 로그인해 주세요” | @handong.edu 가 아닌 계정으로 로그인함 |
| 로그인 팝업이 안 뜸 | 브라우저 팝업 차단 해제 |
| 목록 불러오기 403 | Google Drive API 가 ‘사용’ 상태인지 확인 (2-3) |
| 작업 도중 “로그인 시간이 끝나서 잠시 멈췄어요” | 정상 동작. 1시간마다 버튼을 눌러 연장하면 이어서 진행 |
| 테스트 사용자를 더 추가할 수 없음 | 100명 한도. 끝난 분을 삭제 |
