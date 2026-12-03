import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { app, pool } from "./app.js";

const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const aliceEmail = `alice-${run}@example.com`;
const bobEmail = `bob-${run}@example.com`;

// agent() keeps cookies between requests, like a browser would.
const alice = request.agent(app);
const bob = request.agent(app);

let projectId: string;

beforeAll(async () => {
  await alice
    .post("/auth/signup")
    .send({ email: aliceEmail, password: "password123", name: "Alice" })
    .expect(201);
  await bob
    .post("/auth/signup")
    .send({ email: bobEmail, password: "password123", name: "Bob" })
    .expect(201);

  const res = await alice
    .post("/projects")
    .send({ name: "Alice's project" })
    .expect(201);
  projectId = res.body.project.id;
});

afterAll(async () => {
  await pool.end();
});

describe("GET /projects/:projectId", () => {
  it("owner can view their project", async () => {
    const res = await alice.get(`/projects/${projectId}`).expect(200);
    expect(res.body.role).toBe("owner");
  });

  it("non-member gets 404, not 403", async () => {
    const res = await bob.get(`/projects/${projectId}`).expect(404);
    expect(res.body.error.code).toBe("not_found");
  });

  it("non-member gets the same 404 as a project that doesn't exist", async () => {
    const fake = await bob
      .get("/projects/00000000-0000-0000-0000-000000000000")
      .expect(404);
    const real = await bob.get(`/projects/${projectId}`).expect(404);
    expect(real.body).toEqual(fake.body);
  });

  it("malformed id gets 404", async () => {
    await alice.get("/projects/not-a-uuid").expect(404);
  });

  it("logged-out caller gets 401", async () => {
    await request(app).get(`/projects/${projectId}`).expect(401);
  });
});

describe("GET /projects (list)", () => {
  it("does not show other users' projects", async () => {
    const res = await bob.get("/projects").expect(200);
    const ids = res.body.projects.map((p: { id: string }) => p.id);
    expect(ids).not.toContain(projectId);
  });
});