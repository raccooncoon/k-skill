---
name: kakao-schedule-extraction
description: 카카오톡 단체 채팅방 메시지에서 근무 일정을 추출하고 프로젝트별 달력으로 관리한다.
license: MIT
metadata:
  category: productivity
  locale: ko-KR
  phase: v1.5
---

# 카카오톡 근무 일정 추출

## What this skill does

카카오톡 단체 채팅방의 대화에서 근무 일정(휴일근무, 야간근무, 당직, 출장 등)을 자동으로 추출하여 DB에 저장하고, 프로젝트별 월간 달력 UI로 보여준다.

- 1개 채팅방 안에 여러 프로젝트가 존재할 수 있다
- 근무 유형은 프로젝트별로 커스텀 설정 가능하다
- 반일근무(오전/오후) 구분, 근무시간, 근무장소를 추적한다
- Mac Mini 호스트에서 kakaocli로 메시지를 수집하고 Docker API로 전달한다
- Ollama로 자유로운 대화를 분석하여 일정을 추출한다

## When to use

- "카카오톡 채팅방에서 근무 일정 추출해줘"
- "이번 달 휴일근무 달력 보여줘"
- "프로젝트별 근무 현황 정리해줘"
- "카톡 대화 동기화하고 일정 분석해줘"

## When not to use

- macOS가 아닌 환경에서 kakaocli를 사용하려는 경우
- 카카오톡 Mac 앱이 설치되어 있지 않은 환경

## Prerequisites

- `kakaotalk-mac` 스킬의 전제조건 충족 (macOS, kakaocli, Full Disk Access)
- Docker 및 docker-compose (서버 배포 시)
- Ollama 로컬 설치 (AI 분석용)

## Architecture

```
[Mac Mini 호스트]                         [Docker Container]
kakaocli ──→ sync-agent.sh ──HTTP POST──→ Fastify API ──→ SQLite DB
             (cron 또는 수동)              ├── /api/messages/import
                                          ├── /api/analyze (Ollama)
                                          └── 달력 UI (port 4030)
```

## Workflow

### 1. 서버 실행

```bash
cd packages/kakao-schedule
docker compose up --build -d
```

웹 UI: `http://localhost:4030`

### 2. 초기 설정 (웹 UI 설정 페이지)

1. 채팅방 추가 (kakaocli 기준 채팅방 이름)
2. 프로젝트 생성 (채팅방 소속, 식별 키워드 설정)
3. 근무 유형 추가 (휴일근무, 야간근무, 당직 등 + 색상)
4. 근무 장소 추가 (본사, 현장, 재택 등)

### 3. 메시지 동기화

Mac Mini 호스트에서 sync-agent.sh 실행:

```bash
./packages/kakao-schedule/scripts/sync-agent.sh "채팅방이름" 7d
```

cron 등록 (30분 간격):

```bash
*/30 * * * * /path/to/sync-agent.sh "채팅방이름" 30m
```

### 4. AI 분석

웹 UI에서 "AI 분석" 버튼 클릭 또는 API 호출:

```bash
curl -X POST http://localhost:4030/api/analyze/1
```

### 5. 달력에서 확인

프로젝트 탭 선택 → 월간 달력에서 근무 일정 확인 → 클릭하여 수정/확인/삭제

## Done when

- 채팅방 메시지가 DB에 동기화되어 있다
- AI 분석으로 근무 일정이 추출되어 달력에 표시된다
- 프로젝트별로 누가, 언제, 어떤 근무를 했는지 달력에서 확인 가능하다

## Failure modes

- kakaocli 미설치 또는 권한 미부여
- Ollama 서버 미실행
- Docker 컨테이너 미실행
- 채팅방 이름 불일치
