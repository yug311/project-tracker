import "express-session";
import type { Request, Response, NextFunction } from "express";

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    return res.status(401).json({
      error: { code: "unauthenticated", message: "Please log in" },
    });
  }
  next();
}