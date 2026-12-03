## Data Model

All `id` columns are `uuid` primary keys. All tables have `created_at (timestamptz)`.

### users
- id (uuid, PK)
- email (text, unique, not null)
- password_hash (text, not null)
- name (text, not null)
- created_at (timestamptz)

### projects
- id (uuid, PK)
- name (text, not null)
- description (text)
- created_by (uuid, FK -> users.id)
- created_at (timestamptz)

### project_members
Links users to projects and holds the per-project role.
- id (uuid, PK)
- project_id (uuid, FK -> projects.id, not null)
- user_id (uuid, FK -> users.id, not null)
- role (text: 'owner' | 'admin' | 'member', not null)
- created_at (timestamptz)
- Unique constraint on (project_id, user_id): a user has one role per project.

### tasks
- id (uuid, PK)
- project_id (uuid, FK -> projects.id, not null)
- title (text, not null)
- description (text)
- status (text: 'todo' | 'in_progress' | 'done', not null, default 'todo')
- priority (text: 'low' | 'medium' | 'high', not null, default 'medium')
- assignee_id (uuid, FK -> users.id, nullable)
- created_by (uuid, FK -> users.id, not null)
- due_date (date, nullable)
- version (integer, not null, default 1): incremented on every update, used for optimistic locking
- created_at (timestamptz)
- updated_at (timestamptz)

### comments
- id (uuid, PK)
- task_id (uuid, FK -> tasks.id, not null)
- author_id (uuid, FK -> users.id, not null)
- body (text, not null)
- created_at (timestamptz)

### activity_log
Append-only: rows are only inserted, never updated or deleted.
- id (uuid, PK)
- project_id (uuid, FK -> projects.id, not null)
- task_id (uuid, FK -> tasks.id, nullable)
- actor_id (uuid, FK -> users.id, not null): who did it
- action (text, not null): e.g. 'task_created', 'status_changed', 'task_assigned'
- details (jsonb): e.g. {"from": "todo", "to": "in_progress"}
- created_at (timestamptz)

## Permissions

Roles are per project (stored in `project_members`). A user who is not a member of a project has no access at all.

| Action | owner | admin | member |
|---|---|---|---|
| View project, tasks, comments, activity | yes | yes | yes |
| Edit project name/description | yes | yes | no |
| Delete project | yes | no | no |
| Add / remove members | yes | yes | no |
| Change a member's role | yes | no | no |
| Create task | yes | yes | yes |
| Edit task fields | yes | yes | own only* |
| Change task status | yes | yes | own only* |
| Assign / reassign task | yes | yes | no |
| Delete task | yes | yes | no |
| Comment on task | yes | yes | yes |
| Delete a comment | yes | yes | own only |

*"own only" = tasks the member created or is assigned to.

### Rules
- **Every project has exactly one owner**, the creator. The owner can't be removed or demoted.
- **Non-members get 404** (not 403) for anything inside a project, so outsiders can't tell whether a project or task exists. **Members who lack the right role get 403.**
- **One central function** `can(role, action, resource)` makes every permission decision. Routes never check roles themselves.
- **Permissions are checked on the server.** Hiding buttons in the UI is only for convenience.


## Status Transitions

Allowed moves (enforced on the server; anything else returns 422):

| From | To |
|---|---|
| todo | in_progress |
| in_progress | todo, done |
| done | in_progress (reopen) |

`todo -> done` is not allowed: a task must go through `in_progress`.

## Data Integrity Rules
- **Assignee must be a member** of the task's project. The server rejects anyone else.
- **One owner per project**, enforced by the database with a partial unique index on `project_members(project_id) WHERE role = 'owner'`, not just by app code.
- **Deleting a task** keeps its `activity_log` rows (`task_id` is set to NULL), so history is never lost.
- **Deleting a project** deletes its tasks, comments, members, and activity (cascade).

## Concurrent Edits
- Every task update must send the `version` it last saw.
- The server runs `UPDATE ... WHERE id = ? AND version = ?` and bumps `version` by 1.
- If zero rows are updated, someone else edited first, and the server returns 409 Conflict.
- The activity log row is written in the same transaction as the change.