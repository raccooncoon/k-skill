"use strict";

const db = require("./db");

const OLLAMA_BASE_URL =
  process.env.OLLAMA_BASE_URL || "http://localhost:11434";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "llama3";
const BATCH_SIZE = 50;

function buildSystemPrompt(projects, workTypesByProject) {
  return `당신은 카카오톡 단체 채팅방 대화에서 근무 일정을 추출하는 분석기입니다.

## 규칙
1. 메시지에서 근무/일정 관련 내용만 추출합니다.
2. 일정이 아닌 일반 대화는 무시합니다.
3. 결과는 반드시 JSON 배열로 반환합니다. 일정이 없으면 빈 배열 []을 반환합니다.

## 프로젝트 목록
${projects.map((p) => `- "${p.name}" (키워드: ${p.keywords})`).join("\n")}

## 프로젝트별 근무 유형
${Object.entries(workTypesByProject)
  .map(([name, types]) => `- ${name}: ${types.map((t) => t.name).join(", ")}`)
  .join("\n")}

## 추출 필드
각 일정은 아래 필드를 포함합니다:
- projectName: 프로젝트명 (위 목록 중 하나)
- workerName: 근무자 이름
- workDate: 근무 날짜 (YYYY-MM-DD)
- workType: 근무 유형 (위 목록 중 하나)
- duration: "full" (종일), "am" (오전 반일), "pm" (오후 반일)
- startTime: 근무 시작 시간 (HH:MM, 없으면 null)
- endTime: 근무 종료 시간 (HH:MM, 없으면 null)
- location: 근무 장소 (없으면 null)
- note: 비고 (없으면 null)

## 한국어 날짜/시간 패턴 참고
- 날짜: "4월 15일", "다음 주 월요일", "이번 금요일", "내일", "모레", "4/15", "04.15"
- 시간: "오후 2시", "3시 반", "저녁 7시", "오전 10시", "14:00"
- 반일: "반일", "오전만", "오후만", "반차", "반나절"
- 장소: "현장", "본사", "재택", "사무실", "데이터센터"
- 근무: "휴일근무", "야간근무", "당직", "출장", "파견", "투입"

## 응답 형식
반드시 아래 형식의 JSON만 반환하세요. 설명이나 다른 텍스트는 포함하지 마세요:
{"schedules": [...]}`;
}

function buildUserPrompt(messages, todayStr) {
  return `오늘 날짜: ${todayStr}

아래 카카오톡 메시지들에서 근무 일정을 추출해주세요:

${messages
  .map(
    (m) =>
      `[${m.sent_at}] ${m.sender}: ${m.content}`
  )
  .join("\n")}`;
}

async function callOllama(systemPrompt, userPrompt) {
  const res = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      stream: false,
      format: "json",
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Ollama API error ${res.status}: ${text}`);
  }

  const data = await res.json();
  const content = data.message?.content || "{}";

  try {
    const parsed = JSON.parse(content);
    return parsed.schedules || parsed.results || [];
  } catch {
    return [];
  }
}

function resolveWorkTypeId(projectId, workTypeName) {
  const types = db.listWorkTypes(projectId);
  const found = types.find(
    (t) => t.name === workTypeName || t.name.includes(workTypeName) || workTypeName.includes(t.name)
  );
  return found ? found.id : null;
}

function resolveLocationId(projectId, locationName) {
  if (!locationName) return null;
  const loc = db.createWorkLocation(projectId, locationName);
  return loc ? loc.id : null;
}

async function analyzeMessages(chatRoomId) {
  const projects = db.listProjects().filter(
    (p) => p.chat_room_id === chatRoomId
  );
  if (projects.length === 0) {
    return { error: "이 채팅방에 등록된 프로젝트가 없습니다.", extracted: 0 };
  }

  const workTypesByProject = {};
  for (const p of projects) {
    workTypesByProject[p.name] = db.listWorkTypes(p.id);
  }

  const systemPrompt = buildSystemPrompt(projects, workTypesByProject);
  const todayStr = new Date().toISOString().split("T")[0];

  let totalExtracted = 0;
  let totalProcessed = 0;

  while (true) {
    const batch = db.getUnanalyzedMessages(chatRoomId, BATCH_SIZE);
    if (batch.length === 0) break;

    const userPrompt = buildUserPrompt(batch, todayStr);

    let schedules;
    try {
      schedules = await callOllama(systemPrompt, userPrompt);
    } catch (err) {
      return {
        error: `Ollama 호출 실패: ${err.message}`,
        processed: totalProcessed,
        extracted: totalExtracted,
      };
    }

    if (Array.isArray(schedules)) {
      for (const s of schedules) {
        const project = projects.find((p) => p.name === s.projectName);
        if (!project) continue;

        const workTypeId = resolveWorkTypeId(project.id, s.workType);
        if (!workTypeId) continue;

        const locationId = resolveLocationId(project.id, s.location);

        try {
          db.createSchedule({
            project_id: project.id,
            work_type_id: workTypeId,
            worker_name: s.workerName,
            work_date: s.workDate,
            duration: s.duration || "full",
            start_time: s.startTime || null,
            end_time: s.endTime || null,
            work_location_id: locationId,
            location_detail: s.location || null,
            note: s.note || null,
            source_message_id: null,
            confirmed: 0,
          });
          totalExtracted++;
        } catch {
          // duplicate or constraint violation — skip
        }
      }
    }

    db.markMessagesAnalyzed(batch.map((m) => m.id));
    totalProcessed += batch.length;

    db.updateSyncState(
      chatRoomId,
      new Date().toISOString(),
      batch[batch.length - 1].sent_at
    );
  }

  return { processed: totalProcessed, extracted: totalExtracted };
}

module.exports = { analyzeMessages };
