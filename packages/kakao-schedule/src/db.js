"use strict";

const Database = require("better-sqlite3");
const path = require("node:path");
const fs = require("node:fs");

const DB_PATH =
  process.env.KAKAO_SCHEDULE_DB_PATH ||
  path.join(__dirname, "..", "data", "kakao-schedule.db");

let _db;

function getDb() {
  if (_db) return _db;

  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  _db = new Database(DB_PATH);
  _db.pragma("journal_mode = WAL");
  _db.pragma("foreign_keys = ON");
  migrate(_db);
  return _db;
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      chat_room_id INTEGER NOT NULL REFERENCES chat_rooms(id),
      keywords TEXT DEFAULT '[]',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS work_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      color TEXT DEFAULT '#3B82F6',
      UNIQUE(project_id, name)
    );

    CREATE TABLE IF NOT EXISTS work_locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      UNIQUE(project_id, name)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_room_id INTEGER NOT NULL REFERENCES chat_rooms(id),
      sender TEXT NOT NULL,
      content TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      kakaocli_id TEXT UNIQUE,
      analyzed INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      work_type_id INTEGER NOT NULL REFERENCES work_types(id),
      worker_name TEXT NOT NULL,
      work_date TEXT NOT NULL,
      duration TEXT NOT NULL DEFAULT 'full',
      start_time TEXT,
      end_time TEXT,
      work_location_id INTEGER REFERENCES work_locations(id),
      location_detail TEXT,
      note TEXT,
      source_message_id INTEGER REFERENCES messages(id),
      confirmed INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(project_id, worker_name, work_date, work_type_id)
    );

    CREATE TABLE IF NOT EXISTS sync_state (
      chat_room_id INTEGER PRIMARY KEY REFERENCES chat_rooms(id),
      last_synced_at TEXT,
      last_message_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_messages_chat_room ON messages(chat_room_id);
    CREATE INDEX IF NOT EXISTS idx_messages_analyzed ON messages(analyzed);
    CREATE INDEX IF NOT EXISTS idx_schedules_project_date ON schedules(project_id, work_date);
  `);
}

// ── Chat Rooms ──

function listChatRooms() {
  return getDb().prepare("SELECT * FROM chat_rooms ORDER BY id").all();
}

function createChatRoom(name) {
  const stmt = getDb().prepare(
    "INSERT INTO chat_rooms (name) VALUES (?) ON CONFLICT(name) DO NOTHING"
  );
  const info = stmt.run(name);
  if (info.changes === 0) {
    return getDb()
      .prepare("SELECT * FROM chat_rooms WHERE name = ?")
      .get(name);
  }
  return getDb()
    .prepare("SELECT * FROM chat_rooms WHERE id = ?")
    .get(info.lastInsertRowid);
}

function deleteChatRoom(id) {
  getDb().prepare("DELETE FROM chat_rooms WHERE id = ?").run(id);
}

// ── Projects ──

function listProjects() {
  return getDb()
    .prepare(
      `SELECT p.*, cr.name AS chat_room_name
       FROM projects p
       JOIN chat_rooms cr ON cr.id = p.chat_room_id
       ORDER BY p.id`
    )
    .all();
}

function getProject(id) {
  return getDb()
    .prepare(
      `SELECT p.*, cr.name AS chat_room_name
       FROM projects p
       JOIN chat_rooms cr ON cr.id = p.chat_room_id
       WHERE p.id = ?`
    )
    .get(id);
}

function createProject(name, chatRoomId, keywords) {
  const stmt = getDb().prepare(
    "INSERT INTO projects (name, chat_room_id, keywords) VALUES (?, ?, ?)"
  );
  const info = stmt.run(name, chatRoomId, JSON.stringify(keywords || []));
  return getDb()
    .prepare("SELECT * FROM projects WHERE id = ?")
    .get(info.lastInsertRowid);
}

function updateProject(id, name, keywords) {
  getDb()
    .prepare("UPDATE projects SET name = ?, keywords = ? WHERE id = ?")
    .run(name, JSON.stringify(keywords || []), id);
  return getDb().prepare("SELECT * FROM projects WHERE id = ?").get(id);
}

function deleteProject(id) {
  getDb().prepare("DELETE FROM projects WHERE id = ?").run(id);
}

// ── Work Types ──

function listWorkTypes(projectId) {
  return getDb()
    .prepare("SELECT * FROM work_types WHERE project_id = ? ORDER BY id")
    .all(projectId);
}

function createWorkType(projectId, name, color) {
  const stmt = getDb().prepare(
    "INSERT INTO work_types (project_id, name, color) VALUES (?, ?, ?)"
  );
  const info = stmt.run(projectId, name, color || "#3B82F6");
  return getDb()
    .prepare("SELECT * FROM work_types WHERE id = ?")
    .get(info.lastInsertRowid);
}

function deleteWorkType(id) {
  getDb().prepare("DELETE FROM work_types WHERE id = ?").run(id);
}

// ── Work Locations ──

function listWorkLocations(projectId) {
  return getDb()
    .prepare("SELECT * FROM work_locations WHERE project_id = ? ORDER BY id")
    .all(projectId);
}

function createWorkLocation(projectId, name) {
  const stmt = getDb().prepare(
    "INSERT INTO work_locations (project_id, name) VALUES (?, ?) ON CONFLICT(project_id, name) DO NOTHING"
  );
  const info = stmt.run(projectId, name);
  if (info.changes === 0) {
    return getDb()
      .prepare(
        "SELECT * FROM work_locations WHERE project_id = ? AND name = ?"
      )
      .get(projectId, name);
  }
  return getDb()
    .prepare("SELECT * FROM work_locations WHERE id = ?")
    .get(info.lastInsertRowid);
}

function deleteWorkLocation(id) {
  getDb().prepare("DELETE FROM work_locations WHERE id = ?").run(id);
}

// ── Messages ──

function importMessages(chatRoomId, messages) {
  const insert = getDb().prepare(`
    INSERT INTO messages (chat_room_id, sender, content, sent_at, kakaocli_id)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(kakaocli_id) DO NOTHING
  `);

  const tx = getDb().transaction((msgs) => {
    let imported = 0;
    for (const m of msgs) {
      const id =
        m.kakaocli_id || m.id || `${m.sender}_${m.sent_at}_${m.content.slice(0, 50)}`;
      const info = insert.run(chatRoomId, m.sender, m.content, m.sent_at, id);
      if (info.changes > 0) imported++;
    }
    return imported;
  });

  return tx(messages);
}

function getUnanalyzedMessages(chatRoomId, limit) {
  return getDb()
    .prepare(
      `SELECT * FROM messages
       WHERE chat_room_id = ? AND analyzed = 0
       ORDER BY sent_at ASC
       LIMIT ?`
    )
    .all(chatRoomId, limit || 50);
}

function markMessagesAnalyzed(ids) {
  const placeholders = ids.map(() => "?").join(",");
  getDb()
    .prepare(
      `UPDATE messages SET analyzed = 1 WHERE id IN (${placeholders})`
    )
    .run(...ids);
}

function getMessageStats(chatRoomId) {
  return getDb()
    .prepare(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN analyzed = 0 THEN 1 ELSE 0 END) AS unanalyzed,
        SUM(CASE WHEN analyzed = 1 THEN 1 ELSE 0 END) AS analyzed
       FROM messages WHERE chat_room_id = ?`
    )
    .get(chatRoomId);
}

// ── Schedules ──

function listSchedules(projectId, month) {
  const startDate = `${month}-01`;
  const y = parseInt(month.split("-")[0], 10);
  const m = parseInt(month.split("-")[1], 10);
  const endDate =
    m === 12
      ? `${y + 1}-01-01`
      : `${y}-${String(m + 1).padStart(2, "0")}-01`;

  return getDb()
    .prepare(
      `SELECT s.*, wt.name AS work_type_name, wt.color AS work_type_color,
              wl.name AS location_name
       FROM schedules s
       JOIN work_types wt ON wt.id = s.work_type_id
       LEFT JOIN work_locations wl ON wl.id = s.work_location_id
       WHERE s.project_id = ? AND s.work_date >= ? AND s.work_date < ?
       ORDER BY s.work_date, s.worker_name`
    )
    .all(projectId, startDate, endDate);
}

function createSchedule(data) {
  const stmt = getDb().prepare(`
    INSERT INTO schedules
      (project_id, work_type_id, worker_name, work_date, duration,
       start_time, end_time, work_location_id, location_detail, note,
       source_message_id, confirmed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(project_id, worker_name, work_date, work_type_id)
    DO UPDATE SET
      duration = excluded.duration,
      start_time = excluded.start_time,
      end_time = excluded.end_time,
      work_location_id = excluded.work_location_id,
      location_detail = excluded.location_detail,
      note = excluded.note,
      source_message_id = excluded.source_message_id
  `);
  const info = stmt.run(
    data.project_id,
    data.work_type_id,
    data.worker_name,
    data.work_date,
    data.duration || "full",
    data.start_time || null,
    data.end_time || null,
    data.work_location_id || null,
    data.location_detail || null,
    data.note || null,
    data.source_message_id || null,
    data.confirmed || 0
  );
  return getDb()
    .prepare("SELECT * FROM schedules WHERE id = ?")
    .get(info.lastInsertRowid);
}

function updateSchedule(id, data) {
  getDb()
    .prepare(
      `UPDATE schedules SET
        work_type_id = ?, worker_name = ?, work_date = ?, duration = ?,
        start_time = ?, end_time = ?, work_location_id = ?,
        location_detail = ?, note = ?, confirmed = ?
       WHERE id = ?`
    )
    .run(
      data.work_type_id,
      data.worker_name,
      data.work_date,
      data.duration || "full",
      data.start_time || null,
      data.end_time || null,
      data.work_location_id || null,
      data.location_detail || null,
      data.note || null,
      data.confirmed || 0,
      id
    );
  return getDb().prepare("SELECT * FROM schedules WHERE id = ?").get(id);
}

function deleteSchedule(id) {
  getDb().prepare("DELETE FROM schedules WHERE id = ?").run(id);
}

function confirmSchedule(id) {
  getDb()
    .prepare("UPDATE schedules SET confirmed = 1 WHERE id = ?")
    .run(id);
}

// ── Sync State ──

function getSyncState(chatRoomId) {
  return getDb()
    .prepare("SELECT * FROM sync_state WHERE chat_room_id = ?")
    .get(chatRoomId);
}

function updateSyncState(chatRoomId, lastSyncedAt, lastMessageAt) {
  getDb()
    .prepare(
      `INSERT INTO sync_state (chat_room_id, last_synced_at, last_message_at)
       VALUES (?, ?, ?)
       ON CONFLICT(chat_room_id) DO UPDATE SET
         last_synced_at = excluded.last_synced_at,
         last_message_at = excluded.last_message_at`
    )
    .run(chatRoomId, lastSyncedAt, lastMessageAt);
}

function getSyncStatusAll() {
  return getDb()
    .prepare(
      `SELECT cr.id, cr.name, ss.last_synced_at, ss.last_message_at,
              (SELECT COUNT(*) FROM messages WHERE chat_room_id = cr.id) AS message_count,
              (SELECT COUNT(*) FROM messages WHERE chat_room_id = cr.id AND analyzed = 0) AS unanalyzed_count
       FROM chat_rooms cr
       LEFT JOIN sync_state ss ON ss.chat_room_id = cr.id
       ORDER BY cr.id`
    )
    .all();
}

function close() {
  if (_db) {
    _db.close();
    _db = null;
  }
}

module.exports = {
  getDb,
  listChatRooms,
  createChatRoom,
  deleteChatRoom,
  listProjects,
  getProject,
  createProject,
  updateProject,
  deleteProject,
  listWorkTypes,
  createWorkType,
  deleteWorkType,
  listWorkLocations,
  createWorkLocation,
  deleteWorkLocation,
  importMessages,
  getUnanalyzedMessages,
  markMessagesAnalyzed,
  getMessageStats,
  listSchedules,
  createSchedule,
  updateSchedule,
  deleteSchedule,
  confirmSchedule,
  getSyncState,
  updateSyncState,
  getSyncStatusAll,
  close,
};
