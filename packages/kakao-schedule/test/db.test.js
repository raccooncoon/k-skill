"use strict";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");

// Use a temporary DB for testing
const TEST_DB = path.join(__dirname, "..", "data", "test-kakao-schedule.db");
process.env.KAKAO_SCHEDULE_DB_PATH = TEST_DB;

const db = require("../src/db");

describe("kakao-schedule db", () => {
  before(() => {
    // Ensure clean state
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    db.getDb(); // init
  });

  after(() => {
    db.close();
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
  });

  it("creates and lists chat rooms", () => {
    const room = db.createChatRoom("테스트방");
    assert.ok(room.id);
    assert.equal(room.name, "테스트방");

    const rooms = db.listChatRooms();
    assert.ok(rooms.length >= 1);
    assert.ok(rooms.some((r) => r.name === "테스트방"));
  });

  it("prevents duplicate chat rooms", () => {
    const r1 = db.createChatRoom("중복방");
    const r2 = db.createChatRoom("중복방");
    assert.equal(r1.id, r2.id);
  });

  it("creates projects with keywords", () => {
    const room = db.createChatRoom("프로젝트방");
    const proj = db.createProject("프로젝트A", room.id, ["키워드1", "키워드2"]);
    assert.ok(proj.id);
    assert.equal(proj.name, "프로젝트A");
    assert.equal(JSON.parse(proj.keywords).length, 2);
  });

  it("creates work types for a project", () => {
    const room = db.createChatRoom("유형방");
    const proj = db.createProject("유형프로젝트", room.id, []);
    const wt = db.createWorkType(proj.id, "휴일근무", "#EF4444");
    assert.ok(wt.id);
    assert.equal(wt.name, "휴일근무");
    assert.equal(wt.color, "#EF4444");

    const types = db.listWorkTypes(proj.id);
    assert.equal(types.length, 1);
  });

  it("creates work locations", () => {
    const room = db.createChatRoom("장소방");
    const proj = db.createProject("장소프로젝트", room.id, []);
    const loc = db.createWorkLocation(proj.id, "본사");
    assert.ok(loc.id);
    assert.equal(loc.name, "본사");

    const locs = db.listWorkLocations(proj.id);
    assert.equal(locs.length, 1);
  });

  it("imports messages with dedup", () => {
    const room = db.createChatRoom("메시지방");
    const messages = [
      { sender: "홍길동", content: "내일 휴일근무합니다", sent_at: "2026-04-10 09:00:00", id: "msg_1" },
      { sender: "김영희", content: "저도요", sent_at: "2026-04-10 09:01:00", id: "msg_2" },
    ];

    const imported1 = db.importMessages(room.id, messages);
    assert.equal(imported1, 2);

    // Re-import same messages — should be 0
    const imported2 = db.importMessages(room.id, messages);
    assert.equal(imported2, 0);
  });

  it("retrieves unanalyzed messages", () => {
    const room = db.createChatRoom("분석방");
    db.importMessages(room.id, [
      { sender: "A", content: "test1", sent_at: "2026-04-10 10:00:00", id: "a1" },
      { sender: "B", content: "test2", sent_at: "2026-04-10 10:01:00", id: "a2" },
    ]);

    const unanalyzed = db.getUnanalyzedMessages(room.id, 10);
    assert.ok(unanalyzed.length >= 2);
  });

  it("marks messages as analyzed", () => {
    const room = db.createChatRoom("마킹방");
    db.importMessages(room.id, [
      { sender: "C", content: "test3", sent_at: "2026-04-10 11:00:00", id: "c1" },
    ]);
    const msgs = db.getUnanalyzedMessages(room.id, 10);
    assert.ok(msgs.length >= 1);

    db.markMessagesAnalyzed(msgs.map((m) => m.id));
    const after = db.getUnanalyzedMessages(room.id, 10);
    assert.equal(after.length, 0);
  });

  it("creates and lists schedules by month", () => {
    const room = db.createChatRoom("일정방");
    const proj = db.createProject("일정프로젝트", room.id, []);
    const wt = db.createWorkType(proj.id, "야간근무", "#3B82F6");

    db.createSchedule({
      project_id: proj.id,
      work_type_id: wt.id,
      worker_name: "홍길동",
      work_date: "2026-04-15",
      duration: "full",
      start_time: "22:00",
      end_time: "06:00",
      confirmed: 0,
    });

    db.createSchedule({
      project_id: proj.id,
      work_type_id: wt.id,
      worker_name: "김영희",
      work_date: "2026-04-15",
      duration: "am",
      confirmed: 1,
    });

    const april = db.listSchedules(proj.id, "2026-04");
    assert.equal(april.length, 2);
    assert.equal(april[0].work_type_name, "야간근무");

    const march = db.listSchedules(proj.id, "2026-03");
    assert.equal(march.length, 0);
  });

  it("confirms a schedule", () => {
    const room = db.createChatRoom("확인방");
    const proj = db.createProject("확인프로젝트", room.id, []);
    const wt = db.createWorkType(proj.id, "당직", "#22C55E");
    const s = db.createSchedule({
      project_id: proj.id,
      work_type_id: wt.id,
      worker_name: "박철수",
      work_date: "2026-04-20",
      duration: "full",
      confirmed: 0,
    });

    db.confirmSchedule(s.id);
    const updated = db.listSchedules(proj.id, "2026-04");
    const found = updated.find((x) => x.worker_name === "박철수");
    assert.equal(found.confirmed, 1);
  });

  it("updates sync state", () => {
    const room = db.createChatRoom("동기화방");
    db.updateSyncState(room.id, "2026-04-10T12:00:00Z", "2026-04-10T11:59:00Z");
    const state = db.getSyncState(room.id);
    assert.ok(state);
    assert.equal(state.last_synced_at, "2026-04-10T12:00:00Z");
  });

  it("gets sync status for all rooms", () => {
    const status = db.getSyncStatusAll();
    assert.ok(Array.isArray(status));
    assert.ok(status.length > 0);
  });
});
