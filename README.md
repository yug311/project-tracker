# Project Tracker

A simplified Jira: projects with per-project roles, tasks with a status state machine, comments, and an activity log. Built to show product engineering: authorization, API design, concurrency handling, and query performance.

**Live demo:** https://project-tracker-ur0t.onrender.com
Log in with the prefilled demo account (`alice@demo.example.com`). The API runs on a free tier and sleeps when idle, so the first load can take about a minute.

![Task table](docs/task-table.png)

## Stack

React + TypeScript (Vite) · Node + Express + TypeScript · PostgreSQL · Drizzle ORM · Zod · Vitest + Supertest · Playwright · Docker · GitHub Actions · Render + Neon

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|"/*"| S[Static site: React]
  B -->|"/api/* (rewrite)"| A[Express API]
  A --> D[(Postgres)]
```

The frontend and API are separate deployments. The static host forwards `/api/*` to the API, so the browser sees one origin and the session cookie stays same-site.

## What's interesting

- **Authorization.** Roles (owner, admin, member) are per project. One central function, `can(role, action, user, resource)`, makes every decision. Non-members get 404, not 403, so outsiders can't tell whether a project exists.
- **Status state machine.** Allowed moves are enforced on the server (illegal moves return 422), not just hidden in the UI.
- **Optimistic locking.** Every update sends the `version` it last saw. The `UPDATE ... WHERE version = ?` matches only if nobody saved first, otherwise 409. A test fires two simultaneous edits and asserts exactly one wins.
- **Activity log.** Written in the same transaction as each change, so the two can't drift apart.
- **One owner per project** is enforced by a partial unique index in the database, not only by app code.
- **Query performance.** Keyset pagination with a composite index on 100,000 seeded tasks (see below).

## Tests and CI

- 140 API tests run against a real Postgres, including a role-by-action permission matrix, cross-project ID attacks, and simultaneous-edit and signup races.
- A Playwright test clicks through the real UI: log in, create a task, change status, comment.
- GitHub Actions runs lint, type-check, migrations on an empty database, API tests, the frontend build, and the E2E test on every push.

## Performance

Measured with `EXPLAIN ANALYZE`, single runs on a laptop, 100,000 tasks in one project:

| Query | Before | After |
|---|---|---|
| First page (filter by status, newest first) | 10.75 ms | 0.24 ms |
| Deep page via keyset cursor | 17.2 ms | 0.36 ms |

Details, including what went wrong along the way, are in [PERFORMANCE.md](PERFORMANCE.md).

## Design

[DESIGN.md](DESIGN.md) holds the data model, permissions table, status rules, and concurrency plan. [docs/ADR.md](docs/ADR.md) explains the main decisions (sessions vs JWT, 404 vs 403, optimistic locking, deployment shape).

## Run locally

```
docker compose up -d                 # Postgres on port 5433
cd api && cp .env.example .env       # then set DATABASE_URL (see below)
npm ci && npx drizzle-kit migrate
npm run seed:demo && npm run dev     # API on :3000
cd ../web && npm ci && npm run dev   # UI on :5173
```

`DATABASE_URL=postgres://tracker:tracker@localhost:5433/tracker`

Demo logins: `alice`, `bob`, `carol`, `dave` at `@demo.example.com`, password `demo-password-123`.