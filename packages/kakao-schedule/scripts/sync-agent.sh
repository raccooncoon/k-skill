#!/bin/bash
# Mac Mini 호스트에서 실행: kakaocli로 메시지를 가져와서 Docker API로 전달
#
# 사용법:
#   ./sync-agent.sh "채팅방이름" [since]
#
# 예시:
#   ./sync-agent.sh "프로젝트방" 1d
#   ./sync-agent.sh "우리팀" 30m
#
# cron 등록 예시 (30분 간격):
#   */30 * * * * /path/to/sync-agent.sh "프로젝트방" 30m
#
# 환경변수:
#   KAKAO_SCHEDULE_API_URL  - API 서버 주소 (기본: http://localhost:4030)

set -euo pipefail

CHAT_NAME="${1:?사용법: $0 \"채팅방이름\" [since]}"
SINCE="${2:-1d}"
API_URL="${KAKAO_SCHEDULE_API_URL:-http://localhost:4030}"

# kakaocli로 메시지 가져오기
MESSAGES=$(kakaocli messages --chat "$CHAT_NAME" --since "$SINCE" --json 2>/dev/null)

if [ -z "$MESSAGES" ] || [ "$MESSAGES" = "[]" ] || [ "$MESSAGES" = "null" ]; then
  echo "$(date '+%Y-%m-%d %H:%M:%S') [$CHAT_NAME] 새 메시지 없음"
  exit 0
fi

# Docker API로 전달
RESPONSE=$(curl -s -w "\n%{http_code}" -X POST "$API_URL/api/messages/import" \
  -H "Content-Type: application/json" \
  -d "{\"chatRoomName\": \"$CHAT_NAME\", \"messages\": $MESSAGES}")

HTTP_CODE=$(echo "$RESPONSE" | tail -n1)
BODY=$(echo "$RESPONSE" | sed '$d')

if [ "$HTTP_CODE" -ge 200 ] && [ "$HTTP_CODE" -lt 300 ]; then
  echo "$(date '+%Y-%m-%d %H:%M:%S') [$CHAT_NAME] 동기화 완료: $BODY"
else
  echo "$(date '+%Y-%m-%d %H:%M:%S') [$CHAT_NAME] 동기화 실패 (HTTP $HTTP_CODE): $BODY" >&2
  exit 1
fi
