import { describe, it, expect, afterAll } from "vitest";
import request from "supertest";
import { app, pool } from "./app.js";

const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

afterAll(async () => {
  await pool.end();
});

describe("signup race", () => {
  it("two simultaneous signups with the same email: one 201, one 409", async () => {
    const body = { email: `race-${run}@example.com`, password: "password123", name: "Race" };
    const [a, b] = await Promise.all([
      request(app).post("/auth/signup").send(body),
      request(app).post("/auth/signup").send(body),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
  });
});