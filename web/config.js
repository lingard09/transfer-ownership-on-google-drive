// 웹앱 설정
// GOOGLE_CLIENT_ID 는 Google Cloud Console 에서 발급한 "웹 애플리케이션" OAuth 클라이언트 ID 입니다.
// 클라이언트 ID 는 비밀 값이 아니므로 공개 저장소에 두어도 안전합니다.
// GitHub Actions 배포 시 저장소 변수 GOOGLE_CLIENT_ID 가 설정되어 있으면 자동으로 치환됩니다.
window.APP_CONFIG = {
  GOOGLE_CLIENT_ID: "__GOOGLE_CLIENT_ID__",
  // 로그인 계정과 받을 사람 모두 이 도메인이어야 합니다.
  ALLOWED_DOMAIN: "handong.edu",
  // API 호출 사이 대기 시간(ms)
  API_SLEEP_MS: 100,
  // 재시도 최대 횟수
  MAX_RETRIES: 5,
};
