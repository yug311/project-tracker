import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { app, pool } from "./app.js";

const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = (name: string) => `${name}-${run}@example.com`;

const owner = request.agent(app);
const admin = request.agent(app);
const member = request.agent(app);
const outsider = request.agent(app);

const ids: Record<string, string> = {};
let projectId: string;
let otherProjectId: string;

async function signup(agent: ReturnType<typeof request.agent>, name: string) {
  const res = await agent
    .post("/auth/signup")
    .send({ email: email(name), password: "password123", name })
    .expect(201);
  ids[name] = res.body.user.id;
}

beforeAll(async () => {
  await signup(owner, "owner");
  await signup(admin, "admin");
  await signup(member, "member");
  await signup(outsider, "outsider");

  const res = await owner.post("/projects").send({ name: "Team" }).expect(201);
  projectId = res.body.project.id;

  await owner.post(`/projects/${projectId}/members`).send({ email: email("admin") }).expect(201);
  await owner.post(`/projects/${projectId}/members`).send({ email: email("member") }).expect(201);
  await owner
    .patch(`/projects/${projectId}/members/${ids.admin}`)
    .send({ role: "admin" })
    .expect(200);

  // A separate project the outsider owns, for the "wrong project" test.
  const other = await outsider.post("/projects").send({ name: "Other" }).expect(201);
  otherProjectId = other.body.project.id;
});

afterAll(async () => {
  await pool.end();
});

const base = () => `/projects/${projectId}/tasks`;

describe("creating tasks", () => {
  it("owner, admin and member can create a task", async () => {
    for (const agent of [owner, admin, member]) {
      const res = await agent.post(base()).send({ title: "A task" }).expect(201);
      expect(res.body.task.status).toBe("todo");
      expect(res.body.task.priority).toBe("medium");
      expect(res.body.task.version).toBe(1);
    }
  });

  it("outsider cannot create a task (404)", async () => {
    await outsider.post(base()).send({ title: "Sneaky" }).expect(404);
  });

  it("logged-out caller gets 401", async () => {
    await request(app).post(base()).send({ title: "Anon" }).expect(401);
  });

  it("empty title gives 400", async () => {
    await owner.post(base()).send({ title: "" }).expect(400);
  });

  it("bad due date gives 400", async () => {
    await owner.post(base()).send({ title: "X", dueDate: "tomorrow" }).expect(400);
  });
});

describe("assigning on create", () => {
  it("admin can assign to a member", async () => {
    const res = await admin
      .post(base())
      .send({ title: "Assigned", assigneeId: ids.member })
      .expect(201);
    expect(res.body.task.assigneeId).toBe(ids.member);
  });

  it("member cannot assign (403)", async () => {
    await member
      .post(base())
      .send({ title: "Nope", assigneeId: ids.member })
      .expect(403);
  });

  it("assignee who is not in the project gives 422", async () => {
    await owner
      .post(base())
      .send({ title: "Bad assignee", assigneeId: ids.outsider })
      .expect(422);
  });
});

describe("listing tasks", () => {
  it("members can list tasks", async () => {
    for (const agent of [owner, admin, member]) {
      const res = await agent.get(base()).expect(200);
      expect(res.body.tasks.length).toBeGreaterThanOrEqual(4);
    }
  });

  it("outsider gets 404", async () => {
    await outsider.get(base()).expect(404);
  });

  it("outsider cannot reach the project's tasks through their own project", async () => {
    // Outsider is the owner of otherProjectId, but that gives no access to projectId.
    await outsider.get(`/projects/${otherProjectId}/tasks`).expect(200);
    await outsider.get(base()).expect(404);
  });
});

describe("activity log", () => {
  it("writes a task_created row in the same transaction as the task", async () => {
    const res = await owner.post(base()).send({ title: "Logged task" }).expect(201);
    const taskId = res.body.task.id;

    const { rows } = await pool.query(
      "SELECT action, actor_id, project_id FROM activity_log WHERE task_id = $1",
      [taskId]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe("task_created");
    expect(rows[0].actor_id).toBe(ids.owner);
    expect(rows[0].project_id).toBe(projectId);
  });

  it("a rejected task (bad assignee) leaves no activity row", async () => {
    const before = await pool.query(
      "SELECT count(*)::int AS n FROM activity_log WHERE project_id = $1",
      [projectId]
    );
    await owner
      .post(base())
      .send({ title: "Rejected", assigneeId: ids.outsider })
      .expect(422);
    const after = await pool.query(
      "SELECT count(*)::int AS n FROM activity_log WHERE project_id = $1",
      [projectId]
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });
});