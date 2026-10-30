import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { and, eq, gt } from "drizzle-orm";
import { db, sessionsTable, usersTable, type User } from "@workspace/db";

export type PublicUser = Pick<
  User,
  "id" | "name" | "email" | "role" | "reliabilityScore" | "completedJobs" | "operatorApproved"
>;

function sessionDigest(token: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET must be configured.");
  return createHmac("sha256", secret).update(token).digest("hex");
}

export function publicUser(user: User): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    reliabilityScore: user.reliabilityScore,
    completedJobs: user.completedJobs,
    operatorApproved: user.operatorApproved,
  };
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export async function establishSession(userId: number, response: Response): Promise<void> {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await db.insert(sessionsTable).values({
    userId,
    tokenHash: sessionDigest(token),
    expiresAt,
  });
  response.cookie("freightbid_session", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function currentUser(request: Request): Promise<User | null> {
  const token = request.cookies?.freightbid_session;
  if (typeof token !== "string" || token.length < 32) return null;
  const [session] = await db
    .select({ user: usersTable })
    .from(sessionsTable)
    .innerJoin(usersTable, eq(sessionsTable.userId, usersTable.id))
    .where(and(eq(sessionsTable.tokenHash, sessionDigest(token)), gt(sessionsTable.expiresAt, new Date())))
    .limit(1);
  return session?.user ?? null;
}

export async function endSession(request: Request, response: Response): Promise<void> {
  const token = request.cookies?.freightbid_session;
  if (typeof token === "string" && token.length >= 32) {
    await db.delete(sessionsTable).where(eq(sessionsTable.tokenHash, sessionDigest(token)));
  }
  response.clearCookie("freightbid_session", { httpOnly: true, sameSite: "lax", path: "/" });
}
