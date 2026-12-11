import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import {
  GetCurrentUserResponse,
  LoginAccountBody,
  LoginAccountResponse,
  LogoutAccountResponse,
  RegisterAccountBody,
  RegisterAccountResponse,
} from "@workspace/api-zod";
import { linkAtSignup } from "../lib/program";
import { currentUser, endSession, establishSession, hashPassword, publicUser, verifyPassword } from "../lib/auth";

const router: IRouter = Router();

router.get("/auth/me", async (req, res): Promise<void> => {
  const user = await currentUser(req);
  if (!user) {
    res.status(401).json({ error: "Please sign in to continue." });
    return;
  }
  res.json(GetCurrentUserResponse.parse({ user: publicUser(user) }));
});

router.post("/auth/register", async (req, res): Promise<void> => {
  const parsed = RegisterAccountBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const [existing] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, email)).limit(1);
  if (existing) {
    res.status(409).json({ error: "An account already uses that email." });
    return;
  }
  // An agent code is only taken at sign up. A code that is not active is ignored and the account opens without it.
  const user = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(usersTable)
      .values({
        name: parsed.data.name.trim(),
        email,
        passwordHash: hashPassword(parsed.data.password),
        phone: parsed.data.phone?.trim() || null,
        role: parsed.data.role,
        operatorApproved: false,
      })
      .returning();
    if (created) await linkAtSignup(tx, created, parsed.data.agentCode, parsed.data.area);
    return created;
  });
  if (!user) {
    res.status(500).json({ error: "Account creation failed." });
    return;
  }
  await establishSession(user.id, res);
  res.status(201).json(RegisterAccountResponse.parse({ user: publicUser(user) }));
});

router.post("/auth/login", async (req, res): Promise<void> => {
  const parsed = LoginAccountBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const [user] = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
  if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
    res.status(401).json({ error: "Email or password is incorrect." });
    return;
  }
  await establishSession(user.id, res);
  res.json(LoginAccountResponse.parse({ user: publicUser(user) }));
});

router.post("/auth/logout", async (req, res): Promise<void> => {
  await endSession(req, res);
  res.json(LogoutAccountResponse.parse({ success: true }));
});

export default router;
