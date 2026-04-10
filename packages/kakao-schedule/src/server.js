"use strict";

const path = require("node:path");
const Fastify = require("fastify");
const fastifyStatic = require("@fastify/static");
const db = require("./db");
const { analyzeMessages } = require("./analyze");

const PORT = parseInt(process.env.KAKAO_SCHEDULE_PORT || "4030", 10);
const HOST = process.env.KAKAO_SCHEDULE_HOST || "0.0.0.0";

const app = Fastify({ logger: true });

// ── Static files ──

app.register(fastifyStatic, {
  root: path.join(__dirname, "..", "public"),
  prefix: "/",
});

// ── Health ──

app.get("/api/health", async () => ({ status: "ok" }));

// ── Chat Rooms ──

app.get("/api/chat-rooms", async () => db.listChatRooms());

app.post("/api/chat-rooms", async (req, reply) => {
  const { name } = req.body || {};
  if (!name) return reply.status(400).send({ error: "name is required" });
  return db.createChatRoom(name);
});

app.delete("/api/chat-rooms/:id", async (req) => {
  db.deleteChatRoom(req.params.id);
  return { ok: true };
});

// ── Projects ──

app.get("/api/projects", async () => db.listProjects());

app.get("/api/projects/:id", async (req, reply) => {
  const project = db.getProject(req.params.id);
  if (!project) return reply.status(404).send({ error: "not found" });
  return project;
});

app.post("/api/projects", async (req, reply) => {
  const { name, chatRoomId, keywords } = req.body || {};
  if (!name || !chatRoomId)
    return reply.status(400).send({ error: "name and chatRoomId required" });
  return db.createProject(name, chatRoomId, keywords);
});

app.put("/api/projects/:id", async (req) => {
  const { name, keywords } = req.body || {};
  return db.updateProject(req.params.id, name, keywords);
});

app.delete("/api/projects/:id", async (req) => {
  db.deleteProject(req.params.id);
  return { ok: true };
});

// ── Work Types ──

app.get("/api/projects/:id/work-types", async (req) =>
  db.listWorkTypes(req.params.id)
);

app.post("/api/projects/:id/work-types", async (req, reply) => {
  const { name, color } = req.body || {};
  if (!name) return reply.status(400).send({ error: "name is required" });
  return db.createWorkType(req.params.id, name, color);
});

app.delete("/api/work-types/:id", async (req) => {
  db.deleteWorkType(req.params.id);
  return { ok: true };
});

// ── Work Locations ──

app.get("/api/projects/:id/locations", async (req) =>
  db.listWorkLocations(req.params.id)
);

app.post("/api/projects/:id/locations", async (req, reply) => {
  const { name } = req.body || {};
  if (!name) return reply.status(400).send({ error: "name is required" });
  return db.createWorkLocation(req.params.id, name);
});

app.delete("/api/locations/:id", async (req) => {
  db.deleteWorkLocation(req.params.id);
  return { ok: true };
});

// ── Messages Import ──

app.post("/api/messages/import", async (req, reply) => {
  const { chatRoomName, chatRoomId, messages } = req.body || {};

  let roomId = chatRoomId;
  if (!roomId && chatRoomName) {
    const room = db.createChatRoom(chatRoomName);
    roomId = room.id;
  }
  if (!roomId)
    return reply
      .status(400)
      .send({ error: "chatRoomId or chatRoomName required" });

  if (!Array.isArray(messages) || messages.length === 0)
    return reply.status(400).send({ error: "messages array required" });

  const imported = db.importMessages(roomId, messages);
  db.updateSyncState(
    roomId,
    new Date().toISOString(),
    messages[messages.length - 1].sent_at || new Date().toISOString()
  );

  return { imported, total: messages.length, chatRoomId: roomId };
});

// ── Analyze ──

app.post("/api/analyze/:chatRoomId", async (req) => {
  const result = await analyzeMessages(parseInt(req.params.chatRoomId, 10));
  return result;
});

// ── Sync Status ──

app.get("/api/sync-status", async () => db.getSyncStatusAll());

// ── Schedules ──

app.get("/api/schedules", async (req, reply) => {
  const { projectId, month } = req.query || {};
  if (!projectId || !month)
    return reply
      .status(400)
      .send({ error: "projectId and month (YYYY-MM) required" });
  return db.listSchedules(parseInt(projectId, 10), month);
});

app.post("/api/schedules", async (req, reply) => {
  const data = req.body || {};
  if (!data.project_id || !data.work_type_id || !data.worker_name || !data.work_date)
    return reply
      .status(400)
      .send({ error: "project_id, work_type_id, worker_name, work_date required" });
  return db.createSchedule(data);
});

app.put("/api/schedules/:id", async (req) => {
  return db.updateSchedule(parseInt(req.params.id, 10), req.body);
});

app.delete("/api/schedules/:id", async (req) => {
  db.deleteSchedule(parseInt(req.params.id, 10));
  return { ok: true };
});

app.put("/api/schedules/:id/confirm", async (req) => {
  db.confirmSchedule(parseInt(req.params.id, 10));
  return { ok: true };
});

// ── Start ──

async function start() {
  try {
    db.getDb(); // initialize DB
    await app.listen({ port: PORT, host: HOST });
    console.log(`kakao-schedule server listening on http://${HOST}:${PORT}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
