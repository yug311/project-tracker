import "express-session";
import { Router } from "express";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { projectMembers, users } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { loadMembership } from "../middleware/membership.js";
import { can } from "../permissions.js";

export const membersRouter = Router({ mergeParams: true });

membersRouter.use(requireAuth, loadMembership);

const forbidden = (res: any) =>
  res.status(403).json({ error: { code: "forbidden", message: "Not allowed" } });

const badRequest = (res: any, message: string) =>
  res.status(400).json({ error: { code: "bad_request", message } });

const notFound = (res: any, message: string) =>
  res.status(404).json({ error: { code: "not_found", message } });

// List members
membersRouter.get("/", async (req, res) => {
  const { projectId, role } = req.membership!;
  if (!can(role, "project:view", req.session.userId!)) return forbidden(res);

  const rows = await db
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      role: projectMembers.role,
    })
    .from(projectMembers)
    .innerJoin(users, eq(projectMembers.userId, users.id))
    .where(eq(projectMembers.projectId, projectId));

  res.json({ members: rows });
});

// Add a member by email
const addSchema = z.object({ email: z.string().email() });

membersRouter.post("/", async (req, res) => {
  const { projectId, role } = req.membership!;
  if (!can(role, "member:manage", req.session.userId!)) return forbidden(res);

  const parsed = addSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: { code: "validation_error", message: "Invalid input", details: parsed.error.flatten() },
    });
  }

  const [user] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.email, parsed.data.email.toLowerCase()));
  if (!user) return notFound(res, "No user with that email");

  const existing = await db
    .select({ id: projectMembers.id })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, user.id)));
  if (existing.length > 0) {
    return res.status(409).json({
      error: { code: "already_member", message: "User is already a member" },
    });
  }

  await db.insert(projectMembers).values({ projectId, userId: user.id, role: "member" });
  res.status(201).json({ member: { userId: user.id, name: user.name, email: user.email, role: "member" } });
});

// Change a member's role (owner only)
const roleSchema = z.object({ role: z.enum(["admin", "member"]) });

membersRouter.patch("/:userId", async (req, res) => {
  const { projectId, role } = req.membership!;
  if (!can(role, "member:change_role", req.session.userId!)) return forbidden(res);

  const parsed = roleSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: { code: "validation_error", message: "Invalid input", details: parsed.error.flatten() },
    });
  }

  const targetId = String(req.params.userId);
  if (!z.string().uuid().safeParse(targetId).success) return notFound(res, "Member not found");

  const [target] = await db
    .select({ role: projectMembers.role })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, targetId)));
  if (!target) return notFound(res, "Member not found");
  if (target.role === "owner") return badRequest(res, "The owner's role can't be changed");

  await db
    .update(projectMembers)
    .set({ role: parsed.data.role })
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, targetId)));

  res.json({ member: { userId: targetId, role: parsed.data.role } });
});

// Remove a member
membersRouter.delete("/:userId", async (req, res) => {
  const { projectId, role } = req.membership!;
  if (!can(role, "member:manage", req.session.userId!)) return forbidden(res);

  const targetId = String(req.params.userId);
  if (!z.string().uuid().safeParse(targetId).success) return notFound(res, "Member not found");

  const [target] = await db
    .select({ role: projectMembers.role })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, targetId)));
  if (!target) return notFound(res, "Member not found");

  if (target.role === "owner") return badRequest(res, "The owner can't be removed");
  if (target.role === "admin" && role !== "owner") return forbidden(res);

  await db
    .delete(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, targetId)));

  res.status(204).end();
});