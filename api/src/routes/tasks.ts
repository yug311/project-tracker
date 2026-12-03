import "express-session";
import { Router } from "express";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { tasks, projectMembers, activityLog } from "../db/schema.js";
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

// List tasks (simple version; filters and pagination come later)
tasksRouter.get("/", async (req, res) => {
  const { projectId, role } = req.membership!;
  if (!can(role, "project:view", req.session.userId!)) return forbidden(res);

  const rows = await db
    .select()
    .from(tasks)
    .where(eq(tasks.projectId, projectId))
    .orderBy(desc(tasks.createdAt));

  res.json({ tasks: rows });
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