#!/bin/sh
# Vercel 빌드 단계: 환경 변수 GOOGLE_CLIENT_ID 를 web/config.js 에 넣습니다.
# (클라이언트 ID 는 비밀 값이 아니므로 브라우저에 그대로 노출되어도 괜찮습니다.)
set -eu

CONFIG="web/config.js"

if [ -z "${GOOGLE_CLIENT_ID:-}" ]; then
  echo "WARNING: 환경 변수 GOOGLE_CLIENT_ID 가 없습니다. 로그인 버튼이 꺼진 채로 배포됩니다." >&2
  exit 0
fi

case "$GOOGLE_CLIENT_ID" in
  *.apps.googleusercontent.com) ;;
  *) echo "ERROR: GOOGLE_CLIENT_ID 형식이 이상합니다 (xxxx.apps.googleusercontent.com 이어야 함)." >&2; exit 1 ;;
esac

# 영문·숫자·-·. 만 허용 (sed 치환 안전)
if printf '%s' "$GOOGLE_CLIENT_ID" | grep -q '[^A-Za-z0-9.-]'; then
  echo "ERROR: GOOGLE_CLIENT_ID 에 허용되지 않는 문자가 있습니다." >&2
  exit 1
fi

sed "s|__GOOGLE_CLIENT_ID__|${GOOGLE_CLIENT_ID}|" "$CONFIG" > "$CONFIG.tmp"
mv "$CONFIG.tmp" "$CONFIG"
echo "GOOGLE_CLIENT_ID 를 $CONFIG 에 넣었습니다."
