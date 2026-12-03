import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { app, pool } from "./app.js";
import { canTransition, type Status } from "./taskStatus.js";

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

async function makeTask(
  agent: ReturnType<typeof request.agent>,
  extra: Record<string, unknown> = {}
) {
  const res = await agent.post(base()).send({ title: "T", ...extra }).expect(201);
  return res.body.task as { id: string; version: number; status: string };
}

describe("state machine (unit)", () => {
  const all: Status[] = ["todo", "in_progress", "done"];
  const allowed = new Set(["todo>in_progress", "in_progress>todo", "in_progress>done", "done>in_progress"]);
  for (const from of all) {
    for (const to of all) {
      if (from === to) continue;
      const ok = allowed.has(`${from}>${to}`);
      it(`${from} -> ${to} is ${ok ? "allowed" : "forbidden"}`, () => {
        expect(canTransition(from, to)).toBe(ok);
      });
    }
  }
});

describe("status changes via the API", () => {
  it("todo -> in_progress -> done works and bumps version", async () => {
    const t = await makeTask(owner);
    const r1 = await owner
      .patch(`${base()}/${t.id}`)
      .send({ version: t.version, status: "in_progress" })
      .expect(200);
    expect(r1.body.task.status).toBe("in_progress");
    expect(r1.body.task.version).toBe(2);
    const r2 = await owner
      .patch(`${base()}/${t.id}`)
      .send({ version: 2, status: "done" })
      .expect(200);
    expect(r2.body.task.version).toBe(3);
  });

  it("todo -> done is rejected with 422 and changes nothing", async () => {
    const t = await makeTask(owner);
    const res = await owner
      .patch(`${base()}/${t.id}`)
      .send({ version: t.version, status: "done" })
      .expect(422);
    expect(res.body.error.code).toBe("invalid_transition");
    const check = await owner.get(base()).expect(200);
    const same = check.body.tasks.find((x: { id: string }) => x.id === t.id);
    expect(same.status).toBe("todo");
    expect(same.version).toBe(1);
  });
});

describe("optimistic locking", () => {
  it("a stale version gets 409 and does not overwrite", async () => {
    const t = await makeTask(owner);
    await owner.patch(`${base()}/${t.id}`).send({ version: 1, title: "First" }).expect(200);
    const res = await admin
      .patch(`${base()}/${t.id}`)
      .send({ version: 1, title: "Second" })
      .expect(409);
    expect(res.body.error.code).toBe("version_conflict");
    const list = await owner.get(base()).expect(200);
    const now = list.body.tasks.find((x: { id: string }) => x.id === t.id);
    expect(now.title).toBe("First");
  });

  it("two simultaneous edits with the same version: exactly one wins", async () => {
    const t = await makeTask(owner);
    const [a, b] = await Promise.all([
      owner.patch(`${base()}/${t.id}`).send({ version: 1, title: "From owner" }),
      admin.patch(`${base()}/${t.id}`).send({ version: 1, title: "From admin" }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const list = await owner.get(base()).expect(200);
    const now = list.body.tasks.find((x: { id: string }) => x.id === t.id);
    expect(now.version).toBe(2);
  });
});

describe("permissions on update", () => {
  it("member can edit and change status on a task they created", async () => {
    const t = await makeTask(member);
    await member
      .patch(`${base()}/${t.id}`)
      .send({ version: 1, title: "Mine", status: "in_progress" })
      .expect(200);
  });

  it("member can change status on a task assigned to them", async () => {
    const t = await makeTask(admin, { assigneeId: ids.member });
    await member
      .patch(`${base()}/${t.id}`)
      .send({ version: 1, status: "in_progress" })
      .expect(200);
  });

  it("member cannot edit or change status on someone else's task (403)", async () => {
    const t = await makeTask(owner);
    await member2.patch(`${base()}/${t.id}`).send({ version: 1, title: "Hack" }).expect(403);
    await member2
      .patch(`${base()}/${t.id}`)
      .send({ version: 1, status: "in_progress" })
      .expect(403);
  });

  it("member cannot assign, even on their own task (403)", async () => {
    const t = await makeTask(member);
    await member
      .patch(`${base()}/${t.id}`)
      .send({ version: 1, assigneeId: ids.member2 })
      .expect(403);
  });

  it("admin can assign, and assignee must be a member (422)", async () => {
    const t = await makeTask(owner);
    await admin
      .patch(`${base()}/${t.id}`)
      .send({ version: 1, assigneeId: ids.member })
      .expect(200);
    await admin
      .patch(`${base()}/${t.id}`)
      .send({ version: 2, assigneeId: ids.outsider })
      .expect(422);
  });

  it("outsider gets 404 using a real task id from another project", async () => {
    const t = await makeTask(owner);
    await outsider.patch(`${base()}/${t.id}`).send({ version: 1, title: "X" }).expect(404);
  });

  it("a task id from another project gives 404 even for a member of both", async () => {
    const other = await owner.post("/projects").send({ name: "Other" }).expect(201);
    const otherId = other.body.project.id;
    const t = await makeTask(owner);
    await owner
      .patch(`/projects/${otherId}/tasks/${t.id}`)
      .send({ version: 1, title: "Cross" })
      .expect(404);
  });

  it("logged-out caller gets 401", async () => {
    const t = await makeTask(owner);
    await request(app).patch(`${base()}/${t.id}`).send({ version: 1, title: "Anon" }).expect(401);
  });

  it("missing version gives 400", async () => {
    const t = await makeTask(owner);
    await owner.patch(`${base()}/${t.id}`).send({ title: "No version" }).expect(400);
  });
});

describe("activity log on update", () => {
  it("status change writes a status_changed row with from/to", async () => {
    const t = await makeTask(owner);
    await owner
      .patch(`${base()}/${t.id}`)
      .send({ version: 1, status: "in_progress" })
      .expect(200);
    const { rows } = await pool.query(
      "SELECT action, actor_id, details FROM activity_log WHERE task_id = $1 AND action = 'status_changed'",
      [t.id]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].actor_id).toBe(ids.owner);
    expect(rows[0].details).toEqual({ from: "todo", to: "in_progress" });
  });

  it("a rejected update (409) writes no activity row", async () => {
    const t = await makeTask(owner);
    await owner.patch(`${base()}/${t.id}`).send({ version: 1, title: "A" }).expect(200);
    await admin.patch(`${base()}/${t.id}`).send({ version: 1, title: "B" }).expect(409);
    const { rows } = await pool.query(
      "SELECT action FROM activity_log WHERE task_id = $1 AND action = 'task_updated'",
      [t.id]
    );
    expect(rows).toHaveLength(1);
  });
});