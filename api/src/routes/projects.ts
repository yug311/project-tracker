import "express-session";
import { Router } from "express";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { projects, projectMembers } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { loadMembership } from "../middleware/membership.js";
import { can } from "../permissions.js";
import { membersRouter } from "./members.js";
import { tasksRouter } from "./tasks.js";

export const projectsRouter = Router();

projectsRouter.use(requireAuth);

const createProjectSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(1000).optional(),
});

projectsRouter.post("/", async (req, res) => {
  const parsed = createProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: { code: "validation_error", message: "Invalid input", details: parsed.error.flatten() },
    });
  }
  const userId = req.session.userId!;

  const project = await db.transaction(async (tx) => {
    const [p] = await tx
      .insert(projects)
      .values({ ...parsed.data, createdBy: userId })
      .returning();
    await tx.insert(projectMembers).values({
      projectId: p.id,
      userId,
      role: "owner",
    });
    return p;
  });

  res.status(201).json({ project });
});

projectsRouter.get("/", async (req, res) => {
  const rows = await db
    .select({
      id: projects.id,
      name: projects.name,
      description: projects.description,
      role: projectMembers.role,
    })
    .from(projectMembers)
    .innerJoin(projects, eq(projectMembers.projectId, projects.id))
    .where(eq(projectMembers.userId, req.session.userId!));

  res.json({ projects: rows });
});

projectsRouter.get("/:projectId", loadMembership, async (req, res) => {
  const { projectId, role } = req.membership!;

  if (!can(role, "project:view", req.session.userId!)) {
    return res.status(403).json({
      error: { code: "forbidden", message: "Not allowed" },
    });
  }

  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId));

  res.json({ project, role });
});

const updateProjectSchema = z
  .object({
    name: z.string().min(1).max(100).optional(),
    description: z.string().max(1000).nullable().optional(),
  })
  .refine((v) => v.name !== undefined || v.description !== undefined, {
    message: "Provide a name or description",
  });

// Edit a project (owner and admin)
projectsRouter.patch("/:projectId", loadMembership, async (req, res) => {
  const { projectId, role } = req.membership!;
  if (!can(role, "project:edit", req.session.userId!)) {
    return res.status(403).json({ error: { code: "forbidden", message: "Not allowed" } });
  }

  const parsed = updateProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: { code: "validation_error", message: "Invalid input", details: parsed.error.flatten() },
    });
  }

  const [project] = await db
    .update(projects)
    .set(parsed.data)
    .where(eq(projects.id, projectId))
    .returning();

  res.json({ project });
});

// Delete a project (owner only)
projectsRouter.delete("/:projectId", loadMembership, async (req, res) => {
  const { projectId, role } = req.membership!;
  if (!can(role, "project:delete", req.session.userId!)) {
    return res.status(403).json({ error: { code: "forbidden", message: "Not allowed" } });
  }

  await db.delete(projects).where(eq(projects.id, projectId));
  res.status(204).end();
});

projectsRouter.use("/:projectId/members", membersRouter);
projectsRouter.use("/:projectId/tasks", tasksRouter);