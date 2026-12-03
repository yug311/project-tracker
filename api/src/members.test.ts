import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { app, pool } from "./app.js";

const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = (name: string) => `${name}-${run}@example.com`;

const owner = request.agent(app);
const admin = request.agent(app);
const member = request.agent(app);
const outsider = request.agent(app);
const newbie = request.agent(app);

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
  await signup(owner, "owner");
  await signup(admin, "admin");
  await signup(member, "member");
  await signup(outsider, "outsider");
  await signup(newbie, "newbie");

  const res = await owner.post("/projects").send({ name: "Team" }).expect(201);
  projectId = res.body.project.id;

  await owner.post(`/projects/${projectId}/members`).send({ email: email("admin") }).expect(201);
  await owner.post(`/projects/${projectId}/members`).send({ email: email("member") }).expect(201);
  await owner
    .patch(`/projects/${projectId}/members/${ids.admin}`)
    .send({ role: "admin" })
    .expect(200);
});

afterAll(async () => {
  await pool.end();
});

const base = () => `/projects/${projectId}/members`;

describe("listing members", () => {
  it("owner, admin and member can list", async () => {
    for (const agent of [owner, admin, member]) {
      const res = await agent.get(base()).expect(200);
      expect(res.body.members.length).toBeGreaterThanOrEqual(3);
    }
  });
  it("outsider gets 404", async () => {
    await outsider.get(base()).expect(404);
  });
  it("logged-out caller gets 401", async () => {
    await request(app).get(base()).expect(401);
  });
});

describe("adding members", () => {
  it("member cannot add (403)", async () => {
    await member.post(base()).send({ email: email("outsider") }).expect(403);
  });
  it("outsider cannot add (404)", async () => {
    await outsider.post(base()).send({ email: email("outsider") }).expect(404);
  });
  it("admin can add", async () => {
    await admin.post(base()).send({ email: email("newbie") }).expect(201);
  });
  it("adding the same user twice gives 409", async () => {
    await admin.post(base()).send({ email: email("newbie") }).expect(409);
  });
  it("unknown email gives 404", async () => {
    await owner.post(base()).send({ email: "nobody-here@example.com" }).expect(404);
  });
  it("invalid email gives 400", async () => {
    await owner.post(base()).send({ email: "not-an-email" }).expect(400);
  });
});

describe("changing roles", () => {
  it("admin cannot change roles (403)", async () => {
    await admin.patch(`${base()}/${ids.member}`).send({ role: "admin" }).expect(403);
  });
  it("member cannot change roles (403)", async () => {
    await member.patch(`${base()}/${ids.member}`).send({ role: "admin" }).expect(403);
  });
  it("outsider gets 404", async () => {
    await outsider.patch(`${base()}/${ids.member}`).send({ role: "admin" }).expect(404);
  });
  it("owner cannot set role to owner (400)", async () => {
    await owner.patch(`${base()}/${ids.member}`).send({ role: "owner" }).expect(400);
  });
  it("owner's own role cannot be changed (400)", async () => {
    await owner.patch(`${base()}/${ids.owner}`).send({ role: "member" }).expect(400);
  });
  it("owner can change a role", async () => {
    await owner.patch(`${base()}/${ids.newbie}`).send({ role: "admin" }).expect(200);
    await owner.patch(`${base()}/${ids.newbie}`).send({ role: "member" }).expect(200);
  });
});

describe("removing members", () => {
  it("member cannot remove (403)", async () => {
    await member.delete(`${base()}/${ids.newbie}`).expect(403);
  });
  it("outsider gets 404", async () => {
    await outsider.delete(`${base()}/${ids.newbie}`).expect(404);
  });
  it("nobody can remove the owner (400)", async () => {
    await owner.delete(`${base()}/${ids.owner}`).expect(400);
    await admin.delete(`${base()}/${ids.owner}`).expect(400);
  });
  it("admin cannot remove another admin (403)", async () => {
    await owner.patch(`${base()}/${ids.newbie}`).send({ role: "admin" }).expect(200);
    await admin.delete(`${base()}/${ids.newbie}`).expect(403);
    await owner.patch(`${base()}/${ids.newbie}`).send({ role: "member" }).expect(200);
  });
  it("admin can remove a plain member", async () => {
    await admin.delete(`${base()}/${ids.newbie}`).expect(204);
  });
  it("removed user loses access (404)", async () => {
    await newbie.get(base()).expect(404);
  });
  it("owner can remove an admin", async () => {
    await owner.delete(`${base()}/${ids.admin}`).expect(204);
  });
});