import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { app, pool } from "./app.js";

const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const owner = request.agent(app);
let projectId: string;

beforeAll(async () => {
  const s = await owner
    .post("/auth/signup")
    .send({ email: `cursor-${run}@example.com`, password: "password123", name: "Cursor" })
    .expect(201);
  const ownerId = s.body.user.id;

  const p = await owner.post("/projects").send({ name: "Cursor" }).expect(201);
  projectId = p.body.project.id;

  // Same millisecond, different microseconds: .000100 ... .000500
  for (let i = 1; i <= 5; i++) {
    await pool.query(
      `INSERT INTO tasks (project_id, title, created_by, created_at)
       VALUES ($1, $2, $3, $4::timestamptz)`,
      [projectId, `T${i}`, ownerId, `2026-01-01T00:00:00.000${i}00Z`]
    );
  }
});

afterAll(async () => {
  await pool.end();
});

describe("cursor keeps microsecond precision", () => {
  it("pages through tasks created in the same millisecond with no skips", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const url: string = `/projects/${projectId}/tasks?limit=2${cursor ? `&cursor=${cursor}` : ""}`;
      const res = await owner.get(url).expect(200);
      seen.push(...res.body.tasks.map((t: { title: string }) => t.title));
      cursor = res.body.nextCursor;
    } while (cursor);

    expect(seen).toEqual(["T5", "T4", "T3", "T2", "T1"]);
  });
});