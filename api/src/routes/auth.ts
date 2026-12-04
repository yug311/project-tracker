import "express-session";
import { Router } from "express";
import { z } from "zod";
import argon2 from "argon2";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { users } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";


declare module "express-session" {
  interface SessionData {
    userId: string;
  }
}

export const authRouter = Router();

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(100),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post("/signup", async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: { code: "validation_error", message: "Invalid input", details: parsed.error.flatten() },
    });
  }
  const { email, password, name } = parsed.data;
  const normalizedEmail = email.toLowerCase();

  const existing = await db.select().from(users).where(eq(users.email, normalizedEmail));
  if (existing.length > 0) {
    return res.status(409).json({
      error: { code: "email_taken", message: "Email already registered" },
    });
  }

  const passwordHash = await argon2.hash(password);
  try {
    const [user] = await db
      .insert(users)
      .values({ email: normalizedEmail, passwordHash, name })
      .returning({ id: users.id, email: users.email, name: users.name });

    req.session.userId = user.id;
    res.status(201).json({ user });
  } catch (err: any) {
    // 23505 = Postgres "unique violation". Drizzle may wrap the original error in `cause`.
    const code = err?.code ?? err?.cause?.code;
    if (code === "23505") {
      return res.status(409).json({
        error: { code: "email_taken", message: "Email already registered" },
      });
    }
    throw err;
  }
});

authRouter.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: { code: "validation_error", message: "Invalid input", details: parsed.error.flatten() },
    });
  }
  const { email, password } = parsed.data;

  const [user] = await db.select().from(users).where(eq(users.email, email.toLowerCase()));
  const valid = user ? await argon2.verify(user.passwordHash, password) : false;
  if (!user || !valid) {
    return res.status(401).json({
      error: { code: "invalid_credentials", message: "Wrong email or password" },
    });
  }

  req.session.userId = user.id;
  res.json({ user: { id: user.id, email: user.email, name: user.name } });
});

authRouter.post("/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("connect.sid");
    res.status(204).end();
  });
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const [user] = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(eq(users.id, req.session.userId!));
  res.json({ user });
});