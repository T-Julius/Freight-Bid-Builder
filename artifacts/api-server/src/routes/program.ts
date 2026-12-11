// Routes for sales agents, driver levels, notices and partner perks.
import { randomBytes } from "node:crypto";
import { Router, type IRouter, type Response } from "express";
import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import {
  agentComplaintsTable,
  agentEarningsTable,
  agentFlagsTable,
  agentLinksTable,
  agentPayoutsTable,
  agentsTable,
  auditLogTable,
  bidsTable,
  db,
  jobsTable,
  ledgerTable,
  loadsTable,
  noticesTable,
  perkClaimsTable,
  perksTable,
  programSettingsTable,
  trucksTable,
  usersTable,
  type Agent,
  type AgentEarning,
  type LevelConfig,
  type Perk,
  type User,
} from "@workspace/db";
import {
  ChangeAgentStatusBody,
  ChangeAgentStatusParams,
  ChangeAgentStatusResponse,
  CheckAgentCodeParams,
  CheckAgentCodeResponse,
  ClaimPerkParams,
  ClaimPerkResponse,
  CreateAgentBody,
  CreateAgentResponse,
  CreatePerkBody,
  CreatePerkResponse,
  DecideAgentEarningBody,
  DecideAgentEarningParams,
  DecideAgentEarningResponse,
  EndPerkParams,
  EndPerkResponse,
  GetAgentHomeResponse,
  GetAgentParams,
  GetAgentResponse,
  GetAgentRulesResponse,
  GetMyAgentResponse,
  GetMyLevelResponse,
  GetPayoutsResponse,
  GetProgramSettingsResponse,
  ListAdminPerksResponse,
  ListAgentEarningsResponse,
  ListAgentSignupsResponse,
  ListAgentsResponse,
  ListNoticesResponse,
  ListPerksResponse,
  MarkNoticeReadParams,
  MarkNoticeReadResponse,
  MarkPayoutPaidBody,
  MarkPayoutPaidResponse,
  MoveAgentLinkBody,
  MoveAgentLinkResponse,
  NoteAgentComplaintBody,
  NoteAgentComplaintParams,
  NoteAgentComplaintResponse,
  PreviewLevelConfigBody,
  PreviewLevelConfigResponse,
  ReportMyAgentBody,
  ReportMyAgentResponse,
  RunLevelReviewNowResponse,
  UpdateAgentBody,
  UpdateAgentParams,
  UpdateAgentResponse,
  UpdateLevelConfigBody,
  UpdateLevelConfigResponse,
  UpdatePerkBody,
  UpdatePerkParams,
  UpdatePerkResponse,
  UpdateProgramSettingsBody,
  UpdateProgramSettingsResponse,
} from "@workspace/api-zod";
import { hashPassword } from "../lib/auth";
import { isDemoMode } from "../lib/demo";
import { requireRole, requireUser } from "../lib/guards";
import { platformSettings, transfer } from "../lib/marketplace";
import {
  AGENT_RULES,
  DEFAULT_LEVEL_NAMES,
  activeAgentByCode,
  addMonths,
  audit,
  cancelEarning,
  currentLevel,
  dateOnly,
  driverStats,
  ensureMonthlyReview,
  feePercentFor,
  gapsTo,
  generateAgentCode,
  harareMonth,
  joinPath,
  levelIsOpen,
  monthStart,
  nextReviewOn,
  normaliseConfig,
  programSettings,
  promoteEarnings,
  runLevelReview,
  targetLevel,
} from "../lib/program";

const router: IRouter = Router();
const DAY = 24 * 60 * 60 * 1000;

function bad(res: Response, message: string, status = 400) {
  res.status(status).json({ error: message });
}

const toDateString = (value: Date | string) => (value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10));
const today = () => dateOnly(new Date());

// ---------- Anyone ----------

router.get("/agent-codes/:code", async (req, res): Promise<void> => {
  const params = CheckAgentCodeParams.safeParse(req.params);
  if (!params.success) return bad(res, params.error.message);
  const found = await activeAgentByCode(params.data.code);
  res.json(CheckAgentCodeResponse.parse({ active: Boolean(found), agentName: found ? found.user.name : null }));
});

// ---------- Drivers and customers ----------

router.get("/me/agent", async (req, res): Promise<void> => {
  const user = await requireUser(req, res);
  if (!user) return;
  const [row] = await db.select({ agent: agentsTable, user: usersTable }).from(agentLinksTable)
    .innerJoin(agentsTable, eq(agentsTable.id, agentLinksTable.agentId))
    .innerJoin(usersTable, eq(usersTable.id, agentsTable.userId))
    .where(eq(agentLinksTable.userId, user.id)).limit(1);
  res.json(GetMyAgentResponse.parse({ agent: row ? { name: row.user.name, area: row.agent.area } : null }));
});

router.post("/me/agent/report", async (req, res): Promise<void> => {
  const user = await requireUser(req, res);
  if (!user) return;
  const parsed = ReportMyAgentBody.safeParse(req.body);
  if (!parsed.success) return bad(res, "Please describe the problem in a few words.");
  const [link] = await db.select().from(agentLinksTable).where(eq(agentLinksTable.userId, user.id)).limit(1);
  if (!link) return bad(res, "No agent signed up this account.", 404);
  await db.insert(agentComplaintsTable).values({ agentId: link.agentId, reportedBy: user.id, text: parsed.data.text.trim() });
  res.json(ReportMyAgentResponse.parse({ success: true }));
});

router.get("/me/notices", async (req, res): Promise<void> => {
  const user = await requireUser(req, res);
  if (!user) return;
  if (user.role === "operator") await ensureMonthlyReview();
  const notices = await db.select().from(noticesTable).where(eq(noticesTable.userId, user.id)).orderBy(desc(noticesTable.createdAt)).limit(20);
  res.json(ListNoticesResponse.parse(notices.map((notice) => ({
    id: notice.id,
    title: notice.title,
    body: notice.body,
    read: notice.readAt !== null,
    createdAt: notice.createdAt,
  }))));
});

router.post("/me/notices/:id/read", async (req, res): Promise<void> => {
  const user = await requireUser(req, res);
  if (!user) return;
  const params = MarkNoticeReadParams.safeParse(req.params);
  if (!params.success) return bad(res, params.error.message);
  await db.update(noticesTable).set({ readAt: new Date() })
    .where(and(eq(noticesTable.id, params.data.id), eq(noticesTable.userId, user.id), isNull(noticesTable.readAt)));
  res.json(MarkNoticeReadResponse.parse({ success: true }));
});

router.get("/me/levels", async (req, res): Promise<void> => {
  const user = await requireRole(req, res, ["operator"]);
  if (!user) return;
  await ensureMonthlyReview();
  const [settings, platform] = await Promise.all([programSettings(), platformSettings()]);
  const config = settings.levelConfig;
  const [stats, level] = await Promise.all([driverStats(user, config.windowDays), currentLevel(user)]);
  const next = level < 3 && levelIsOpen(config.levels[level + 1]) ? level + 1 : null;
  res.json(GetMyLevelResponse.parse({
    windowDays: config.windowDays,
    levels: config.levels.map((rule, index) => ({
      level: index,
      name: rule.name,
      minStars: index === 0 ? null : rule.minStars,
      minRatings: index === 0 ? null : rule.minRatings,
      minJobs: index === 0 ? null : rule.minJobs,
      minJobValueCents: index === 0 ? null : rule.minJobValueCents,
      minReliability: index === 0 ? null : rule.minReliability,
      feePercent: feePercentFor(config, index, platform.commissionPercent),
      open: index === 0 || levelIsOpen(rule),
    })),
    currentLevel: level,
    currentLevelName: config.levels[level]?.name ?? "Standard",
    feePercent: feePercentFor(config, level, platform.commissionPercent),
    minimumFeeCents: platform.minimumCommissionCents,
    stats,
    nextLevelName: next !== null ? config.levels[next]?.name ?? null : null,
    nextLevelGaps: next !== null && config.levels[next] ? gapsTo(config.levels[next], stats) : [],
    nextReviewOn: nextReviewOn(),
    suspended: Boolean(user.suspendedUntil && user.suspendedUntil > new Date()),
  }));
});

function perkIsLive(perk: Perk, on = today()) {
  return !perk.endedAt && perk.startsOn <= on && perk.endsOn >= on;
}

router.get("/perks", async (req, res): Promise<void> => {
  const user = await requireRole(req, res, ["operator"]);
  if (!user) return;
  await ensureMonthlyReview();
  const [perks, settings, level] = await Promise.all([
    db.select().from(perksTable).orderBy(asc(perksTable.endsOn)),
    programSettings(),
    currentLevel(user),
  ]);
  const names = settings.levelConfig.levels.map((rule) => rule.name);
  res.json(ListPerksResponse.parse(perks.filter((perk) => perkIsLive(perk)).map((perk) => ({
    id: perk.id,
    partner: perk.partner,
    offer: perk.offer,
    levelNames: perk.levels.map((entry) => names[entry] ?? DEFAULT_LEVEL_NAMES[entry] ?? `Level ${entry}`),
    howToClaim: perk.howToClaim,
    startsOn: perk.startsOn,
    endsOn: perk.endsOn,
    canUse: perk.levels.includes(level),
  }))));
});

router.post("/perks/:id/claims", async (req, res): Promise<void> => {
  const user = await requireRole(req, res, ["operator"]);
  if (!user) return;
  const params = ClaimPerkParams.safeParse(req.params);
  if (!params.success) return bad(res, params.error.message);
  const [perk] = await db.select().from(perksTable).where(eq(perksTable.id, params.data.id)).limit(1);
  if (!perk || !perkIsLive(perk)) return bad(res, "This perk is no longer available.", 404);
  const level = await currentLevel(user);
  if (!perk.levels.includes(level)) return bad(res, "This perk is not open to your level yet.", 403);
  const [truck] = await db.select().from(trucksTable).where(eq(trucksTable.userId, user.id)).limit(1);
  if (!truck) return bad(res, "Add your truck on your profile before claiming a perk.");
  const settings = await programSettings();
  const levelName = settings.levelConfig.levels[level]?.name ?? "Standard";
  // One code a day per perk is enough; asking again shows the same code.
  const [recent] = await db.select().from(perkClaimsTable).where(and(
    eq(perkClaimsTable.perkId, perk.id),
    eq(perkClaimsTable.userId, user.id),
    gte(perkClaimsTable.createdAt, new Date(Date.now() - DAY)),
  )).orderBy(desc(perkClaimsTable.createdAt)).limit(1);
  const claim = recent ?? (await db.insert(perkClaimsTable).values({
    perkId: perk.id,
    userId: user.id,
    code: `FB-${randomBytes(4).toString("hex").toUpperCase()}`,
    level,
    plate: truck.plate,
  }).returning())[0];
  if (!claim) return bad(res, "The perk could not be claimed.", 500);
  res.status(201).json(ClaimPerkResponse.parse({
    code: claim.code,
    partner: perk.partner,
    offer: perk.offer,
    driverName: user.name,
    plate: claim.plate,
    levelName,
    createdAt: claim.createdAt,
  }));
});

// ---------- Agent screens ----------

async function requireAgent(req: Parameters<typeof requireUser>[0], res: Response) {
  const user = await requireRole(req, res, ["agent"]);
  if (!user) return null;
  const [agent] = await db.select().from(agentsTable).where(eq(agentsTable.userId, user.id)).limit(1);
  if (!agent) {
    bad(res, "This agent account is not set up yet.", 404);
    return null;
  }
  return { user, agent };
}

type SignupRow = {
  user: User;
  link: typeof agentLinksTable.$inferSelect;
};

async function signupDetails(agent: Agent, rows: SignupRow[]) {
  const settings = await programSettings();
  const ids = rows.map((row) => row.user.id);
  if (!ids.length) return [];
  const [trucks, jobs, loads, earnings] = await Promise.all([
    db.select().from(trucksTable).where(inArray(trucksTable.userId, ids)),
    db.select().from(jobsTable).where(and(eq(jobsTable.status, "delivered"), sql`(${jobsTable.operatorId} IN ${ids} OR ${jobsTable.shipperId} IN ${ids})`)).orderBy(asc(jobsTable.updatedAt)),
    db.select({ shipperId: loadsTable.shipperId }).from(loadsTable).where(inArray(loadsTable.shipperId, ids)),
    db.select().from(agentEarningsTable).where(eq(agentEarningsTable.agentId, agent.id)),
  ]);
  const now = Date.now();
  return rows.map(({ user, link }) => {
    const kind = user.role === "operator" ? "driver" as const : "customer" as const;
    if (kind === "driver") {
      const documentsIn = trucks.some((truck) => truck.userId === user.id && truck.documents.length > 0);
      const jobsDone = jobs.filter((job) => job.operatorId === user.id && job.disputedBy === null).length;
      const reward = earnings.find((earning) => earning.kind === "driver_reward" && earning.sourceUserId === user.id && earning.status !== "cancelled");
      const stage = reward ? "Reward earned"
        : user.operatorApproved ? (jobsDone > 0 ? `${Math.min(jobsDone, settings.driverRewardJobs)} of ${settings.driverRewardJobs} jobs done` : "Approved, no jobs yet")
          : documentsIn ? "Documents in, waiting for approval" : "Signed up, documents not in yet";
      return {
        id: user.id,
        name: user.name,
        area: link.area,
        kind,
        signedUpAt: user.createdAt,
        stage,
        documentsIn,
        approved: user.operatorApproved,
        jobsDone,
        jobsNeeded: settings.driverRewardJobs,
        rewardStatus: reward ? reward.status : null,
        firstJobDone: jobsDone > 0,
        shareEndsOn: null,
        shareEarnedCents: 0,
      };
    }
    const own = jobs.filter((job) => job.shipperId === user.id);
    const first = own[0];
    const firstInTime = first ? first.updatedAt.getTime() - user.createdAt.getTime() <= settings.customerFirstJobDays * DAY : false;
    const shareEnds = first && firstInTime ? addMonths(first.updatedAt, settings.customerShareMonths) : null;
    const shareEarnedCents = earnings
      .filter((earning) => earning.kind === "customer_share" && earning.sourceUserId === user.id && earning.status !== "cancelled")
      .reduce((sum, earning) => sum + earning.amountCents, 0);
    const postedLoad = loads.some((load) => load.shipperId === user.id);
    const stage = !first
      ? (postedLoad ? "Posted a load, no completed job yet" : now - user.createdAt.getTime() > settings.customerFirstJobDays * DAY ? `No completed job within ${settings.customerFirstJobDays} days` : "Signed up, no loads yet")
      : !firstInTime ? `First job came after ${settings.customerFirstJobDays} days, so no fee share`
        : shareEnds && shareEnds.getTime() > now ? "Fee share running" : "Fee share ended";
    return {
      id: user.id,
      name: user.name,
      area: link.area,
      kind,
      signedUpAt: user.createdAt,
      stage,
      documentsIn: false,
      approved: true,
      jobsDone: own.length,
      jobsNeeded: 1,
      rewardStatus: null,
      firstJobDone: Boolean(first),
      shareEndsOn: shareEnds ? dateOnly(shareEnds) : null,
      shareEarnedCents,
    };
  });
}

async function linkedAccounts(agentId: number): Promise<SignupRow[]> {
  return db.select({ user: usersTable, link: agentLinksTable }).from(agentLinksTable)
    .innerJoin(usersTable, eq(usersTable.id, agentLinksTable.userId))
    .where(eq(agentLinksTable.agentId, agentId))
    .orderBy(desc(agentLinksTable.createdAt));
}

function earningReason(earning: AgentEarning, jobsNeeded: number) {
  return earning.kind === "driver_reward"
    ? `Driver completed ${jobsNeeded} jobs`
    : `Share of FreightBid's fee on job #${earning.jobId ?? ""}`.trim();
}

async function earningViews(earnings: AgentEarning[]) {
  const settings = await programSettings();
  const ids = [...new Set(earnings.map((earning) => earning.sourceUserId))];
  const people = ids.length ? await db.select({ id: usersTable.id, name: usersTable.name }).from(usersTable).where(inArray(usersTable.id, ids)) : [];
  return earnings.map((earning) => ({
    id: earning.id,
    personName: people.find((person) => person.id === earning.sourceUserId)?.name ?? "Account",
    reason: earningReason(earning, settings.driverRewardJobs),
    amountCents: earning.amountCents,
    status: earning.flagReason && earning.status === "pending" ? "flagged" : earning.status,
    flagReason: earning.flagReason,
    cancelReason: earning.cancelReason,
    payableOn: earning.payableAt ? dateOnly(earning.payableAt) : null,
    createdAt: earning.createdAt,
  }));
}

router.get("/agent/home", async (req, res): Promise<void> => {
  const found = await requireAgent(req, res);
  if (!found) return;
  await promoteEarnings();
  const { user, agent } = found;
  const [earnings, payouts, [links]] = await Promise.all([
    db.select().from(agentEarningsTable).where(eq(agentEarningsTable.agentId, agent.id)),
    db.select().from(agentPayoutsTable).where(eq(agentPayoutsTable.agentId, agent.id)),
    db.select({ count: sql<number>`count(*)` }).from(agentLinksTable).where(eq(agentLinksTable.agentId, agent.id)),
  ]);
  const start = monthStart(harareMonth());
  const sum = (list: AgentEarning[]) => list.reduce((total, earning) => total + earning.amountCents, 0);
  res.json(GetAgentHomeResponse.parse({
    name: user.name,
    code: agent.code,
    joinPath: joinPath(agent.code),
    area: agent.area,
    status: agent.status,
    earnedThisMonthCents: sum(earnings.filter((earning) => earning.status !== "cancelled" && earning.createdAt >= start)),
    pendingCents: sum(earnings.filter((earning) => earning.status === "pending")),
    payableCents: sum(earnings.filter((earning) => earning.status === "payable")),
    paidToDateCents: payouts.reduce((total, payout) => total + payout.amountCents, 0),
    signUps: Number(links?.count ?? 0),
  }));
});

router.get("/agent/signups", async (req, res): Promise<void> => {
  const found = await requireAgent(req, res);
  if (!found) return;
  res.json(ListAgentSignupsResponse.parse(await signupDetails(found.agent, await linkedAccounts(found.agent.id))));
});

router.get("/agent/earnings", async (req, res): Promise<void> => {
  const found = await requireAgent(req, res);
  if (!found) return;
  await promoteEarnings();
  const earnings = await db.select().from(agentEarningsTable).where(eq(agentEarningsTable.agentId, found.agent.id)).orderBy(desc(agentEarningsTable.createdAt));
  res.json(ListAgentEarningsResponse.parse(await earningViews(earnings)));
});

router.get("/agent/rules", async (req, res): Promise<void> => {
  const found = await requireAgent(req, res);
  if (!found) return;
  res.json(GetAgentRulesResponse.parse({ agreementAcceptedOn: found.agent.agreementAcceptedOn, rules: AGENT_RULES }));
});

// ---------- Administrator: agents ----------

async function agentWarnings(agent: Agent, signups: Awaited<ReturnType<typeof signupDetails>>, flags: number, complaints: number) {
  const warnings: string[] = [];
  const now = Date.now();
  const drivers = signups.filter((entry) => entry.kind === "driver" && now - new Date(entry.signedUpAt).getTime() > 14 * DAY);
  const stuckDrivers = drivers.filter((entry) => !entry.approved).length;
  if (drivers.length >= 5 && stuckDrivers / drivers.length > 0.5) warnings.push(`${stuckDrivers} of ${drivers.length} drivers signed up over 14 days ago are still not approved.`);
  const customers = signups.filter((entry) => entry.kind === "customer" && now - new Date(entry.signedUpAt).getTime() > 30 * DAY);
  const idleCustomers = customers.filter((entry) => !entry.firstJobDone).length;
  if (customers.length >= 5 && idleCustomers / customers.length > 0.5) warnings.push(`${idleCustomers} of ${customers.length} customers signed up over 30 days ago have not used FreightBid.`);
  if (flags > 0) warnings.push(`${flags} account${flags === 1 ? "" : "s"} flagged for a look.`);
  if (complaints >= 3) warnings.push(`${complaints} complaints from people this agent signed up.`);
  if (agent.status === "suspended") warnings.push(agent.holdPayable ? "Suspended. Payable earnings are on hold." : "Suspended. Payable earnings can still be paid.");
  return warnings;
}

router.get("/admin/agents", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  await promoteEarnings();
  const agents = await db.select({ agent: agentsTable, user: usersTable }).from(agentsTable)
    .innerJoin(usersTable, eq(usersTable.id, agentsTable.userId)).orderBy(asc(usersTable.name));
  const [earnings, complaints, flags] = await Promise.all([
    db.select().from(agentEarningsTable),
    db.select().from(agentComplaintsTable),
    db.select().from(agentFlagsTable),
  ]);
  const start = monthStart(harareMonth());
  let totalSignups = 0;
  const rows = await Promise.all(agents.map(async ({ agent, user }) => {
    const signups = await signupDetails(agent, await linkedAccounts(agent.id));
    totalSignups += signups.length;
    const own = earnings.filter((earning) => earning.agentId === agent.id);
    const agentComplaints = complaints.filter((entry) => entry.agentId === agent.id).length;
    const agentFlags = flags.filter((entry) => entry.agentId === agent.id).length;
    return {
      id: agent.id,
      name: user.name,
      area: agent.area,
      code: agent.code,
      status: agent.status,
      signUps: signups.length,
      driversAtTarget: signups.filter((entry) => entry.kind === "driver" && entry.rewardStatus !== null).length,
      customersInShare: signups.filter((entry) => entry.stage === "Fee share running").length,
      payableCents: own.filter((earning) => earning.status === "payable").reduce((sum, earning) => sum + earning.amountCents, 0),
      pendingCents: own.filter((earning) => earning.status === "pending").reduce((sum, earning) => sum + earning.amountCents, 0),
      complaints: agentComplaints,
      warnings: await agentWarnings(agent, signups, agentFlags, agentComplaints),
    };
  }));
  const active = agents.filter(({ agent }) => agent.status === "active");
  res.json(ListAgentsResponse.parse({
    activeAgents: active.length,
    activeAgentsEarningThisMonth: active.filter(({ agent }) => earnings.some((earning) => earning.agentId === agent.id && earning.status !== "cancelled" && earning.createdAt >= start)).length,
    complaintsPer20SignUps: totalSignups ? Math.round((complaints.length / totalSignups) * 20 * 10) / 10 : 0,
    flaggedEarnings: earnings.filter((earning) => earning.status === "pending" && earning.flagReason !== null).length,
    agents: rows,
  }));
});

async function agentDetail(agentId: number) {
  const [row] = await db.select({ agent: agentsTable, user: usersTable }).from(agentsTable)
    .innerJoin(usersTable, eq(usersTable.id, agentsTable.userId)).where(eq(agentsTable.id, agentId)).limit(1);
  if (!row) return null;
  const { agent, user } = row;
  const links = await linkedAccounts(agent.id);
  const signups = await signupDetails(agent, links);
  const [earnings, complaints, flags, history] = await Promise.all([
    db.select().from(agentEarningsTable).where(eq(agentEarningsTable.agentId, agent.id)).orderBy(desc(agentEarningsTable.createdAt)),
    db.select({ complaint: agentComplaintsTable, reporter: usersTable.name }).from(agentComplaintsTable)
      .leftJoin(usersTable, eq(usersTable.id, agentComplaintsTable.reportedBy))
      .where(eq(agentComplaintsTable.agentId, agent.id)).orderBy(desc(agentComplaintsTable.createdAt)),
    db.select().from(agentFlagsTable).where(eq(agentFlagsTable.agentId, agent.id)).orderBy(desc(agentFlagsTable.createdAt)),
    db.select({ entry: auditLogTable, actor: usersTable.name }).from(auditLogTable)
      .leftJoin(usersTable, eq(usersTable.id, auditLogTable.actorId))
      .where(and(eq(auditLogTable.subjectType, "agent"), eq(auditLogTable.subjectId, agent.id)))
      .orderBy(desc(auditLogTable.createdAt)).limit(50),
  ]);
  return {
    id: agent.id,
    userId: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    area: agent.area,
    code: agent.code,
    joinPath: joinPath(agent.code),
    payoutNumber: agent.payoutNumber,
    agreementAcceptedOn: agent.agreementAcceptedOn,
    idDocumentSeen: agent.idDocumentSeen,
    status: agent.status,
    holdPayable: agent.holdPayable,
    suspendedAt: agent.suspendedAt,
    endedAt: agent.endedAt,
    signups: links.map(({ user: person, link }) => ({
      userId: person.id,
      name: person.name,
      email: person.email,
      kind: person.role === "operator" ? "driver" : "customer",
      stage: signups.find((entry) => entry.id === person.id)?.stage ?? "Signed up",
      source: link.source === "signup" ? "Used the agent's code" : "Linked by administrator",
      signedUpAt: person.createdAt,
    })),
    earnings: await earningViews(earnings),
    complaints: complaints.map(({ complaint, reporter }) => ({
      id: complaint.id,
      reportedBy: reporter ?? "Unknown",
      text: complaint.text,
      note: complaint.note,
      createdAt: complaint.createdAt,
    })),
    flags: flags.map((flag) => ({ id: flag.id, reason: flag.reason, createdAt: flag.createdAt })),
    history: history.map(({ entry, actor }) => ({
      id: entry.id,
      actorName: actor ?? "FreightBid",
      action: entry.action.replaceAll("_", " "),
      reason: entry.reason,
      createdAt: entry.createdAt,
    })),
  };
}

router.post("/admin/agents", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const parsed = CreateAgentBody.safeParse(req.body);
  if (!parsed.success) return bad(res, "Fill in every field. The password needs at least 8 characters.");
  const input = parsed.data;
  const email = input.email.trim().toLowerCase();
  const [existing] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, email)).limit(1);
  if (existing) return bad(res, "An account already uses that email.", 409);
  const agentId = await db.transaction(async (tx) => {
    const [user] = await tx.insert(usersTable).values({
      name: input.name.trim(),
      email,
      passwordHash: hashPassword(input.password),
      phone: input.phone.trim(),
      role: "agent",
      operatorApproved: false,
    }).returning();
    if (!user) throw new Error("The agent account could not be created.");
    const [agent] = await tx.insert(agentsTable).values({
      userId: user.id,
      code: await generateAgentCode(input.name, tx),
      area: input.area.trim(),
      payoutNumber: input.payoutNumber.trim(),
      agreementAcceptedOn: toDateString(input.agreementAcceptedOn),
      idDocumentSeen: input.idDocumentSeen,
    }).returning();
    if (!agent) throw new Error("The agent account could not be created.");
    await audit(tx, admin.id, "agent_created", "agent", agent.id, null, { code: agent.code });
    return agent.id;
  });
  const detail = await agentDetail(agentId);
  res.status(201).json(CreateAgentResponse.parse(detail));
});

router.get("/admin/agents/:id", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const params = GetAgentParams.safeParse(req.params);
  if (!params.success) return bad(res, params.error.message);
  await promoteEarnings();
  const detail = await agentDetail(params.data.id);
  if (!detail) return bad(res, "Agent not found.", 404);
  res.json(GetAgentResponse.parse(detail));
});

router.put("/admin/agents/:id", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const params = UpdateAgentParams.safeParse(req.params);
  const parsed = UpdateAgentBody.safeParse(req.body);
  if (!params.success || !parsed.success) return bad(res, "Fill in every field.");
  const [agent] = await db.select().from(agentsTable).where(eq(agentsTable.id, params.data.id)).limit(1);
  if (!agent) return bad(res, "Agent not found.", 404);
  const input = parsed.data;
  const payoutChanged = input.payoutNumber.trim() !== agent.payoutNumber;
  if (payoutChanged && !input.reason?.trim()) return bad(res, "Give a reason for changing the payout number.");
  await db.transaction(async (tx) => {
    await tx.update(usersTable).set({ name: input.name.trim(), phone: input.phone.trim() }).where(eq(usersTable.id, agent.userId));
    await tx.update(agentsTable).set({
      area: input.area.trim(),
      payoutNumber: input.payoutNumber.trim(),
      agreementAcceptedOn: toDateString(input.agreementAcceptedOn),
      idDocumentSeen: input.idDocumentSeen,
    }).where(eq(agentsTable.id, agent.id));
    await audit(tx, admin.id, payoutChanged ? "payout_number_changed" : "agent_details_edited", "agent", agent.id, input.reason?.trim() || null,
      payoutChanged ? { from: agent.payoutNumber, to: input.payoutNumber.trim() } : {});
  });
  res.json(UpdateAgentResponse.parse(await agentDetail(agent.id)));
});

router.post("/admin/agents/:id/status", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const params = ChangeAgentStatusParams.safeParse(req.params);
  const parsed = ChangeAgentStatusBody.safeParse(req.body);
  if (!params.success || !parsed.success) return bad(res, "Give a reason of at least a few letters.");
  const [agent] = await db.select().from(agentsTable).where(eq(agentsTable.id, params.data.id)).limit(1);
  if (!agent) return bad(res, "Agent not found.", 404);
  const { action, reason } = parsed.data;
  if (agent.status === "ended" && action !== "hold_payable" && action !== "release_payable") return bad(res, "This agent has ended and cannot be changed back.");
  const now = new Date();
  const changes: Partial<Agent> =
    action === "suspend" ? { status: "suspended", suspendedAt: now }
      : action === "reactivate" ? { status: "active", suspendedAt: null, holdPayable: false }
        : action === "end" ? { status: "ended", endedAt: now }
          : action === "hold_payable" ? { holdPayable: true }
            : { holdPayable: false };
  await db.transaction(async (tx) => {
    await tx.update(agentsTable).set(changes).where(eq(agentsTable.id, agent.id));
    await audit(tx, admin.id, `agent_${action}`, "agent", agent.id, reason.trim());
  });
  res.json(ChangeAgentStatusResponse.parse(await agentDetail(agent.id)));
});

router.post("/admin/agent-links", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const parsed = MoveAgentLinkBody.safeParse(req.body);
  if (!parsed.success) return bad(res, "Give the account's email and a reason.");
  const [user] = await db.select().from(usersTable).where(eq(usersTable.email, parsed.data.email.trim().toLowerCase())).limit(1);
  if (!user || !["operator", "shipper"].includes(user.role)) return bad(res, "No driver or customer account uses that email.", 404);
  const [current] = await db.select().from(agentLinksTable).where(eq(agentLinksTable.userId, user.id)).limit(1);
  const targetId = parsed.data.agentId;
  if (targetId !== null) {
    const [target] = await db.select().from(agentsTable).where(eq(agentsTable.id, targetId)).limit(1);
    if (!target) return bad(res, "Agent not found.", 404);
    if (target.status === "ended") return bad(res, "That agent has ended, so accounts cannot be linked to them.");
    if (target.userId === user.id) return bad(res, "An agent cannot be linked to their own account.");
  }
  await db.transaction(async (tx) => {
    if (targetId === null) {
      if (current) await tx.delete(agentLinksTable).where(eq(agentLinksTable.id, current.id));
    } else if (current) {
      await tx.update(agentLinksTable).set({ agentId: targetId, source: "admin" }).where(eq(agentLinksTable.id, current.id));
    } else {
      await tx.insert(agentLinksTable).values({ userId: user.id, agentId: targetId, source: "admin" });
    }
    const details = { account: user.email, from: current?.agentId ?? null, to: targetId };
    const action = targetId === null ? "account_unlinked" : current ? "account_moved" : "account_linked";
    for (const agentId of new Set([current?.agentId, targetId].filter((value): value is number => typeof value === "number"))) {
      await audit(tx, admin.id, action, "agent", agentId, parsed.data.reason.trim(), details);
    }
  });
  res.json(MoveAgentLinkResponse.parse({ success: true }));
});

router.post("/admin/agent-complaints/:id/note", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const params = NoteAgentComplaintParams.safeParse(req.params);
  const parsed = NoteAgentComplaintBody.safeParse(req.body);
  if (!params.success || !parsed.success) return bad(res, "Write a short note.");
  await db.update(agentComplaintsTable).set({ note: parsed.data.note.trim() }).where(eq(agentComplaintsTable.id, params.data.id));
  res.json(NoteAgentComplaintResponse.parse({ success: true }));
});

router.post("/admin/agent-earnings/:id/decision", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const params = DecideAgentEarningParams.safeParse(req.params);
  const parsed = DecideAgentEarningBody.safeParse(req.body);
  if (!params.success || !parsed.success) return bad(res, "Give a reason of at least a few letters.");
  const [earning] = await db.select().from(agentEarningsTable).where(eq(agentEarningsTable.id, params.data.id)).limit(1);
  if (!earning) return bad(res, "Earning not found.", 404);
  try {
    await db.transaction(async (tx) => {
      if (parsed.data.decision === "cancel") {
        await cancelEarning(tx, earning.id, parsed.data.reason.trim(), admin.id);
      } else {
        if (earning.status !== "pending" || !earning.flagReason) throw new Error("Only flagged earnings need approval.");
        await tx.update(agentEarningsTable).set({ flagReason: null, updatedAt: new Date() }).where(eq(agentEarningsTable.id, earning.id));
        await audit(tx, admin.id, "earning_approved", "agent_earning", earning.id, parsed.data.reason.trim(), { agentId: earning.agentId });
      }
      await audit(tx, admin.id, parsed.data.decision === "cancel" ? "earning_cancelled" : "earning_approved", "agent", earning.agentId, parsed.data.reason.trim(), { earningId: earning.id, amountCents: earning.amountCents });
    });
  } catch (error) {
    return bad(res, error instanceof Error ? error.message : "The earning could not be changed.");
  }
  await promoteEarnings();
  res.json(DecideAgentEarningResponse.parse({ success: true }));
});

// ---------- Administrator: payouts ----------

async function payoutsView() {
  await promoteEarnings();
  const [agents, payable, payouts, [owed], [paidOut]] = await Promise.all([
    db.select({ agent: agentsTable, user: usersTable }).from(agentsTable).innerJoin(usersTable, eq(usersTable.id, agentsTable.userId)),
    db.select().from(agentEarningsTable).where(eq(agentEarningsTable.status, "payable")),
    db.select({ payout: agentPayoutsTable, agentId: agentsTable.id }).from(agentPayoutsTable)
      .innerJoin(agentsTable, eq(agentsTable.id, agentPayoutsTable.agentId))
      .orderBy(desc(agentPayoutsTable.createdAt)).limit(50),
    db.select({ total: sql<number>`coalesce(sum(${ledgerTable.amountCents}), 0)` }).from(ledgerTable).where(eq(ledgerTable.account, "agent_earnings")),
    db.select({ total: sql<number>`coalesce(sum(${ledgerTable.amountCents}), 0)` }).from(ledgerTable).where(eq(ledgerTable.account, "agent_paid_out")),
  ]);
  const lines = agents.flatMap(({ agent, user }) => {
    const own = payable.filter((earning) => earning.agentId === agent.id);
    if (!own.length) return [];
    return [{
      agentId: agent.id,
      agentName: user.name,
      payoutNumber: agent.payoutNumber,
      payableCents: own.reduce((sum, earning) => sum + earning.amountCents, 0),
      earnings: own.length,
      held: agent.holdPayable,
    }];
  });
  const names = new Map(agents.map(({ agent, user }) => [agent.id, user.name]));
  return {
    month: harareMonth(),
    totalPayableCents: lines.filter((line) => !line.held).reduce((sum, line) => sum + line.payableCents, 0),
    ledgerOwedCents: Number(owed?.total ?? 0),
    ledgerPaidOutCents: Number(paidOut?.total ?? 0),
    lines,
    history: payouts.map(({ payout, agentId }) => ({
      id: payout.id,
      agentName: names.get(agentId) ?? "Agent",
      amountCents: payout.amountCents,
      payoutNumber: payout.payoutNumber,
      reference: payout.reference,
      paidAt: payout.createdAt,
    })),
  };
}

router.get("/admin/payouts", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  res.json(GetPayoutsResponse.parse(await payoutsView()));
});

router.post("/admin/payouts", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const parsed = MarkPayoutPaidBody.safeParse(req.body);
  if (!parsed.success) return bad(res, "Give the payment reference from the EcoCash or bank transfer.");
  await promoteEarnings();
  try {
    await db.transaction(async (tx) => {
      const [agent] = await tx.select().from(agentsTable).where(eq(agentsTable.id, parsed.data.agentId)).for("update");
      if (!agent) throw new Error("Agent not found.");
      if (agent.holdPayable) throw new Error("This agent's earnings are on hold. Release them first.");
      const earnings = await tx.select().from(agentEarningsTable)
        .where(and(eq(agentEarningsTable.agentId, agent.id), eq(agentEarningsTable.status, "payable")));
      const amount = earnings.reduce((sum, earning) => sum + earning.amountCents, 0);
      if (amount <= 0) throw new Error("Nothing is payable to this agent right now.");
      const [payout] = await tx.insert(agentPayoutsTable).values({
        agentId: agent.id,
        amountCents: amount,
        payoutNumber: agent.payoutNumber,
        reference: parsed.data.reference.trim(),
        paidBy: admin.id,
      }).returning();
      if (!payout) throw new Error("The payout could not be recorded.");
      await tx.update(agentEarningsTable).set({ status: "paid", payoutId: payout.id, updatedAt: new Date() })
        .where(inArray(agentEarningsTable.id, earnings.map((earning) => earning.id)));
      await transfer(tx, agent.userId, "agent_earnings", agent.userId, "agent_paid_out", amount, `Agent payout · ${parsed.data.reference.trim()}`, "agent_payout", payout.id);
      await audit(tx, admin.id, "payout_marked_paid", "agent", agent.id, parsed.data.reference.trim(), { amountCents: amount, payoutNumber: agent.payoutNumber });
    });
  } catch (error) {
    return bad(res, error instanceof Error ? error.message : "The payout could not be recorded.");
  }
  res.json(MarkPayoutPaidResponse.parse(await payoutsView()));
});

// ---------- Administrator: settings and levels ----------

async function settingsView() {
  const [settings, platform] = await Promise.all([programSettings(), platformSettings()]);
  return {
    driverRewardCents: settings.driverRewardCents,
    driverRewardJobs: settings.driverRewardJobs,
    holdingDays: settings.holdingDays,
    customerSharePercent: settings.customerSharePercent,
    customerShareMonths: settings.customerShareMonths,
    firstLookLevels: settings.firstLookLevels,
    firstLookMinutes: settings.firstLookMinutes,
    urgentPickupHours: settings.urgentPickupHours,
    standardFeePercent: platform.commissionPercent,
    levelConfig: settings.levelConfig,
    nextLevelConfig: settings.nextLevelConfig ? normaliseConfig(settings.nextLevelConfig) : null,
    nextReviewOn: nextReviewOn(),
    testMode: isDemoMode(),
  };
}

router.get("/admin/program-settings", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  await ensureMonthlyReview();
  res.json(GetProgramSettingsResponse.parse(await settingsView()));
});

router.put("/admin/program-settings", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const parsed = UpdateProgramSettingsBody.safeParse(req.body);
  if (!parsed.success) return bad(res, "Check the numbers. The fee share runs for 3 to 6 months.");
  const before = await programSettings();
  const input = parsed.data;
  await db.transaction(async (tx) => {
    await tx.update(programSettingsTable).set({ ...input, firstLookLevels: [...new Set(input.firstLookLevels)].sort(), updatedAt: new Date() }).where(eq(programSettingsTable.id, 1));
    // Pending earnings made before a holding period was set get their payable date now.
    if (input.holdingDays !== null && input.holdingDays !== before.holdingDays) {
      await tx.update(agentEarningsTable)
        .set({ payableAt: sql`${agentEarningsTable.createdAt} + (${input.holdingDays} * interval '1 day')`, updatedAt: new Date() })
        .where(and(eq(agentEarningsTable.status, "pending"), isNull(agentEarningsTable.payableAt)));
    }
    await audit(tx, admin.id, "programme_settings_changed", "settings", 1, null, { before: { ...before, levelConfig: undefined, nextLevelConfig: undefined }, after: input });
  });
  await promoteEarnings();
  res.json(UpdateProgramSettingsResponse.parse(await settingsView()));
});

function checkConfig(config: LevelConfig): string | null {
  for (let level = 1; level <= 3; level += 1) {
    const rule = config.levels[level];
    if (rule && levelIsOpen(rule) && rule.feePercent === null) return `Set a fee for ${rule.name}, or leave its figures blank.`;
  }
  return null;
}

router.put("/admin/levels", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const parsed = UpdateLevelConfigBody.safeParse(req.body);
  if (!parsed.success) return bad(res, "Check the level figures. Ratings are 0 to 5 stars and reliability is 0 to 100.");
  const config = normaliseConfig(parsed.data as LevelConfig);
  const problem = checkConfig(config);
  if (problem) return bad(res, problem);
  await db.transaction(async (tx) => {
    // New figures start at the next monthly review, so drivers are never moved mid-month.
    await tx.update(programSettingsTable).set({ nextLevelConfig: config, updatedAt: new Date() }).where(eq(programSettingsTable.id, 1));
    await audit(tx, admin.id, "level_figures_saved", "settings", 1, null, { config });
  });
  res.json(UpdateLevelConfigResponse.parse(await settingsView()));
});

router.post("/admin/levels/preview", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const parsed = PreviewLevelConfigBody.safeParse(req.body);
  if (!parsed.success) return bad(res, "Check the level figures.");
  const config = normaliseConfig(parsed.data as LevelConfig);
  const platform = await platformSettings();
  const drivers = await db.select().from(usersTable).where(eq(usersTable.role, "operator"));
  const counts = [0, 0, 0, 0];
  let givenUp = 0;
  const since = new Date(Date.now() - config.windowDays * DAY);
  for (const driver of drivers) {
    const stats = await driverStats(driver, config.windowDays);
    const previous = await currentLevel(driver);
    const target = targetLevel(config, stats);
    const suspended = Boolean(driver.suspendedUntil && driver.suspendedUntil > new Date());
    const level = suspended ? 0 : target >= previous ? target : previous - 1;
    counts[level] = (counts[level] ?? 0) + 1;
    if (level === 0) continue;
    const jobs = await db.select({ price: bidsTable.priceCents }).from(jobsTable)
      .innerJoin(bidsTable, eq(bidsTable.id, jobsTable.bidId))
      .where(and(eq(jobsTable.operatorId, driver.id), eq(jobsTable.status, "delivered"), gte(jobsTable.updatedAt, since)));
    const percent = feePercentFor(config, level, platform.commissionPercent);
    for (const job of jobs) {
      const standard = Math.max(platform.minimumCommissionCents, Math.round((job.price * platform.commissionPercent) / 100));
      const reduced = Math.max(platform.minimumCommissionCents, Math.round((job.price * percent) / 100));
      givenUp += Math.max(0, standard - reduced);
    }
  }
  res.json(PreviewLevelConfigResponse.parse({
    drivers: drivers.length,
    counts: counts.map((count, level) => ({ level, name: config.levels[level]?.name ?? DEFAULT_LEVEL_NAMES[level], drivers: count })),
    feeGivenUpPerMonthCents: Math.round((givenUp * 30) / config.windowDays),
  }));
});

router.post("/admin/levels/review", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  if (!isDemoMode()) return bad(res, "The review can only be run by hand in test mode.", 403);
  const month = harareMonth();
  const result = await runLevelReview(month, true);
  await audit(db, admin.id, "level_review_run_by_hand", "settings", 1, "Test mode", { month, ...result });
  res.json(RunLevelReviewNowResponse.parse({ month, ...result }));
});

// ---------- Administrator: perks ----------

async function adminPerkView(perk: Perk) {
  const start = monthStart(harareMonth());
  const [[all], [month]] = await Promise.all([
    db.select({ count: sql<number>`count(*)` }).from(perkClaimsTable).where(eq(perkClaimsTable.perkId, perk.id)),
    db.select({ count: sql<number>`count(*)` }).from(perkClaimsTable).where(and(eq(perkClaimsTable.perkId, perk.id), gte(perkClaimsTable.createdAt, start))),
  ]);
  return {
    id: perk.id,
    partner: perk.partner,
    offer: perk.offer,
    levels: perk.levels,
    howToClaim: perk.howToClaim,
    startsOn: perk.startsOn,
    endsOn: perk.endsOn,
    ended: perk.endedAt !== null || perk.endsOn < today(),
    claims: Number(all?.count ?? 0),
    claimsThisMonth: Number(month?.count ?? 0),
  };
}

router.get("/admin/perks", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const perks = await db.select().from(perksTable).orderBy(desc(perksTable.createdAt));
  res.json(ListAdminPerksResponse.parse(await Promise.all(perks.map(adminPerkView))));
});

function perkValues(input: { partner: string; offer: string; levels: number[]; howToClaim: string; startsOn: Date | string; endsOn: Date | string }) {
  return {
    partner: input.partner.trim(),
    offer: input.offer.trim(),
    levels: [...new Set(input.levels)].sort(),
    howToClaim: input.howToClaim.trim(),
    startsOn: toDateString(input.startsOn),
    endsOn: toDateString(input.endsOn),
  };
}

router.post("/admin/perks", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const parsed = CreatePerkBody.safeParse(req.body);
  if (!parsed.success) return bad(res, "Fill in every field and choose at least one level.");
  const values = perkValues(parsed.data);
  if (values.endsOn < values.startsOn) return bad(res, "The end date must be after the start date.");
  const [perk] = await db.insert(perksTable).values(values).returning();
  if (!perk) return bad(res, "The perk could not be added.", 500);
  await audit(db, admin.id, "perk_added", "perk", perk.id, null, values);
  res.status(201).json(CreatePerkResponse.parse(await adminPerkView(perk)));
});

router.put("/admin/perks/:id", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const params = UpdatePerkParams.safeParse(req.params);
  const parsed = UpdatePerkBody.safeParse(req.body);
  if (!params.success || !parsed.success) return bad(res, "Fill in every field and choose at least one level.");
  const values = perkValues(parsed.data);
  if (values.endsOn < values.startsOn) return bad(res, "The end date must be after the start date.");
  const [perk] = await db.update(perksTable).set({ ...values, updatedAt: new Date() }).where(eq(perksTable.id, params.data.id)).returning();
  if (!perk) return bad(res, "Perk not found.", 404);
  await audit(db, admin.id, "perk_edited", "perk", perk.id, parsed.data.reason?.trim() || null, values);
  res.json(UpdatePerkResponse.parse(await adminPerkView(perk)));
});

router.post("/admin/perks/:id/end", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const params = EndPerkParams.safeParse(req.params);
  if (!params.success) return bad(res, params.error.message);
  const [perk] = await db.update(perksTable).set({ endedAt: new Date(), updatedAt: new Date() }).where(eq(perksTable.id, params.data.id)).returning();
  if (!perk) return bad(res, "Perk not found.", 404);
  await audit(db, admin.id, "perk_ended", "perk", perk.id, null);
  res.json(EndPerkResponse.parse(await adminPerkView(perk)));
});

export default router;
