import type { Request, Response } from "express";
import { currentUser, type PublicUser } from "./auth";
import type { User } from "@workspace/db";

export async function requireUser(request: Request, response: Response): Promise<User | null> {
  const user = await currentUser(request);
  if (!user) {
    response.status(401).json({ error: "Please sign in to continue." });
    return null;
  }
  return user;
}

export async function requireRole(
  request: Request,
  response: Response,
  roles: string[],
): Promise<(User & PublicUser) | null> {
  const user = await requireUser(request, response);
  if (!user) return null;
  if (!roles.includes(user.role)) {
    response.status(403).json({ error: "Your account is not allowed to do that." });
    return null;
  }
  return user as User & PublicUser;
}
