# Google Drive 소유권 일괄 이전 스크립트

Python용 Google Drive API v3를 활용하여 **내가 소유한** My Drive 내 모든 폴더와 파일의 소유권을 같은 `handong.edu` 도메인 내 다른 사용자에게 일괄 이전하는 스크립트입니다.

## 두 가지 사용 방법

| 방법 | 대상 | 안내 |
|------|------|------|
| **웹 버전** (`web/`) | 선생님들 — 설치 없이 브라우저에서 클릭으로 사용 | 배포 주소 접속 → 로그인 → 받을 사람 입력 → 목록 확인 → 넘기기. 배포 방법은 [docs/DEPLOY.md](docs/DEPLOY.md), 부서 인수인계는 [docs/HANDOVER.md](docs/HANDOVER.md), 근로학생 업무 절차는 [docs/WORKSTUDY-GUIDE.md](docs/WORKSTUDY-GUIDE.md) |
| **Python CLI** | 대량 작업·자동화가 필요한 관리자 | 아래 설명 참고 |

웹 버전도 CLI와 같은 원칙으로 동작합니다: 내가 소유한 항목만 대상, 공유 드라이브 자동 제외, 실행 전 목록 확인과 이메일 재입력 확인, rate limit 자동 재시도, 결과 CSV 내려받기, 실패 항목만 다시 시도.

---

## 환경 요약

| 항목 | 내용 |
|------|------|
| 도메인 | `handong.edu` (Google Workspace for Education) |
| 인증 방식 | OAuth 2.0 (본인 계정 로그인) |
| 관리자 권한 | **불필요** |
| 대상자 수락 | **불필요** (같은 Workspace 조직 내 자동 이전) |
| 이전 범위 | 본인이 소유한 파일/폴더만 |

> 같은 Google Workspace 조직 내에서는 소유권 이전 시 대상자의 수락 없이 즉시 이전됩니다 ([Google 공식 문서](https://developers.google.com/workspace/drive/api/guides/transfer-file)).

## 주요 기능

| 기능 | 설명 |
|------|------|
| 재귀적 폴더 탐색 | 하위 폴더 계층 구조가 복잡해도 재귀적으로 모든 항목에 접근 |
| 소유자 쿼리 | `'me' in owners` 쿼리로 고아 파일이나 최상위 파일까지 누락 없이 수집 |
| 공유 드라이브 스킵 | 공유 드라이브 항목은 소유권 이전이 지원되지 않아 자동 스킵 |
| 재실행 안전 | 이미 대상자가 소유한 항목은 자동으로 스킵 |
| Dry-run 모드 | 기본값으로 실제 이전 없이 대상 목록만 출력 |
| 이중 로깅 | JSONL(상세) + CSV(요약) 형식으로 이전 실행 로그 저장 |
| Exponential backoff | API rate limit 및 서버 오류 시 자동 재시도 |
| 항목별 독립 처리 | 하나 실패해도 전체 중단 없이 계속 진행 |

## 제약사항

- **본인이 소유한 파일만** 이전할 수 있습니다 (다른 사람의 파일은 이전 불가)
- 공유 드라이브(Shared Drive) 항목은 조직이 소유하므로 이전이 지원되지 않습니다 (자동 스킵)
- 소유권 이전 후 **이전 소유자의 권한이 `writer`로 강등**됩니다
- 소유권 이전 시 알림 이메일 발송이 강제됩니다 (API 제약)

---

## 설치 및 환경 설정

### 1. 의존성 설치

```bash
pip install -r requirements.txt
```

### 2. 환경 설정 파일 생성

```bash
cp .env.example .env
```

`.env` 파일을 열어 다음 값만 수정하면 됩니다:

```ini
AUTH_MODE=oauth
OAUTH_CLIENT_SECRETS_FILE=./credentials/client_secrets.json
OAUTH_TOKEN_FILE=./credentials/token.json
TARGET_USER_EMAIL=대상자@handong.edu
MOVE_TO_NEW_OWNERS_ROOT=false
ALLOW_PENDING_OWNER=false
API_SLEEP_SECONDS=0.1
MAX_RETRIES=5
PAGE_SIZE=200
```

> `SOURCE_USER_EMAIL`은 OAuth 모드에서는 사용하지 않습니다. 본인 계정으로 로그인하면 자동으로 본인 파일이 수집됩니다.
>
> `.env`, `credentials/`, `logs/`는 `.gitignore`에 등록되어 있어 커밋되지 않습니다. 특히 `token.json`에는 Drive 전체 권한 토큰이 들어 있으니 절대 공유하지 마세요.

### 3. Google Cloud Console에서 OAuth 클라이언트 발급

관리자 권한 없이 개인이 직접 진행할 수 있습니다.

1. **[Google Cloud Console](https://console.cloud.google.com/) 접속** → 상단 프로젝트 선택 → "새 프로젝트" 생성
2. **Google Drive API 활성화**
   - 좌측 메뉴: APIs & Services → Library
   - "Google Drive API" 검색 → Enable 클릭
3. **OAuth 동의 화면 설정**
   - 좌측 메뉴: APIs & Services → OAuth consent screen
   - User Type: **External** 선택 → Create
   - 앱 이름, 본인 이메일 입력 → Save
   - "Test users" 섹션에서 **본인 `@handong.edu` 이메일 추가** → Save
4. **OAuth 2.0 클라이언트 ID 생성**
   - 좌측 메뉴: APIs & Services → Credentials
   - 상단 "Create Credentials" → "OAuth client ID"
   - Application type: **Desktop app**
   - 이름 입력 → Create
5. **JSON 파일 다운로드**
   - 생성 후 "Download JSON" 클릭
   - 파일명을 `client_secrets.json`으로 변경
   - `credentials/` 폴더에 저장

### 4. 디렉토리 구조

```
.
├── transfer_drive_ownership.py   # 메인 스크립트
├── requirements.txt              # Python 의존성
├── .env.example                  # 환경 변수 템플릿
├── .env                          # 실제 환경 변수 (직접 생성, git 제외)
├── web/                          # 웹 버전 (이 폴더만 Vercel 로 배포)
├── vercel.json                   # Vercel 배포 설정
├── scripts/vercel-build.sh       # 배포 시 GOOGLE_CLIENT_ID 주입
├── docs/                         # 배포 가이드(DEPLOY.md), 인수인계(HANDOVER.md), 근로학생 업무 절차(WORKSTUDY-GUIDE.md)
├── tests/web/                    # 웹 버전 브라우저 테스트
├── credentials/                  # 인증 파일 디렉토리
│   ├── client_secrets.json       # OAuth 클라이언트 (직접 배치)
│   └── token.json                # OAuth 토큰 (최초 실행 시 자동 생성)
└── logs/                         # 이전 실행 로그 (자동 생성)
    ├── transfer_20250813_100300.jsonl
    └── transfer_20250813_100300.csv
```

---

## 사용법

### 최초 실행 시 인증

최초 실행 시 브라우저가 열리며 Google 로그인이 진행됩니다.
본인 `@handong.edu` 계정으로 로그인하면 이후 실행부터는 자동 인증됩니다.

### 1단계: Dry-run (대상 목록 확인)

실제 이전 없이 소유권 이전 대상 파일 목록만 출력합니다.

```bash
python transfer_drive_ownership.py --dry-run
```

출력 예시:
```
==============================================================================
  DRY RUN - 실제 소유권 이전은 수행되지 않습니다
==============================================================================
순번   파일명                                     타입                       소유자
--------------------------------------------------------------------------------
1      프로젝트_문서.docx                          application/vnd...         my@handong.edu
2      회의록/2025-01월.md                         text/markdown              my@handong.edu
...
==============================================================================

총 142개 항목이 소유권 이전 대상입니다.
실제 이전을 실행하려면 --execute 플래그를 사용하세요.
```

### 2단계: 실제 소유권 이전 실행

```bash
python transfer_drive_ownership.py --execute
```

실행 시 `yes`를 입력해야 진행됩니다. (되돌리기 어려운 작업이므로)

### 특정 폴더부터 재귀 탐색

전체가 아닌 특정 폴더 하위만 이전하려면:

```bash
python transfer_drive_ownership.py --root-folder-id FOLDER_ID --execute
```

폴더 ID는 Google Drive에서 폴더를 열었을 때 URL의 마지막 부분입니다:
`https://drive.google.com/drive/folders/여기가_폴더_ID`

### 전체 옵션

```bash
python transfer_drive_ownership.py --help
```

| 옵션 | 설명 | 기본값 |
|------|------|--------|
| `--dry-run` | 실제 이전 없이 대상 목록만 출력 (`--execute`와 함께 쓸 수 없음) | 활성 (기본 동작) |
| `--execute` | 실제 소유권 이전 실행 | 비활성 |
| `--root-folder-id ID` | 특정 폴더부터 재귀 탐색 시작 (내가 소유한 항목만 포함) | 전체 소유 파일 |
| `--recursive-only` | owner query 대신 재귀 탐색만 사용 (내가 소유한 항목만 포함) | 비활성 |
| `--allow-pending-owner` | 즉시 이전이 400으로 실패하면 수락 대기(pendingOwner) 방식으로 재시도. 개인 Gmail 계정 간 이전에만 필요 | .env 값 (false) |
| `--target-email` | 대상 소유자 이메일 | .env 값 |
| `--move-to-new-owners-root` | 새 소유자 루트로 파일 이동 | false |
| `--verbose` | 상세 로그 출력 | false |

---

## 로그 형식

실행 시 `logs/` 디렉토리에 타임스탬프가 포함된 로그 파일이 자동 생성됩니다.

### JSONL 로그 (상세)
각 항목별로 다음 필드가 기록됩니다. `timestamp`는 실행한 컴퓨터의 현지 시간대, `path`는 내가 소유한 상위 폴더 기준 경로입니다 (상위 폴더를 내가 소유하지 않으면 `…/`로 표시).
```json
{
  "timestamp": "2025-08-13T11:05:00+09:00",
  "file_id": "1a2b3c4d5e",
  "name": "프로젝트_문서.docx",
  "mime_type": "application/vnd.google-apps.document",
  "path": "프로젝트/문서/프로젝트_문서.docx",
  "old_owner": "my@handong.edu",
  "new_owner": "target@handong.edu",
  "status": "success",
  "error_message": ""
}
```

### CSV 로그 (요약)
스프레드시트에서 바로 열 수 있는 형태:
| timestamp | file_id | name | mime_type | path | old_owner | new_owner | status | error_message |
|-----------|---------|------|-----------|------|-----------|-----------|--------|---------------|

### status 값 의미
| status | 설명 |
|--------|------|
| `success` | 소유권 이전 완료 |
| `skipped` | 이미 대상자가 소유자이거나 공유 드라이브 항목 |
| `pending` | 수락 대기 요청 발송 (`--allow-pending-owner` 사용 시에만) |
| `error` | 이전 실패 (error_message에 상세 내용) |
| `dry_run` | Dry-run 모드에서 대상 표시 |

---

## 안전장치

1. **기본 dry-run**: `--execute` 플래그 없이 실행하면 실제 이전이 수행되지 않습니다
2. **실행 전 확인**: `--execute` 시 사용자에게 `yes` 입력을 요구합니다
3. **재실행 안전**: 이미 대상자가 소유한 항목은 자동 스킵되어 재실행해도 안전합니다
4. **항목별 독립 처리**: 하나의 파일 이전이 실패해도 나머지는 계속 처리됩니다
5. **Rate limit 대응**: API 호출 간 대기 및 exponential backoff 재시도 (429, 5xx, 403 `rateLimitExceeded`/`userRateLimitExceeded`, 네트워크 오류)

---

## 문제 해결

### 브라우저가 열리지 않거나 인증 실패
- 최초 실행 시 자동으로 브라우저가 열립니다. 열리지 않으면 터미널에 표시되는 URL을 직접 복사해서 브라우저에 붙여넣으세요
- 본인 `@handong.edu` 계정으로 로그인해야 합니다
- OAuth 동의 화면의 "Test users"에 본인 이메일이 추가되어 있는지 확인하세요

### "This app isn't verified" 경고
- Google Cloud Console에서 앱이 게시되지 않았기 때문입니다
- "Advanced" → "Go to (app name) (unsafe)" 클릭하여 진행하면 됩니다
- 본인만 사용하는 스크립트이므로 문제가 되지 않습니다

### 400 Bad Request
- 대상자 이메일이 같은 `handong.edu` 도메인인지 확인하세요
- 같은 Workspace 내 이전에서는 400이 나도 자동으로 다른 방식을 시도하지 않고 오류로 기록합니다. 개인 Gmail 계정 간 이전이라면 `--allow-pending-owner`를 사용하세요

### 403 Forbidden
- Google Drive API가 활성화되어 있는지 확인하세요
- OAuth 동의 화면에 본인 이메일이 Test user로 등록되어 있는지 확인하세요

### 토큰 만료
- `credentials/token.json`을 삭제하고 다시 실행하면 재인증이 진행됩니다

### Rate limit (429)
- `.env`에서 `API_SLEEP_SECONDS` 값을 늘려보세요 (예: 0.5)
- `PAGE_SIZE`를 줄여보세요 (예: 100)
- 스크립트가 자동으로 exponential backoff로 재시도합니다 (`MAX_RETRIES`로 횟수 조정)

---

## 웹 버전 테스트

`tests/web/`에 웹앱 브라우저 테스트가 있습니다. Google 로그인과 Drive API를 가짜로 대체하므로 실제 계정이나 네트워크 없이 실행됩니다. (`web/` 폴더는 통째로 배포되므로 테스트는 그 밖에 둡니다.)

```bash
cd tests/web
npm install
npm run setup   # 처음 한 번: Playwright용 Chromium 설치
npm test
```

| 파일 | 확인하는 것 |
|------|-------------|
| `token-refresh.test.js` | 장시간 작업 중 로그인 만료 시 멈춤 → '로그인 연장하고 계속하기'로 이어서 진행, 그만두기, 시작 시 미리 갱신 |
| `rerun.test.js` | 실행 후 넘긴 항목은 목록에서 빠지고 남은 항목으로 다시 넘기기, 실행 중 버튼 잠금, 멈춤 상태 표시 |

---

## 참고 문서

- [Transfer file ownership | Google Drive API](https://developers.google.com/workspace/drive/api/guides/transfer-file)
- [permissions.create | Google Drive API Reference](https://developers.google.com/workspace/drive/api/reference/rest/v3/permissions/create)
- [Share files, folders, and drives | Google Drive API](https://developers.google.com/drive/api/guides/manage-sharing)
