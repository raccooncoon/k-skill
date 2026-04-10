# 카카오톡 일정 추출 & 근무 달력 시스템

## Context

카카오톡 단체 채팅방에서 자유로운 대화 형태로 올라오는 근무 일정(휴일근무, 야간근무, 당직, 출장 등)을 자동으로 추출하여 DB에 저장하고, 프로젝트별 월간 달력 UI로 보여주는 풀스택 시스템을 구축한다.

**핵심 특성:**
- 1개 채팅방 안에 여러 프로젝트가 존재
- 근무 유형은 프로젝트별로 커스텀 설정
- 반일근무(오전/오후) 구분 + 근무시간 + 근무장소 추적
- 메시지는 자유로운 대화 형태 → AI(Claude API)로 분석
- 신규 메시지 자동 동기화 구조
- Docker로 배포 가능한 구조

## 아키텍처 개요

```
[Mac Mini 호스트]                         [Docker Container]
kakaocli ──→ sync-agent.sh ──HTTP POST──→ Fastify API ──→ SQLite DB
             (cron 또는 수동)              ├── /api/messages/import
                                          ├── /api/analyze (Claude API)
                                          └── public/ (달력 UI)
                                                ↓
                                          브라우저 (달력 UI)
```

- **Mac Mini**: kakaocli로 메시지 수집 → `sync-agent.sh`가 Docker API로 전달
- **Docker**: 메시지 저장, AI 분석, 웹 UI 서빙 (kakaocli 불필요)


## 기술 스택

- **Backend**: Fastify 5 (기존 프로젝트 패턴)
- **Database**: better-sqlite3 (경량, 설치 간단)
- **AI 분석**: 로컬 Ollama (OpenAI 호환 API, 외부 API 키 불필요)
- **Frontend**: 바닐라 HTML/CSS/JS (프레임워크 없음)
- **달력**: 직접 구현 (vanilla JS 월간 그리드)
- **배포**: Docker + docker-compose

## 파일 구조

### 신규 패키지: `packages/kakao-schedule/`

```
packages/kakao-schedule/
├── package.json
├── Dockerfile
├── docker-compose.yml
├── .dockerignore
├── src/
│   ├── server.js          # Fastify 서버 (API + 정적 파일 서빙)
│   ├── db.js              # SQLite 스키마 정의 & 쿼리 헬퍼
│   └── analyze.js         # Claude API로 메시지 분석 → 일정 추출
├── scripts/
│   └── sync-agent.sh      # Mac Mini 호스트용: kakaocli → API import 스크립트
├── public/
│   ├── index.html         # 메인 페이지 (프로젝트 탭 + 달력)
│   ├── settings.html      # 설정 페이지 (프로젝트/채팅방/근무유형 관리)
│   ├── app.js             # 달력 렌더링 + API 호출
│   ├── settings.js        # 설정 페이지 로직
│   └── style.css          # 스타일
├── data/                  # SQLite DB 파일 (Docker volume)
└── test/
    └── db.test.js         # DB 쿼리 테스트
```

### 신규 스킬: `kakao-schedule-extraction/SKILL.md`

- 기존 k-skill 패턴에 맞춘 스킬 정의 (validate-skills.sh 통과용)

## DB 스키마 (SQLite)

```sql
-- 모니터링할 채팅방
CREATE TABLE chat_rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,          -- kakaocli에서 쓰는 채팅방 이름
  created_at TEXT DEFAULT (datetime('now'))
);

-- 프로젝트 (1개 채팅방에 여러 프로젝트 가능)
CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  chat_room_id INTEGER NOT NULL REFERENCES chat_rooms(id),
  keywords TEXT,                       -- 프로젝트 식별 키워드 (JSON 배열)
  created_at TEXT DEFAULT (datetime('now'))
);

-- 프로젝트별 커스텀 근무 유형
CREATE TABLE work_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  name TEXT NOT NULL,                  -- "휴일근무", "야간근무", "당직" 등
  color TEXT DEFAULT '#3B82F6',        -- 달력 표시 색상
  UNIQUE(project_id, name)
);

-- 근무 장소
CREATE TABLE work_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  name TEXT NOT NULL,                  -- "본사", "현장", "재택" 등
  UNIQUE(project_id, name)
);

-- 원본 카카오톡 메시지
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_room_id INTEGER NOT NULL REFERENCES chat_rooms(id),
  sender TEXT NOT NULL,
  content TEXT NOT NULL,
  sent_at TEXT NOT NULL,               -- 메시지 원본 시간
  kakaocli_id TEXT UNIQUE,             -- 중복 방지용 kakaocli 메시지 ID
  analyzed INTEGER DEFAULT 0,          -- 분석 완료 여부
  created_at TEXT DEFAULT (datetime('now'))
);

-- 추출된 근무 일정
CREATE TABLE schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  work_type_id INTEGER NOT NULL REFERENCES work_types(id),
  worker_name TEXT NOT NULL,           -- 근무자 이름
  work_date TEXT NOT NULL,             -- YYYY-MM-DD
  duration TEXT NOT NULL DEFAULT 'full', -- 'full'(종일), 'am'(오전반일), 'pm'(오후반일)
  start_time TEXT,                     -- HH:MM 실제 근무 시작
  end_time TEXT,                       -- HH:MM 실제 근무 종료
  work_location_id INTEGER REFERENCES work_locations(id),
  location_detail TEXT,                -- 세부 장소 (자유 입력: "강남 현장", "3층 회의실" 등)
  note TEXT,                           -- 비고
  source_message_id INTEGER REFERENCES messages(id),
  confirmed INTEGER DEFAULT 0,        -- 사용자 확인 여부
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(project_id, worker_name, work_date, work_type_id)
);

-- 동기화 상태 추적
CREATE TABLE sync_state (
  chat_room_id INTEGER PRIMARY KEY REFERENCES chat_rooms(id),
  last_synced_at TEXT,                 -- 마지막 동기화 시간
  last_message_at TEXT                 -- 마지막 메시지 시간
);
```

## API 엔드포인트 (Fastify)

### 채팅방 관리
- `GET  /api/chat-rooms` — 채팅방 목록
- `POST /api/chat-rooms` — 채팅방 추가 `{ name }`

### 프로젝트 관리
- `GET  /api/projects` — 전체 프로젝트 목록
- `POST /api/projects` — 프로젝트 생성 `{ name, chatRoomId, keywords }`
- `PUT  /api/projects/:id` — 프로젝트 수정

### 근무 유형 관리
- `GET  /api/projects/:id/work-types` — 프로젝트별 근무 유형
- `POST /api/projects/:id/work-types` — 근무 유형 추가 `{ name, color }`

### 동기화 & 분석
- `POST /api/sync/:chatRoomId` — 해당 채팅방 메시지 동기화 (kakaocli 호출)
- `POST /api/analyze/:chatRoomId` — 미분석 메시지를 Ollama로 분석
- `GET  /api/sync-status` — 동기화 상태 조회

### 일정 조회 & 관리
- `GET  /api/schedules?projectId=1&month=2026-04` — 프로젝트별 월간 일정
- `POST /api/schedules` — 수동 일정 추가/수정
- `PUT  /api/schedules/:id` — 일정 수정
- `DELETE /api/schedules/:id` — 일정 삭제
- `PUT  /api/schedules/:id/confirm` — 일정 확인 처리

## 프론트엔드 페이지

### 메인 페이지 (`index.html`)
- **상단**: 프로젝트 탭 (클릭으로 프로젝트 전환)
- **중앙**: 월간 달력 그리드
  - 각 날짜 셀에 근무자 이름 + 근무 유형(색상 배지)
  - 미확인 일정은 점선 테두리로 구분
- **좌우 화살표**: 월 이동 (< 2026년 4월 >)
- **우측 상단**: 동기화 버튼 + 분석 버튼

### 설정 페이지 (`settings.html`)
- 채팅방 관리 (추가/삭제)
- 프로젝트 관리 (이름, 키워드, 소속 채팅방)
- 근무 유형 관리 (이름, 색상)

## Ollama 분석 로직 (`analyze.js`)

로컬 Ollama의 `/api/chat` 엔드포인트를 사용. 외부 API 키 불필요.

```js
// Ollama API 호출 (OpenAI 호환이 아닌 네이티브 API 사용)
const response = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: OLLAMA_MODEL,
    messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
    stream: false,
    format: 'json'
  })
});
```

프롬프트 전략:
```
시스템: 당신은 카카오톡 대화에서 근무 일정을 추출하는 분석기입니다.
주어진 프로젝트 목록과 근무 유형을 참고하여, 메시지에서 근무 일정을 JSON으로 추출하세요.

프로젝트 목록: [{ name, keywords }]
근무 유형: [{ projectName, types }]
오늘 날짜: 2026-04-10

메시지 배치:
[{ sender, content, sent_at }]

추출 결과를 JSON 배열로 반환:
[{ projectName, workerName, workDate, workType, duration, startTime, endTime, location, note }]
일정이 없으면 빈 배열 []을 반환.
```

- 미분석 메시지를 50개 단위 배치로 처리
- 분석 완료된 메시지는 `analyzed = 1`로 마킹
- 추출된 일정은 `confirmed = 0`으로 저장 (사용자 확인 대기)

## Docker 배포 구조

### Dockerfile
```dockerfile
FROM node:18-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --production
COPY src/ ./src/
COPY public/ ./public/
RUN mkdir -p /app/data
EXPOSE 4030
CMD ["node", "src/server.js"]
```

### docker-compose.yml
```yaml
services:
  kakao-schedule:
    build: .
    ports:
      - "4030:4030"
    volumes:
      - ./data:/app/data          # SQLite DB 영속화
    extra_hosts:
      - "host.docker.internal:host-gateway"  # Docker에서 호스트 Ollama 접근
    environment:
      - OLLAMA_BASE_URL=http://host.docker.internal:11434
      - OLLAMA_MODEL=llama3
      - KAKAO_SCHEDULE_PORT=4030
      - KAKAO_SCHEDULE_DB_PATH=/app/data/kakao-schedule.db
    restart: unless-stopped
```

### Mac Mini 호스트용 동기화 스크립트: `scripts/sync-agent.sh`

Mac Mini에서 cron 또는 수동으로 실행. kakaocli로 메시지를 가져와서 Docker API로 전달한다.

```bash
#!/bin/bash
# Mac Mini에서 실행: kakaocli → Docker API
# 사용법: ./sync-agent.sh "채팅방이름" [since]
# 예시: ./sync-agent.sh "프로젝트방" 1d
# cron: */30 * * * * /path/to/sync-agent.sh "프로젝트방" 30m

CHAT_NAME="${1:?채팅방 이름 필요}"
SINCE="${2:-1d}"
API_URL="${KAKAO_SCHEDULE_API_URL:-http://localhost:4030}"

# kakaocli로 메시지 가져오기
MESSAGES=$(kakaocli messages --chat "$CHAT_NAME" --since "$SINCE" --json)

# Docker API로 전달
curl -s -X POST "$API_URL/api/messages/import" \
  -H "Content-Type: application/json" \
  -d "{\"chatRoomName\": \"$CHAT_NAME\", \"messages\": $MESSAGES}"
```

이 스크립트를 Mac Mini의 cron에 등록하면 자동으로 신규 메시지가 Docker의 DB에 쌓인다.

## 환경변수

- `OLLAMA_BASE_URL` — Ollama API 주소 (기본 `http://host.docker.internal:11434`)
- `OLLAMA_MODEL` — 사용할 모델 (기본 `llama3` 또는 사용자 설정)
- `KAKAO_SCHEDULE_PORT` — 서버 포트 (기본 4030)
- `KAKAO_SCHEDULE_DB_PATH` — DB 파일 경로 (기본 `./data/kakao-schedule.db`)

## API 엔드포인트 (추가)

### 메시지 직접 Import (Docker 환경용)
- `POST /api/messages/import` — kakaocli JSON 출력 또는 텍스트를 직접 업로드
  - body: `{ chatRoomId, messages: [{ sender, content, sent_at }] }`

### 근무 장소 관리
- `GET  /api/projects/:id/locations` — 프로젝트별 근무 장소 목록
- `POST /api/projects/:id/locations` — 근무 장소 추가 `{ name }`

## Ollama 분석 - 추출 필드 상세

프롬프트에 아래 추출 필드를 포함:

```
추출 결과 JSON:
[{
  projectName: "프로젝트명",
  workerName: "근무자",
  workDate: "2026-04-15",
  workType: "휴일근무",
  duration: "full" | "am" | "pm",    ← 종일/오전반일/오후반일
  startTime: "09:00",                ← 근무 시작 시간 (있으면)
  endTime: "18:00",                  ← 근무 종료 시간 (있으면)
  location: "강남 현장",              ← 근무 장소 (있으면)
  note: "비고"
}]
```

반일 판단 기준 (프롬프트에 포함):
- "반일", "오전만", "오후만", "반차" → 반일근무
- "오전 출근 → 오후 퇴근" 같은 패턴 → 시간으로 판단
- 명시 없으면 기본 'full'(종일)

## 프론트엔드 달력 - 표시 정보

각 날짜 셀에 표시할 내용:
```
┌─────────────────────┐
│ 15 (토)              │
│ 🔵 홍길동 휴일근무    │  ← 색상배지 + 이름 + 유형
│    종일 / 본사        │  ← 반일구분 + 장소
│ 🟡 김영희 야간당직    │
│    PM / 데이터센터    │
└─────────────────────┘
```

미확인 일정은 점선 테두리, 확인된 일정은 실선.

## 구현 순서

### Step 1: 패키지 초기화 & Docker 설정
- `packages/kakao-schedule/package.json` 생성
- `Dockerfile`, `docker-compose.yml`, `.dockerignore` 생성

### Step 2: DB 스키마 & 쿼리
- `src/db.js` — 테이블 생성 (chat_rooms, projects, work_types, work_locations, messages, schedules, sync_state)
- CRUD 쿼리 함수들

### Step 3: 호스트 동기화 스크립트
- `scripts/sync-agent.sh` — Mac Mini에서 kakaocli → API import
- `POST /api/messages/import` 엔드포인트에서 중복 방지 (kakaocli_id 기반)

### Step 4: AI 분석 엔진
- `src/analyze.js` — Ollama로 메시지 배치 분석 → 일정 추출 (반일/장소/시간 포함)

### Step 5: Fastify 서버 & API
- `src/server.js` — 전체 API 엔드포인트 + 정적 파일 서빙

### Step 6: 프론트엔드 - 달력 UI
- `public/index.html` + `app.js` + `style.css`
- 프로젝트 탭, 월간 달력 그리드, 일정 상세 (반일/시간/장소)

### Step 7: 프론트엔드 - 설정 페이지
- `public/settings.html` + `settings.js`
- 채팅방/프로젝트/근무유형/근무장소 관리

### Step 8: 스킬 정의
- `kakao-schedule-extraction/SKILL.md` — k-skill 스킬 정의

## 검증 방법

1. **DB 테스트**: `node --test packages/kakao-schedule/test/db.test.js`
2. **로컬 실행**: `node packages/kakao-schedule/src/server.js` → `http://localhost:4030`
3. **Docker 실행**: `cd packages/kakao-schedule && docker compose up --build` → `http://localhost:4030`
4. **동기화 테스트**: 설정 페이지에서 채팅방 추가 → 동기화 또는 메시지 import
5. **분석 테스트**: 분석 버튼 → 달력에 일정 표시 (반일/장소/시간 확인)
6. **CI 통과**: `npm run ci`
7. **스킬 검증**: `./scripts/validate-skills.sh`

## 수정할 기존 파일

- `package.json` (root) — 필요 시 workspace에 자동 포함 (이미 `packages/*`)
- `kakao-schedule-extraction/SKILL.md` — 신규 스킬 디렉토리 (validate-skills.sh 통과)
