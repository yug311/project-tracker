import "express-session";
import type { Request, Response, NextFunction } from "express";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/index.js";
import { projectMembers } from "../db/schema.js";
import type { Role } from "../permissions.js";

declare module "express-serve-static-core" {
  interface Request {
    membership?: { projectId: string; role: Role };
  }
}

const uuidSchema = z.string().uuid();

function notFound(res: Response) {
  return res.status(404).json({
    error: { code: "not_found", message: "Project not found" },
  });
}

export async function loadMembership(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const projectId = String(req.params.projectId);

  // A malformed id can't match anything, so treat it as not found.
  if (!uuidSchema.safeParse(projectId).success) {
    return notFound(res);
  }

  const [member] = await db
    .select({ role: projectMembers.role })
    .from(projectMembers)
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(projectMembers.userId, req.session.userId!)
      )
    )
    .limit(1);

  // Not a member: same 404 as a project that doesn't exist.
  if (!member) {
    return notFound(res);
  }

  req.membership = { projectId, role: member.role };
  next();
}