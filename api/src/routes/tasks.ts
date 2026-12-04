import "express-session";
import { Router } from "express";
import { z } from "zod";
import { and, desc, eq, getTableColumns, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { tasks, projectMembers, activityLog, comments, users } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { loadMembership } from "../middleware/membership.js";
import { can } from "../permissions.js";
import { canTransition } from "../taskStatus.js";

export const tasksRouter = Router({ mergeParams: true });

tasksRouter.use(requireAuth, loadMembership);

const forbidden = (res: any) =>
  res.status(403).json({ error: { code: "forbidden", message: "Not allowed" } });

const createTaskSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(5000).optional(),
  priority: z.enum(["low", "medium", "high"]).optional(),
  assigneeId: z.string().uuid().optional(),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .optional(),
});

// Create a task
tasksRouter.post("/", async (req, res) => {
  const { projectId, role } = req.membership!;
  const userId = req.session.userId!;

  if (!can(role, "task:create", userId)) return forbidden(res);

  const parsed = createTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: { code: "validation_error", message: "Invalid input", details: parsed.error.flatten() },
    });
  }
  const { assigneeId, ...fields } = parsed.data;

  if (assigneeId) {
    if (!can(role, "task:assign", userId)) return forbidden(res);

    const [assignee] = await db
      .select({ id: projectMembers.id })
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, assigneeId)));
    if (!assignee) {
      return res.status(422).json({
        error: { code: "invalid_assignee", message: "Assignee must be a member of this project" },
      });
    }
  }

  const task = await db.transaction(async (tx) => {
    const [t] = await tx
      .insert(tasks)
      .values({ ...fields, assigneeId: assigneeId ?? null, projectId, createdBy: userId })
      .returning();

    await tx.insert(activityLog).values({
      projectId,
      taskId: t.id,
      actorId: userId,
      action: "task_created",
      details: { title: t.title, assigneeId: t.assigneeId },
    });

    return t;
  });

  res.status(201).json({ task });
});


const updateTaskSchema = z.object({
  version: z.number().int().positive(),
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(5000).nullable().optional(),
  priority: z.enum(["low", "medium", "high"]).optional(),
  status: z.enum(["todo", "in_progress", "done"]).optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .nullable()
    .optional(),
});

// Update a task
tasksRouter.patch("/:taskId", async (req, res) => {
  const { projectId, role } = req.membership!;
  const userId = req.session.userId!;
  const taskId = String(req.params.taskId);

  const notFound = () =>
    res.status(404).json({ error: { code: "not_found", message: "Task not found" } });

  if (!z.string().uuid().safeParse(taskId).success) return notFound();

  const parsed = updateTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: { code: "validation_error", message: "Invalid input", details: parsed.error.flatten() },
    });
  }
  const { version, ...input } = parsed.data;

  // Only find the task inside THIS project, so IDs from other projects give 404.
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
  if (!task) return notFound();

  const resource = { createdBy: task.createdBy, assigneeId: task.assigneeId };
  const changes: Partial<typeof tasks.$inferInsert> = {};
  const editedFields: string[] = [];

  // Status change: permission, then state machine.
  if (input.status !== undefined && input.status !== task.status) {
    if (!can(role, "task:change_status", userId, resource)) return forbidden(res);
    if (!canTransition(task.status, input.status)) {
      return res.status(422).json({
        error: {
          code: "invalid_transition",
          message: `Cannot move a task from ${task.status} to ${input.status}`,
        },
      });
    }
    changes.status = input.status;
  }

  // Assignee change: permission, then must be a project member (or null to unassign).
  if (input.assigneeId !== undefined && input.assigneeId !== task.assigneeId) {
    if (!can(role, "task:assign", userId, resource)) return forbidden(res);
    if (input.assigneeId !== null) {
      const [assignee] = await db
        .select({ id: projectMembers.id })
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.projectId, projectId),
            eq(projectMembers.userId, input.assigneeId)
          )
        );
      if (!assignee) {
        return res.status(422).json({
          error: { code: "invalid_assignee", message: "Assignee must be a member of this project" },
        });
      }
    }
    changes.assigneeId = input.assigneeId;
  }

  // Plain field edits.
  for (const key of ["title", "description", "priority", "dueDate"] as const) {
    if (input[key] !== undefined && input[key] !== task[key]) {
      if (!can(role, "task:edit", userId, resource)) return forbidden(res);
      (changes as Record<string, unknown>)[key] = input[key];
      editedFields.push(key);
    }
  }

  // Nothing actually changed: return the task as is.
  if (Object.keys(changes).length === 0) {
    return res.json({ task });
  }

  const updated = await db.transaction(async (tx) => {
    // The lock: only matches if nobody saved since the client read the task.
    const [t] = await tx
      .update(tasks)
      .set({ ...changes, version: sql`${tasks.version} + 1`, updatedAt: new Date() })
      .where(and(eq(tasks.id, taskId), eq(tasks.version, version)))
      .returning();
    if (!t) return null;

    const entries: (typeof activityLog.$inferInsert)[] = [];
    if (changes.status !== undefined) {
      entries.push({
        projectId, taskId, actorId: userId, action: "status_changed",
        details: { from: task.status, to: changes.status },
      });
    }
    if (changes.assigneeId !== undefined) {
      entries.push({
        projectId, taskId, actorId: userId, action: "task_assigned",
        details: { from: task.assigneeId, to: changes.assigneeId },
      });
    }
    if (editedFields.length > 0) {
      entries.push({
        projectId, taskId, actorId: userId, action: "task_updated",
        details: { fields: editedFields },
      });
    }
    await tx.insert(activityLog).values(entries);
    return t;
  });

  if (!updated) {
    return res.status(409).json({
      error: {
        code: "version_conflict",
        message: "This task was changed by someone else. Reload it and try again.",
      },
    });
  }

  res.json({ task: updated });
});


// Helper: find a task inside the current project, or null.
async function findTask(projectId: string, taskId: string) {
  if (!z.string().uuid().safeParse(taskId).success) return null;
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.projectId, projectId)));
  return task ?? null;
}

const taskNotFound = (res: any) =>
  res.status(404).json({ error: { code: "not_found", message: "Task not found" } });

// Delete a task
tasksRouter.delete("/:taskId", async (req, res) => {
  const { projectId, role } = req.membership!;
  const userId = req.session.userId!;

  const task = await findTask(projectId, String(req.params.taskId));
  if (!task) return taskNotFound(res);

  const resource = { createdBy: task.createdBy, assigneeId: task.assigneeId };
  if (!can(role, "task:delete", userId, resource)) return forbidden(res);

  await db.transaction(async (tx) => {
    await tx.insert(activityLog).values({
      projectId,
      taskId: task.id,
      actorId: userId,
      action: "task_deleted",
      details: { title: task.title },
    });
    await tx.delete(tasks).where(eq(tasks.id, task.id));
  });

  res.status(204).end();
});

// List comments on a task
tasksRouter.get("/:taskId/comments", async (req, res) => {
  const { projectId } = req.membership!;
  const task = await findTask(projectId, String(req.params.taskId));
  if (!task) return taskNotFound(res);

  const rows = await db
    .select({
      id: comments.id,
      body: comments.body,
      authorId: comments.authorId,
      authorName: users.name,
      createdAt: comments.createdAt,
    })
    .from(comments)
    .innerJoin(users, eq(comments.authorId, users.id))
    .where(eq(comments.taskId, task.id))
    .orderBy(comments.createdAt);

  res.json({ comments: rows });
});

// Add a comment
const commentSchema = z.object({ body: z.string().min(1).max(5000) });

tasksRouter.post("/:taskId/comments", async (req, res) => {
  const { projectId, role } = req.membership!;
  const userId = req.session.userId!;

  const task = await findTask(projectId, String(req.params.taskId));
  if (!task) return taskNotFound(res);
  if (!can(role, "comment:create", userId)) return forbidden(res);

  const parsed = commentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: { code: "validation_error", message: "Invalid input", details: parsed.error.flatten() },
    });
  }

  const comment = await db.transaction(async (tx) => {
    const [c] = await tx
      .insert(comments)
      .values({ taskId: task.id, authorId: userId, body: parsed.data.body })
      .returning();
    await tx.insert(activityLog).values({
      projectId,
      taskId: task.id,
      actorId: userId,
      action: "comment_added",
      details: { commentId: c.id },
    });
    return c;
  });

  res.status(201).json({ comment });
});

// Delete a comment
tasksRouter.delete("/:taskId/comments/:commentId", async (req, res) => {
  const { projectId, role } = req.membership!;
  const userId = req.session.userId!;

  const task = await findTask(projectId, String(req.params.taskId));
  if (!task) return taskNotFound(res);

  const commentId = String(req.params.commentId);
  if (!z.string().uuid().safeParse(commentId).success) {
    return res.status(404).json({ error: { code: "not_found", message: "Comment not found" } });
  }
  const [comment] = await db
    .select()
    .from(comments)
    .where(and(eq(comments.id, commentId), eq(comments.taskId, task.id)));
  if (!comment) {
    return res.status(404).json({ error: { code: "not_found", message: "Comment not found" } });
  }

  if (!can(role, "comment:delete", userId, { createdBy: comment.authorId })) {
    return forbidden(res);
  }

  await db.transaction(async (tx) => {
    await tx.delete(comments).where(eq(comments.id, comment.id));
    await tx.insert(activityLog).values({
      projectId,
      taskId: task.id,
      actorId: userId,
      action: "comment_deleted",
      details: { commentId: comment.id },
    });
  });

  res.status(204).end();
});

// Activity history for a task (newest first)
tasksRouter.get("/:taskId/activity", async (req, res) => {
  const { projectId } = req.membership!;
  const task = await findTask(projectId, String(req.params.taskId));
  if (!task) return taskNotFound(res);

  const rows = await db
    .select({
      id: activityLog.id,
      action: activityLog.action,
      details: activityLog.details,
      actorId: activityLog.actorId,
      actorName: users.name,
      createdAt: activityLog.createdAt,
    })
    .from(activityLog)
    .innerJoin(users, eq(activityLog.actorId, users.id))
    .where(eq(activityLog.taskId, task.id))
    .orderBy(desc(activityLog.createdAt));

  res.json({ activity: rows });
});


const listQuerySchema = z.object({
  status: z.enum(["todo", "in_progress", "done"]).optional(),
  priority: z.enum(["low", "medium", "high"]).optional(),
  assigneeId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().optional(),
});

function encodeCursor(createdAt: string, id: string) {
  return Buffer.from(JSON.stringify({ t: createdAt, id })).toString("base64url");
}

function decodeCursor(cursor: string): { t: string; id: string } | null {
  try {
    const parsed = z
      .object({ t: z.string().datetime(), id: z.string().uuid() })
      .safeParse(JSON.parse(Buffer.from(cursor, "base64url").toString()));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// List tasks: filters + keyset pagination, newest first
tasksRouter.get("/", async (req, res) => {
  const { projectId, role } = req.membership!;
  if (!can(role, "project:view", req.session.userId!)) return forbidden(res);

  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({
      error: { code: "validation_error", message: "Invalid query", details: parsed.error.flatten() },
    });
  }
  const { status, priority, assigneeId, limit, cursor } = parsed.data;

  const conditions = [eq(tasks.projectId, projectId)];
  if (status) conditions.push(eq(tasks.status, status));
  if (priority) conditions.push(eq(tasks.priority, priority));
  if (assigneeId) conditions.push(eq(tasks.assigneeId, assigneeId));

  if (cursor) {
    const c = decodeCursor(cursor);
    if (!c) {
      return res.status(400).json({
        error: { code: "invalid_cursor", message: "Invalid cursor" },
      });
    }
    conditions.push(
      sql`(${tasks.createdAt}, ${tasks.id}) < (${c.t}::timestamptz, ${c.id}::uuid)`
    );
  }

  // Fetch one extra row to learn whether there is a next page.
  // cursorTs is the exact Postgres timestamp (microseconds) as text.
  const rows = await db
    .select({
      ...getTableColumns(tasks),
      assigneeName: users.name,
      cursorTs: sql<string>`to_char(${tasks.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    })
    .from(tasks)
    .leftJoin(users, eq(tasks.assigneeId, users.id))
    .where(and(...conditions))
    .orderBy(sql`${tasks.createdAt} DESC NULLS LAST`, sql`${tasks.id} DESC NULLS LAST`)
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  const nextCursor = hasMore && last ? encodeCursor(last.cursorTs, last.id) : null;

  res.json({
    tasks: page.map(({ cursorTs, ...task }) => task),
    nextCursor,
  });
});


// Get one task
tasksRouter.get("/:taskId", async (req, res) => {
  const { projectId } = req.membership!;
  const task = await findTask(projectId, String(req.params.taskId));
  if (!task) return taskNotFound(res);

  let assigneeName: string | null = null;
  if (task.assigneeId) {
    const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, task.assigneeId));
    assigneeName = u?.name ?? null;
  }
  res.json({ task: { ...task, assigneeName } });
});