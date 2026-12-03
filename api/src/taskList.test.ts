import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { app, pool } from "./app.js";

const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = (name: string) => `${name}-${run}@example.com`;

const owner = request.agent(app);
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

const base = () => `/projects/${projectId}/tasks`;

beforeAll(async () => {
  await signup(owner, "owner");
  await signup(member, "member");
  await signup(outsider, "outsider");

  const res = await owner.post("/projects").send({ name: "List" }).expect(201);
  projectId = res.body.project.id;
  await owner
    .post(`/projects/${projectId}/members`)
    .send({ email: email("member") })
    .expect(201);

  // 12 tasks: alternate priority, every third one assigned to the member.
  for (let i = 0; i < 12; i++) {
    await owner
      .post(base())
      .send({
        title: `Task ${i}`,
        priority: i % 2 === 0 ? "high" : "low",
        ...(i % 3 === 0 ? { assigneeId: ids.member } : {}),
      })
      .expect(201);
  }
});

afterAll(async () => {
  await pool.end();
});

describe("list: pagination", () => {
  it("pages through all tasks with no duplicates and no gaps", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `${base()}?limit=5${cursor ? `&cursor=${cursor}` : ""}`;
      const res = await member.get(url).expect(200);
      seen.push(...res.body.tasks.map((t: { id: string }) => t.id));
      cursor = res.body.nextCursor;
      pages++;
    } while (cursor);

    expect(seen).toHaveLength(12);
    expect(new Set(seen).size).toBe(12);
    expect(pages).toBe(3);
  });

  it("returns newest first", async () => {
    const res = await owner.get(`${base()}?limit=100`).expect(200);
    const times = res.body.tasks.map((t: { createdAt: string }) => Date.parse(t.createdAt));
    const sorted = [...times].sort((a, b) => b - a);
    expect(times).toEqual(sorted);
  });

  it("last page has a null cursor", async () => {
    const res = await owner.get(`${base()}?limit=100`).expect(200);
    expect(res.body.nextCursor).toBeNull();
  });
});

describe("list: filters", () => {
  it("filters by priority", async () => {
    const res = await owner.get(`${base()}?priority=high&limit=100`).expect(200);
    expect(res.body.tasks).toHaveLength(6);
    expect(res.body.tasks.every((t: { priority: string }) => t.priority === "high")).toBe(true);
  });

  it("filters by assignee", async () => {
    const res = await owner.get(`${base()}?assigneeId=${ids.member}&limit=100`).expect(200);
    expect(res.body.tasks).toHaveLength(4);
  });

  it("combines filters", async () => {
    const res = await owner
      .get(`${base()}?priority=high&assigneeId=${ids.member}&limit=100`)
      .expect(200);
    expect(res.body.tasks.length).toBeGreaterThan(0);
    expect(res.body.tasks.length).toBeLessThan(4);
  });

  it("filters by status", async () => {
    const res = await owner.get(`${base()}?status=done&limit=100`).expect(200);
    expect(res.body.tasks).toHaveLength(0);
  });
});

describe("list: bad input and access", () => {
  it("rejects a bad status (400)", async () => {
    await owner.get(`${base()}?status=nope`).expect(400);
  });
  it("rejects limit above 100 (400)", async () => {
    await owner.get(`${base()}?limit=1000`).expect(400);
  });
  it("rejects a garbage cursor (400)", async () => {
    await owner.get(`${base()}?cursor=garbage`).expect(400);
  });
  it("outsider gets 404", async () => {
    await outsider.get(base()).expect(404);
  });
  it("logged-out caller gets 401", async () => {
    await request(app).get(base()).expect(401);
  });
});


describe("list: assignee names", () => {
  it("includes the assignee's name, or null when unassigned", async () => {
    const res = await owner.get(`${base()}?limit=100`).expect(200);
    const assigned = res.body.tasks.filter((t: { assigneeId: string | null }) => t.assigneeId);
    const unassigned = res.body.tasks.filter((t: { assigneeId: string | null }) => !t.assigneeId);
    expect(assigned).toHaveLength(4);
    expect(assigned.every((t: { assigneeName: string }) => t.assigneeName === "member")).toBe(true);
    expect(unassigned.every((t: { assigneeName: string | null }) => t.assigneeName === null)).toBe(true);
  });
});