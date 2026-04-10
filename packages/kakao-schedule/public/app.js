"use strict";

const API = "";
let projects = [];
let currentProjectId = null;
let currentYear = new Date().getFullYear();
let currentMonth = new Date().getMonth() + 1;
let schedules = [];
let workTypes = [];

// ── Init ──

document.addEventListener("DOMContentLoaded", async () => {
  await loadProjects();
  renderTabs();
  if (projects.length > 0) {
    selectProject(projects[0].id);
  } else {
    renderEmptyState();
  }

  document.getElementById("prevMonth").addEventListener("click", () => {
    currentMonth--;
    if (currentMonth < 1) { currentMonth = 12; currentYear--; }
    loadAndRender();
  });
  document.getElementById("nextMonth").addEventListener("click", () => {
    currentMonth++;
    if (currentMonth > 12) { currentMonth = 1; currentYear++; }
    loadAndRender();
  });
  document.getElementById("btnSync").addEventListener("click", handleSync);
  document.getElementById("btnAnalyze").addEventListener("click", handleAnalyze);
  document.getElementById("btnAddSchedule").addEventListener("click", () => openModal());
  document.getElementById("btnCancel").addEventListener("click", closeModal);
  document.getElementById("btnDelete").addEventListener("click", handleDelete);
  document.getElementById("scheduleForm").addEventListener("submit", handleSave);
  document.getElementById("modalOverlay").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeModal();
  });
});

// ── API Helpers ──

async function api(path, opts) {
  const res = await fetch(API + path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  return res.json();
}

// ── Data Loading ──

async function loadProjects() {
  projects = await api("/api/projects");
}

async function loadSchedules() {
  if (!currentProjectId) { schedules = []; return; }
  const month = `${currentYear}-${String(currentMonth).padStart(2, "0")}`;
  schedules = await api(`/api/schedules?projectId=${currentProjectId}&month=${month}`);
}

async function loadWorkTypes() {
  if (!currentProjectId) { workTypes = []; return; }
  workTypes = await api(`/api/projects/${currentProjectId}/work-types`);
}

// ── Rendering ──

function renderTabs() {
  const el = document.getElementById("projectTabs");
  if (projects.length === 0) {
    el.innerHTML = '<span style="color:var(--text-muted);font-size:0.85rem">프로젝트가 없습니다. <a href="/settings.html">설정</a>에서 추가하세요.</span>';
    return;
  }
  el.innerHTML = projects
    .map(
      (p) =>
        `<button class="tab ${p.id === currentProjectId ? "active" : ""}" data-id="${p.id}">${p.name}</button>`
    )
    .join("");
  el.querySelectorAll(".tab").forEach((btn) =>
    btn.addEventListener("click", () => selectProject(parseInt(btn.dataset.id, 10)))
  );
}

function renderEmptyState() {
  document.getElementById("calGrid").innerHTML =
    '<div class="loading" style="grid-column:1/-1">프로젝트를 먼저 설정하세요. <a href="/settings.html">설정 페이지로 이동</a></div>';
}

async function selectProject(id) {
  currentProjectId = id;
  renderTabs();
  await loadAndRender();
}

async function loadAndRender() {
  await Promise.all([loadSchedules(), loadWorkTypes()]);
  renderCalendar();
  updateMonthLabel();
}

function updateMonthLabel() {
  document.getElementById("calMonth").textContent =
    `${currentYear}년 ${currentMonth}월`;
}

const DOW = ["일", "월", "화", "수", "목", "금", "토"];

function renderCalendar() {
  const grid = document.getElementById("calGrid");
  const firstDay = new Date(currentYear, currentMonth - 1, 1).getDay();
  const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
  const today = new Date();
  const todayStr =
    today.getFullYear() === currentYear && today.getMonth() + 1 === currentMonth
      ? today.getDate()
      : -1;

  let html = DOW.map((d) => `<div class="cal-dow">${d}</div>`).join("");

  // empty cells before first day
  for (let i = 0; i < firstDay; i++) {
    html += '<div class="cal-cell empty"></div>';
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${currentYear}-${String(currentMonth).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const dow = new Date(currentYear, currentMonth - 1, day).getDay();
    const isWeekend = dow === 0 || dow === 6;
    const isToday = day === todayStr;
    const classes = ["cal-cell"];
    if (isWeekend) classes.push("weekend");
    if (isToday) classes.push("today");

    const daySchedules = schedules.filter((s) => s.work_date === dateStr);

    html += `<div class="${classes.join(" ")}">`;
    html += `<div class="cal-date"><span>${day}</span><span class="dow">${DOW[dow]}</span></div>`;

    for (const s of daySchedules) {
      const confirmed = s.confirmed ? "" : " unconfirmed";
      const durLabel =
        s.duration === "am" ? "오전" : s.duration === "pm" ? "오후" : "";
      const locLabel = s.location_name || s.location_detail || "";
      const metaParts = [durLabel, locLabel].filter(Boolean).join(" / ");
      const timeRange =
        s.start_time && s.end_time ? `${s.start_time}~${s.end_time}` : "";
      const meta = [metaParts, timeRange].filter(Boolean).join(" ");

      html += `<div class="entry${confirmed}" style="border-color:${s.work_type_color || "#3B82F6"};background:${s.work_type_color || "#3B82F6"}15" data-id="${s.id}" onclick="openEditModal(${s.id})">`;
      html += `<span class="entry-name">${s.worker_name}</span> <span class="badge" style="background:${s.work_type_color || "#3B82F6"}">${s.work_type_name}</span>`;
      if (meta) html += `<div class="entry-meta">${meta}</div>`;
      html += `</div>`;
    }

    html += `</div>`;
  }

  // fill remaining cells
  const totalCells = firstDay + daysInMonth;
  const remaining = totalCells % 7 === 0 ? 0 : 7 - (totalCells % 7);
  for (let i = 0; i < remaining; i++) {
    html += '<div class="cal-cell empty"></div>';
  }

  grid.innerHTML = html;
}

// ── Modal ──

function openModal(schedule) {
  const overlay = document.getElementById("modalOverlay");
  const title = document.getElementById("modalTitle");
  const btnDel = document.getElementById("btnDelete");
  const sel = document.getElementById("fWorkType");

  sel.innerHTML = workTypes
    .map((wt) => `<option value="${wt.id}">${wt.name}</option>`)
    .join("");

  if (schedule) {
    title.textContent = "일정 수정";
    btnDel.style.display = "";
    document.getElementById("fId").value = schedule.id;
    document.getElementById("fWorker").value = schedule.worker_name;
    document.getElementById("fDate").value = schedule.work_date;
    document.getElementById("fWorkType").value = schedule.work_type_id;
    document.getElementById("fDuration").value = schedule.duration;
    document.getElementById("fStart").value = schedule.start_time || "";
    document.getElementById("fEnd").value = schedule.end_time || "";
    document.getElementById("fLocation").value =
      schedule.location_name || schedule.location_detail || "";
    document.getElementById("fNote").value = schedule.note || "";
  } else {
    title.textContent = "일정 추가";
    btnDel.style.display = "none";
    document.getElementById("scheduleForm").reset();
    document.getElementById("fId").value = "";
    document.getElementById("fDate").value = `${currentYear}-${String(currentMonth).padStart(2, "0")}-${String(new Date().getDate()).padStart(2, "0")}`;
  }

  overlay.classList.add("show");
}

// eslint-disable-next-line no-unused-vars
function openEditModal(id) {
  const s = schedules.find((x) => x.id === id);
  if (s) openModal(s);
}
// expose to inline onclick
window.openEditModal = openEditModal;

function closeModal() {
  document.getElementById("modalOverlay").classList.remove("show");
}

async function handleSave(e) {
  e.preventDefault();
  const id = document.getElementById("fId").value;
  const data = {
    project_id: currentProjectId,
    work_type_id: parseInt(document.getElementById("fWorkType").value, 10),
    worker_name: document.getElementById("fWorker").value,
    work_date: document.getElementById("fDate").value,
    duration: document.getElementById("fDuration").value,
    start_time: document.getElementById("fStart").value || null,
    end_time: document.getElementById("fEnd").value || null,
    location_detail: document.getElementById("fLocation").value || null,
    note: document.getElementById("fNote").value || null,
    confirmed: 1,
  };

  if (id) {
    await api(`/api/schedules/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
    toast("일정이 수정되었습니다");
  } else {
    await api("/api/schedules", {
      method: "POST",
      body: JSON.stringify(data),
    });
    toast("일정이 추가되었습니다");
  }
  closeModal();
  await loadAndRender();
}

async function handleDelete() {
  const id = document.getElementById("fId").value;
  if (!id || !confirm("이 일정을 삭제하시겠습니까?")) return;
  await api(`/api/schedules/${id}`, { method: "DELETE" });
  toast("일정이 삭제되었습니다");
  closeModal();
  await loadAndRender();
}

// ── Sync & Analyze ──

async function handleSync() {
  if (!currentProjectId) return toast("프로젝트를 선택하세요");
  const project = projects.find((p) => p.id === currentProjectId);
  if (!project) return;

  const btn = document.getElementById("btnSync");
  btn.disabled = true;
  btn.textContent = "동기화 중...";

  try {
    const rooms = await api("/api/chat-rooms");
    const room = rooms.find((r) => r.id === project.chat_room_id);
    if (!room) { toast("채팅방을 찾을 수 없습니다"); return; }
    const status = await api("/api/sync-status");
    toast(`채팅방 "${room.name}": 메시지 ${status.find((s) => s.id === room.id)?.message_count || 0}개 저장됨`);
  } finally {
    btn.disabled = false;
    btn.textContent = "동기화";
  }
}

async function handleAnalyze() {
  if (!currentProjectId) return toast("프로젝트를 선택하세요");
  const project = projects.find((p) => p.id === currentProjectId);
  if (!project) return;

  const btn = document.getElementById("btnAnalyze");
  btn.disabled = true;
  btn.textContent = "분석 중...";

  try {
    const result = await api(`/api/analyze/${project.chat_room_id}`, {
      method: "POST",
    });
    if (result.error) {
      toast(`분석 오류: ${result.error}`);
    } else {
      toast(`분석 완료: ${result.processed}개 메시지 처리, ${result.extracted}개 일정 추출`);
      await loadAndRender();
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "AI 분석";
  }
}

// ── Toast ──

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 3000);
}
