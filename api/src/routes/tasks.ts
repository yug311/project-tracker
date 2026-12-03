import "express-session";
import { Router } from "express";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { tasks, projectMembers, activityLog } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { loadMembership } from "../middleware/membership.js";
import { can } from "../permissions.js";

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