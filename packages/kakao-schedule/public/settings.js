"use strict";

const API = "";
let chatRooms = [];
let projects = [];

document.addEventListener("DOMContentLoaded", async () => {
  await refresh();

  document.getElementById("addChatRoom").addEventListener("click", addChatRoom);
  document.getElementById("addProject").addEventListener("click", addProject);
  document.getElementById("addWorkType").addEventListener("click", addWorkType);
  document.getElementById("addLocation").addEventListener("click", addLocation);
  document.getElementById("workTypeProject").addEventListener("change", loadWorkTypes);
  document.getElementById("locationProject").addEventListener("change", loadLocations);

  document.getElementById("newChatRoom").addEventListener("keydown", (e) => {
    if (e.key === "Enter") addChatRoom();
  });
  document.getElementById("newProjectName").addEventListener("keydown", (e) => {
    if (e.key === "Enter") addProject();
  });
  document.getElementById("newWorkTypeName").addEventListener("keydown", (e) => {
    if (e.key === "Enter") addWorkType();
  });
  document.getElementById("newLocationName").addEventListener("keydown", (e) => {
    if (e.key === "Enter") addLocation();
  });
});

async function api(path, opts) {
  const res = await fetch(API + path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  return res.json();
}

async function refresh() {
  chatRooms = await api("/api/chat-rooms");
  projects = await api("/api/projects");
  renderChatRooms();
  renderProjects();
  updateSelects();
  loadSyncStatus();
}

// ── Chat Rooms ──

function renderChatRooms() {
  const el = document.getElementById("chatRoomList");
  if (chatRooms.length === 0) {
    el.innerHTML = '<div class="settings-row"><span class="meta">채팅방이 없습니다</span></div>';
    return;
  }
  el.innerHTML = chatRooms
    .map(
      (r) =>
        `<div class="settings-row">
          <span class="name">${r.name}</span>
          <button class="btn btn-sm btn-danger" onclick="deleteChatRoom(${r.id})">삭제</button>
        </div>`
    )
    .join("");
}

async function addChatRoom() {
  const input = document.getElementById("newChatRoom");
  const name = input.value.trim();
  if (!name) return;
  await api("/api/chat-rooms", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
  input.value = "";
  toast("채팅방 추가됨");
  await refresh();
}

window.deleteChatRoom = async function (id) {
  if (!confirm("이 채팅방을 삭제하시겠습니까?")) return;
  await api(`/api/chat-rooms/${id}`, { method: "DELETE" });
  toast("채팅방 삭제됨");
  await refresh();
};

// ── Projects ──

function renderProjects() {
  const el = document.getElementById("projectList");
  if (projects.length === 0) {
    el.innerHTML = '<div class="settings-row"><span class="meta">프로젝트가 없습니다</span></div>';
    return;
  }
  el.innerHTML = projects
    .map((p) => {
      const kw = JSON.parse(p.keywords || "[]");
      return `<div class="settings-row">
        <span class="name">${p.name}</span>
        <span class="meta">${p.chat_room_name} | 키워드: ${kw.join(", ") || "(없음)"}</span>
        <button class="btn btn-sm btn-danger" onclick="deleteProject(${p.id})">삭제</button>
      </div>`;
    })
    .join("");
}

async function addProject() {
  const roomId = document.getElementById("newProjectRoom").value;
  const name = document.getElementById("newProjectName").value.trim();
  const kwInput = document.getElementById("newProjectKeywords").value.trim();
  if (!roomId || !name) return toast("채팅방과 프로젝트 이름을 입력하세요");
  const keywords = kwInput ? kwInput.split(",").map((s) => s.trim()) : [];
  await api("/api/projects", {
    method: "POST",
    body: JSON.stringify({ name, chatRoomId: parseInt(roomId, 10), keywords }),
  });
  document.getElementById("newProjectName").value = "";
  document.getElementById("newProjectKeywords").value = "";
  toast("프로젝트 추가됨");
  await refresh();
}

window.deleteProject = async function (id) {
  if (!confirm("이 프로젝트를 삭제하시겠습니까? 관련 일정도 삭제됩니다.")) return;
  await api(`/api/projects/${id}`, { method: "DELETE" });
  toast("프로젝트 삭제됨");
  await refresh();
};

// ── Selects ──

function updateSelects() {
  const roomOpts = chatRooms
    .map((r) => `<option value="${r.id}">${r.name}</option>`)
    .join("");
  document.getElementById("newProjectRoom").innerHTML =
    '<option value="">채팅방 선택</option>' + roomOpts;

  const projOpts = projects
    .map((p) => `<option value="${p.id}">${p.name}</option>`)
    .join("");
  document.getElementById("workTypeProject").innerHTML =
    '<option value="">프로젝트 선택</option>' + projOpts;
  document.getElementById("locationProject").innerHTML =
    '<option value="">프로젝트 선택</option>' + projOpts;
}

// ── Work Types ──

async function loadWorkTypes() {
  const pid = document.getElementById("workTypeProject").value;
  const el = document.getElementById("workTypeList");
  if (!pid) { el.innerHTML = ""; return; }
  const types = await api(`/api/projects/${pid}/work-types`);
  if (types.length === 0) {
    el.innerHTML = '<div class="settings-row"><span class="meta">근무 유형이 없습니다</span></div>';
    return;
  }
  el.innerHTML = types
    .map(
      (t) =>
        `<div class="settings-row">
          <span class="color-dot" style="background:${t.color}"></span>
          <span class="name">${t.name}</span>
          <button class="btn btn-sm btn-danger" onclick="deleteWorkType(${t.id})">삭제</button>
        </div>`
    )
    .join("");
}

async function addWorkType() {
  const pid = document.getElementById("workTypeProject").value;
  const name = document.getElementById("newWorkTypeName").value.trim();
  const color = document.getElementById("newWorkTypeColor").value;
  if (!pid) return toast("프로젝트를 먼저 선택하세요");
  if (!name) return;
  await api(`/api/projects/${pid}/work-types`, {
    method: "POST",
    body: JSON.stringify({ name, color }),
  });
  document.getElementById("newWorkTypeName").value = "";
  toast("근무 유형 추가됨");
  loadWorkTypes();
}

window.deleteWorkType = async function (id) {
  if (!confirm("이 근무 유형을 삭제하시겠습니까?")) return;
  await api(`/api/work-types/${id}`, { method: "DELETE" });
  toast("근무 유형 삭제됨");
  loadWorkTypes();
};

// ── Locations ──

async function loadLocations() {
  const pid = document.getElementById("locationProject").value;
  const el = document.getElementById("locationList");
  if (!pid) { el.innerHTML = ""; return; }
  const locs = await api(`/api/projects/${pid}/locations`);
  if (locs.length === 0) {
    el.innerHTML = '<div class="settings-row"><span class="meta">근무 장소가 없습니다</span></div>';
    return;
  }
  el.innerHTML = locs
    .map(
      (l) =>
        `<div class="settings-row">
          <span class="name">${l.name}</span>
          <button class="btn btn-sm btn-danger" onclick="deleteLocation(${l.id})">삭제</button>
        </div>`
    )
    .join("");
}

async function addLocation() {
  const pid = document.getElementById("locationProject").value;
  const name = document.getElementById("newLocationName").value.trim();
  if (!pid) return toast("프로젝트를 먼저 선택하세요");
  if (!name) return;
  await api(`/api/projects/${pid}/locations`, {
    method: "POST",
    body: JSON.stringify({ name }),
  });
  document.getElementById("newLocationName").value = "";
  toast("근무 장소 추가됨");
  loadLocations();
}

window.deleteLocation = async function (id) {
  if (!confirm("이 장소를 삭제하시겠습니까?")) return;
  await api(`/api/locations/${id}`, { method: "DELETE" });
  toast("장소 삭제됨");
  loadLocations();
};

// ── Sync Status ──

async function loadSyncStatus() {
  const el = document.getElementById("syncStatus");
  const status = await api("/api/sync-status");
  if (status.length === 0) {
    el.innerHTML = '<span class="meta">채팅방을 추가하면 동기화 상태가 표시됩니다</span>';
    return;
  }
  el.innerHTML = status
    .map(
      (s) =>
        `<div class="settings-row">
          <span class="name">${s.name}</span>
          <span class="meta">
            메시지 ${s.message_count || 0}개 |
            미분석 ${s.unanalyzed_count || 0}개 |
            마지막 동기화: ${s.last_synced_at || "없음"}
          </span>
        </div>`
    )
    .join("");
}

// ── Toast ──

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 3000);
}
