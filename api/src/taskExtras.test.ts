import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { app, pool } from "./app.js";

const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = (name: string) => `${name}-${run}@example.com`;

const owner = request.agent(app);
const admin = request.agent(app);
const member = request.agent(app);
const member2 = request.agent(app);
const outsider = request.agent(app);

const ids: Record<string, string> = {};
let projectId: string;

async function signup(agent: ReturnType<typeof request.agent>, name: string) {
  const res = await agent
    .post("/auth/signup")
    .send({ email: email(name), password: "password123", name })
    .expect(201);
  ids[name] = res.body.user.id;
}

beforeAll(async () => {
  for (const [agent, name] of [
    [owner, "owner"],
    [admin, "admin"],
    [member, "member"],
    [member2, "member2"],
    [outsider, "outsider"],
  ] as const) {
    await signup(agent, name);
  }

  const res = await owner.post("/projects").send({ name: "Team" }).expect(201);
  projectId = res.body.project.id;

  for (const name of ["admin", "member", "member2"]) {
    await owner
      .post(`/projects/${projectId}/members`)
      .send({ email: email(name) })
      .expect(201);
  }
  await owner
    .patch(`/projects/${projectId}/members/${ids.admin}`)
    .send({ role: "admin" })
    .expect(200);
});

afterAll(async () => {
  await pool.end();
});

const base = () => `/projects/${projectId}/tasks`;

async function makeTask(agent: ReturnType<typeof request.agent>) {
  const res = await agent.post(base()).send({ title: "T" }).expect(201);
  return res.body.task as { id: string };
}

describe("deleting tasks", () => {
  it("member cannot delete, even their own task (403)", async () => {
    const t = await makeTask(member);
    await member.delete(`${base()}/${t.id}`).expect(403);
  });

  it("outsider gets 404", async () => {
    const t = await makeTask(owner);
    await outsider.delete(`${base()}/${t.id}`).expect(404);
  });

  it("admin and owner can delete", async () => {
    const t1 = await makeTask(member);
    await admin.delete(`${base()}/${t1.id}`).expect(204);
    const t2 = await makeTask(member);
    await owner.delete(`${base()}/${t2.id}`).expect(204);
  });

  it("deleted task is gone (404 on comments)", async () => {
    const t = await makeTask(owner);
    await owner.delete(`${base()}/${t.id}`).expect(204);
    await owner.get(`${base()}/${t.id}/comments`).expect(404);
  });

  it("activity rows survive the delete with task_id set to NULL", async () => {
    const t = await makeTask(owner);
    await owner.delete(`${base()}/${t.id}`).expect(204);
    const { rows } = await pool.query(
      "SELECT action, task_id, details FROM activity_log WHERE project_id = $1 AND details->>'title' = 'T' AND action = 'task_deleted' AND task_id IS NULL",
      [projectId]
    );
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });

  it("a task id from another project gives 404", async () => {
    const other = await owner.post("/projects").send({ name: "Other" }).expect(201);
    const t = await makeTask(owner);
    await owner
      .delete(`/projects/${other.body.project.id}/tasks/${t.id}`)
      .expect(404);
  });
});

describe("comments", () => {
  it("any member can comment and list", async () => {
    const t = await makeTask(owner);
    for (const agent of [owner, admin, member]) {
      await agent.post(`${base()}/${t.id}/comments`).send({ body: "Hi" }).expect(201);
    }
    const res = await member.get(`${base()}/${t.id}/comments`).expect(200);
    expect(res.body.comments).toHaveLength(3);
    expect(res.body.comments[0].authorName).toBeTruthy();
  });

  it("outsider cannot comment or list (404)", async () => {
    const t = await makeTask(owner);
    await outsider.post(`${base()}/${t.id}/comments`).send({ body: "Hi" }).expect(404);
    await outsider.get(`${base()}/${t.id}/comments`).expect(404);
  });

  it("empty comment gives 400", async () => {
    const t = await makeTask(owner);
    await member.post(`${base()}/${t.id}/comments`).send({ body: "" }).expect(400);
  });

  it("member can delete their own comment", async () => {
    const t = await makeTask(owner);
    const c = await member.post(`${base()}/${t.id}/comments`).send({ body: "Mine" }).expect(201);
    await member.delete(`${base()}/${t.id}/comments/${c.body.comment.id}`).expect(204);
  });

  it("member cannot delete someone else's comment (403)", async () => {
    const t = await makeTask(owner);
    const c = await member.post(`${base()}/${t.id}/comments`).send({ body: "Mine" }).expect(201);
    await member2.delete(`${base()}/${t.id}/comments/${c.body.comment.id}`).expect(403);
  });

  it("admin and owner can delete anyone's comment", async () => {
    const t = await makeTask(owner);
    const c1 = await member.post(`${base()}/${t.id}/comments`).send({ body: "A" }).expect(201);
    const c2 = await member.post(`${base()}/${t.id}/comments`).send({ body: "B" }).expect(201);
    await admin.delete(`${base()}/${t.id}/comments/${c1.body.comment.id}`).expect(204);
    await owner.delete(`${base()}/${t.id}/comments/${c2.body.comment.id}`).expect(204);
  });

  it("comment id from another task gives 404", async () => {
    const t1 = await makeTask(owner);
    const t2 = await makeTask(owner);
    const c = await owner.post(`${base()}/${t1.id}/comments`).send({ body: "X" }).expect(201);
    await owner.delete(`${base()}/${t2.id}/comments/${c.body.comment.id}`).expect(404);
  });
});

describe("activity history", () => {
  it("shows created, status change and comment, newest first", async () => {
    const t = await makeTask(owner);
    await owner
      .patch(`${base()}/${t.id}`)
      .send({ version: 1, status: "in_progress" })
      .expect(200);
    await owner.post(`${base()}/${t.id}/comments`).send({ body: "Note" }).expect(201);

    const res = await member.get(`${base()}/${t.id}/activity`).expect(200);
    const actions = res.body.activity.map((a: { action: string }) => a.action);
    expect(actions).toEqual(["comment_added", "status_changed", "task_created"]);
    expect(res.body.activity[0].actorName).toBe("owner");
  });

  it("outsider gets 404", async () => {
    const t = await makeTask(owner);
    await outsider.get(`${base()}/${t.id}/activity`).expect(404);
  });
});