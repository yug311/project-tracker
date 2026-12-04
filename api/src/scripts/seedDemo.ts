import "dotenv/config";
import pg from "pg";
import argon2 from "argon2";

const PASSWORD = "demo-password-123";
const DOMAIN = "@demo.example.com";

const people = [
  { key: "alice", name: "Alice Owner" },
  { key: "bob", name: "Bob Admin" },
  { key: "carol", name: "Carol Member" },
  { key: "dave", name: "Dave Member" },
];

const titles = [
  "Set up project repository", "Design homepage wireframes", "Write API documentation",
  "Fix login redirect bug", "Add dark mode", "Review pricing page copy",
  "Set up error monitoring", "Optimize image loading", "Write onboarding email",
  "Audit accessibility", "Migrate old blog posts", "Add search to docs",
  "Create style guide", "Fix mobile menu overlap", "Plan Q1 roadmap",
  "Set up staging environment", "Add analytics events", "Update privacy policy",
  "Refactor settings page", "Test checkout flow", "Add CSV export",
  "Fix timezone display", "Write release notes", "Customer interview summary",
];

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

async function main() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Clear previous demo data (deleting projects cascades to tasks, comments, members, activity).
    await client.query(
      `DELETE FROM projects WHERE created_by IN (SELECT id FROM users WHERE email LIKE $1)`,
      [`%${DOMAIN}`]
    );
    await client.query(`DELETE FROM users WHERE email LIKE $1`, [`%${DOMAIN}`]);

    const hash = await argon2.hash(PASSWORD);
    const ids: Record<string, string> = {};
    for (const p of people) {
      const { rows } = await client.query(
        `INSERT INTO users (email, password_hash, name) VALUES ($1, $2, $3) RETURNING id`,
        [`${p.key}${DOMAIN}`, hash, p.name]
      );
      ids[p.key] = rows[0].id;
    }

    const { rows: proj } = await client.query(
      `INSERT INTO projects (name, description, created_by) VALUES ($1, $2, $3) RETURNING id`,
      ["Website Redesign", "Demo project: relaunching the company website", ids.alice]
    );
    const projectId: string = proj[0].id;

    const roles: Record<string, string> = { alice: "owner", bob: "admin", carol: "member", dave: "member" };
    for (const p of people) {
      await client.query(
        `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, $3)`,
        [projectId, ids[p.key], roles[p.key]]
      );
    }

    const statuses = ["todo", "in_progress", "done"] as const;
    const priorities = ["low", "medium", "high"] as const;
    const creators = ["alice", "bob", "carol"];
    const assignees = ["alice", "bob", "carol", "dave"];

    for (let i = 0; i < titles.length; i++) {
      const status = statuses[(i * 7) % 3];
      const priority = priorities[(i * 5) % 3];
      const creator = ids[creators[i % 3]];
      const assigneeKey = i % 5 === 0 ? null : assignees[i % 4];
      const assignee = assigneeKey ? ids[assigneeKey] : null;
      const version = status === "todo" ? 1 : status === "in_progress" ? 2 : 3;
      const daysAgo = titles.length - i;
      const dueOffset = (i % 10) - 3; // some overdue, some upcoming

      const { rows } = await client.query(
        `INSERT INTO tasks
           (project_id, title, description, status, priority, assignee_id, created_by, due_date, version, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_DATE + $8::int, $9,
                 now() - make_interval(days => $10::int), now() - make_interval(days => $10::int))
         RETURNING id, created_at`,
        [projectId, titles[i], `Details for: ${titles[i]}`, status, priority, assignee, creator, dueOffset, version, daysAgo]
      );
      const taskId: string = rows[0].id;
      const created: Date = rows[0].created_at;
      const at = (hours: number) => new Date(created.getTime() + hours * 3600_000);

      const log = (actor: string, action: string, details: unknown, when: Date) =>
        client.query(
          `INSERT INTO activity_log (project_id, task_id, actor_id, action, details, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [projectId, taskId, actor, action, JSON.stringify(details), when]
        );

      await log(creator, "task_created", { title: titles[i], assigneeId: assignee }, created);
      if (status !== "todo") {
        await log(assignee ?? creator, "status_changed", { from: "todo", to: "in_progress" }, at(2));
      }
      if (status === "done") {
        await log(assignee ?? creator, "status_changed", { from: "in_progress", to: "done" }, at(5));
      }

      if (i % 4 === 0) {
        const author = assignee ?? ids.alice;
        const { rows: c } = await client.query(
          `INSERT INTO comments (task_id, author_id, body, created_at) VALUES ($1, $2, $3, $4) RETURNING id`,
          [taskId, author, "Started looking into this, will update soon.", at(3)]
        );
        await log(author, "comment_added", { commentId: c[0].id }, at(3));
      }
    }

    await client.query("COMMIT");
    console.log(`Seeded demo project ${projectId} with ${titles.length} tasks.`);
    console.log(`Log in with alice${DOMAIN}, bob${DOMAIN}, carol${DOMAIN} or dave${DOMAIN}`);
    console.log(`Password for all: ${PASSWORD}`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main();