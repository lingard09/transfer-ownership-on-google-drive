// 웹앱 설정
// GOOGLE_CLIENT_ID 는 Google Cloud Console 에서 발급한 "웹 애플리케이션" OAuth 클라이언트 ID 입니다.
// 클라이언트 ID 는 비밀 값이 아니므로 공개 저장소에 두어도 안전합니다.
// Vercel 배포 시 환경 변수 GOOGLE_CLIENT_ID 가 있으면 빌드 단계(scripts/vercel-build.sh)에서 자동으로 치환됩니다.
window.APP_CONFIG = {
  GOOGLE_CLIENT_ID: "__GOOGLE_CLIENT_ID__",
  // 로그인 버튼 아래 안내 문구. Google Cloud 앱이 ‘테스트’ 상태(등록된 테스트 사용자만 로그인)일 때 사용합니다.
  // 비워 두면("") 표시하지 않습니다.
  SIGNUP_NOTICE: "처음 쓰시는 선생님은 부서에 먼저 사용 신청을 해 주세요. 신청한 계정만 로그인할 수 있어요. 로그인 중 ‘확인되지 않은 앱’ 화면이 나오면 [고급] → [이동]을 눌러 주세요.",
  // 로그인 계정과 받을 사람 모두 이 도메인이어야 합니다.
  ALLOWED_DOMAIN: "handong.edu",
  // API 호출 사이 대기 시간(ms)
  API_SLEEP_MS: 100,
  // 재시도 최대 횟수
  MAX_RETRIES: 5,
};
