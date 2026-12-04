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
    [outsider, "outsider"],
  ] as const) {
    await signup(agent, name);
  }
  const res = await owner.post("/projects").send({ name: "Edit me" }).expect(201);
  projectId = res.body.project.id;
  for (const name of ["admin", "member"]) {
    await owner.post(`/projects/${projectId}/members`).send({ email: email(name) }).expect(201);
  }
  await owner
    .patch(`/projects/${projectId}/members/${ids.admin}`)
    .send({ role: "admin" })
    .expect(200);
});

afterAll(async () => {
  await pool.end();
});

describe("editing a project", () => {
  it("owner and admin can edit", async () => {
    await owner.patch(`/projects/${projectId}`).send({ name: "By owner" }).expect(200);
    const res = await admin.patch(`/projects/${projectId}`).send({ description: "By admin" }).expect(200);
    expect(res.body.project.name).toBe("By owner");
    expect(res.body.project.description).toBe("By admin");
  });
  it("member cannot edit (403)", async () => {
    await member.patch(`/projects/${projectId}`).send({ name: "Nope" }).expect(403);
  });
  it("outsider gets 404", async () => {
    await outsider.patch(`/projects/${projectId}`).send({ name: "Nope" }).expect(404);
  });
  it("empty body gives 400", async () => {
    await owner.patch(`/projects/${projectId}`).send({}).expect(400);
  });
});

describe("deleting a project", () => {
  it("admin and member cannot delete (403)", async () => {
    await admin.delete(`/projects/${projectId}`).expect(403);
    await member.delete(`/projects/${projectId}`).expect(403);
  });
  it("outsider gets 404", async () => {
    await outsider.delete(`/projects/${projectId}`).expect(404);
  });
  it("owner can delete, and everything cascades", async () => {
    const t = await owner.post(`/projects/${projectId}/tasks`).send({ title: "Doomed" }).expect(201);
    await owner
      .post(`/projects/${projectId}/tasks/${t.body.task.id}/comments`)
      .send({ body: "bye" })
      .expect(201);

    await owner.delete(`/projects/${projectId}`).expect(204);

    for (const table of ["tasks", "project_members", "activity_log"]) {
      const { rows } = await pool.query(
        `SELECT count(*)::int AS n FROM ${table} WHERE project_id = $1`,
        [projectId]
      );
      expect(rows[0].n).toBe(0);
    }
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM comments WHERE task_id = $1", [
      t.body.task.id,
    ]);
    expect(rows[0].n).toBe(0);
    await owner.get(`/projects/${projectId}`).expect(404);
  });
});