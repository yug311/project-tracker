import "dotenv/config";
import pg from "pg";

const TASKS = 100_000;
const USERS = 20;

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

async function main() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    await client.query(
      `INSERT INTO users (email, password_hash, name)
       SELECT 'load-user-' || g || '@example.com', 'x', 'Load User ' || g
       FROM generate_series(1, $1::int) g
       ON CONFLICT (email) DO NOTHING`,
      [USERS]
    );

    const { rows: users } = await client.query(
      `SELECT id FROM users WHERE email LIKE 'load-user-%@example.com' ORDER BY email`
    );
    const userIds: string[] = users.map((u) => u.id);
    const ownerId = userIds[0];

    const { rows: proj } = await client.query(
      `INSERT INTO projects (name, description, created_by)
       VALUES ('Load test project', 'Seeded with many tasks', $1)
       RETURNING id`,
      [ownerId]
    );
    const projectId: string = proj[0].id;

    // First user is the owner, everyone else is a plain member.
    await client.query(
      `INSERT INTO project_members (project_id, user_id, role)
       SELECT $1::uuid, u, CASE WHEN u = $2::uuid THEN 'owner' ELSE 'member' END
       FROM unnest($3::uuid[]) AS u`,
      [projectId, ownerId, userIds]
    );

    await client.query(
      `INSERT INTO tasks
         (project_id, title, status, priority, assignee_id, created_by, due_date, created_at)
       SELECT
         $1::uuid,
         'Task ' || g,
         (ARRAY['todo','in_progress','done'])[1 + floor(random() * 3)::int],
         (ARRAY['low','medium','high'])[1 + floor(random() * 3)::int],
         ($2::uuid[])[1 + floor(random() * array_length($2::uuid[], 1))::int],
         $3::uuid,
         CURRENT_DATE + (floor(random() * 120)::int - 60),
         now() - (random() * interval '365 days')
       FROM generate_series(1, $4::int) g`,
      [projectId, userIds, ownerId, TASKS]
    );

    await client.query("COMMIT");
    console.log(`Seeded ${TASKS} tasks in project ${projectId}`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main();