// Shared rules for sales agents, driver levels and first look at new loads.
import { randomInt } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import {
  agentEarningsTable,
  agentFlagsTable,
  agentLinksTable,
  agentsTable,
  auditLogTable,
  bidsTable,
  db,
  driverLevelsTable,
  jobsTable,
  levelReviewsTable,
  noticesTable,
  programSettingsTable,
  ratingsTable,
  usersTable,
  type Agent,
  type Job,
  type LevelConfig,
  type LevelRule,
  type Load,
  type User,
} from "@workspace/db";
import { platformSettings, transfer } from "./marketplace";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Db = typeof db | Tx;

export const DEFAULT_LEVEL_NAMES = ["Standard", "Trusted", "Pro", "Top"];

const blankRule = (name: string): LevelRule => ({
  name,
  minStars: null,
  minRatings: null,
  minJobs: null,
  minJobValueCents: null,
  minReliability: null,
  feePercent: null,
});

export const DEFAULT_LEVEL_CONFIG: LevelConfig = {
  windowDays: 90,
  lowestFeePercent: null,
  levels: DEFAULT_LEVEL_NAMES.map(blankRule),
};

export const AGENT_RULES = [
  "You work for yourself. You are not a FreightBid employee, and you earn by commission only.",
  "Tell everyone you sign up, plainly, that you earn a commission when they use FreightBid.",
  "Never promise a driver a level of income or a number of jobs.",
  "Never take money or any favour from anyone in return for signing them up.",
  "Only sign up real drivers and customers who mean to use FreightBid, and never create jobs to earn a reward.",
  "Do not use your own code on an account of your own. If you also drive, open a separate driver account without your code.",
  "Keep what you learn about the people you sign up private. You will see names, areas and progress only.",
  "FreightBid can hold or cancel earnings and end your agent account if these rules are broken.",
];

// Zimbabwe is on UTC+2 all year, so months and review days follow Harare time.
const HARARE_OFFSET_MS = 2 * 60 * 60 * 1000;
export function harareMonth(date = new Date()): string {
  return new Date(date.getTime() + HARARE_OFFSET_MS).toISOString().slice(0, 7);
}
export function monthStart(month: string): Date {
  return new Date(new Date(`${month}-01T00:00:00Z`).getTime() - HARARE_OFFSET_MS);
}
export function nextMonth(month: string): string {
  const [year, mon] = month.split("-").map(Number) as [number, number];
  return mon === 12 ? `${year + 1}-01` : `${year}-${String(mon + 1).padStart(2, "0")}`;
}
function previousMonth(month: string): string {
  const [year, mon] = month.split("-").map(Number) as [number, number];
  return mon === 1 ? `${year - 1}-12` : `${year}-${String(mon - 1).padStart(2, "0")}`;
}
/**
 * Starting level figures, measured over the last 90 days. Fees step down by one point a level and
 * never go below 7%, so every job still covers payment costs and an agent's share of the fee.
 * The minimum fee per job ($2 by default) still applies at every level. Admin can change all of
 * these under Admin, Levels; changes made there start at the next monthly review.
 */
export const STARTING_LEVEL_CONFIG: LevelConfig = {
  windowDays: 90,
  lowestFeePercent: 7,
  levels: [
    blankRule("Standard"),
    { name: "Trusted", minStars: 4.2, minRatings: 5, minJobs: 8, minJobValueCents: 200_000, minReliability: 85, feePercent: 9 },
    { name: "Pro", minStars: 4.5, minRatings: 12, minJobs: 20, minJobValueCents: 600_000, minReliability: 90, feePercent: 8 },
    { name: "Top", minStars: 4.7, minRatings: 25, minJobs: 40, minJobValueCents: 1_500_000, minReliability: 95, feePercent: 7 },
  ],
};

export function nextReviewOn(date = new Date()): string {
  return `${nextMonth(harareMonth(date))}-01`;
}
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setUTCMonth(result.getUTCMonth() + months);
  return result;
}
export const dateOnly = (date: Date) => new Date(date.getTime() + HARARE_OFFSET_MS).toISOString().slice(0, 10);

export async function programSettings(conn: Db = db) {
  let [settings] = await conn.select().from(programSettingsTable).limit(1);
  if (!settings) {
    await conn.insert(programSettingsTable).values({ id: 1, levelConfig: STARTING_LEVEL_CONFIG }).onConflictDoNothing();
    [settings] = await conn.select().from(programSettingsTable).limit(1);
  }
  if (!settings) throw new Error("Programme settings could not be loaded.");
  // Fill in the starting figures once, if no level has ever been opened. Nobody is above Standard
  // yet, so this moves no driver; levels are first worked out at the next monthly review.
  const neverSet = ![settings.levelConfig, settings.nextLevelConfig].some((config) => normaliseConfig(config).levels.slice(1).some(levelIsOpen));
  if (neverSet) {
    const [done] = await conn.select({ id: auditLogTable.id }).from(auditLogTable).where(eq(auditLogTable.action, "starting_level_figures_set")).limit(1);
    if (!done) {
      await conn.update(programSettingsTable).set({ levelConfig: STARTING_LEVEL_CONFIG, updatedAt: new Date() }).where(eq(programSettingsTable.id, settings.id));
      await audit(conn, null, "starting_level_figures_set", "settings", settings.id, "Starting level figures", { config: STARTING_LEVEL_CONFIG });
      settings = { ...settings, levelConfig: STARTING_LEVEL_CONFIG };
    }
  }
  return { ...settings, levelConfig: normaliseConfig(settings.levelConfig) };
}

export function normaliseConfig(config: LevelConfig | null | undefined): LevelConfig {
  if (!config || !Array.isArray(config.levels) || config.levels.length !== 4) return DEFAULT_LEVEL_CONFIG;
  return {
    windowDays: config.windowDays === 30 ? 30 : 90,
    lowestFeePercent: config.lowestFeePercent ?? null,
    levels: config.levels.map((rule, index) => ({ ...blankRule(DEFAULT_LEVEL_NAMES[index] ?? `Level ${index + 1}`), ...rule })),
  };
}

export async function audit(
  conn: Db,
  actorId: number | null,
  action: string,
  subjectType: string,
  subjectId: number | null,
  reason: string | null,
  details: Record<string, unknown> = {},
) {
  await conn.insert(auditLogTable).values({ actorId, action, subjectType, subjectId, reason, details });
}

// ---------- Driver levels ----------

/** A level above Standard can be reached only once every one of its figures has been filled in. */
export function levelIsOpen(rule: LevelRule | undefined): boolean {
  if (!rule) return false;
  return [rule.minStars, rule.minRatings, rule.minJobs, rule.minJobValueCents, rule.minReliability].every((value) => value !== null && value !== undefined);
}

export function feePercentFor(config: LevelConfig, level: number, standardPercent: number): number {
  const rule = config.levels[level];
  const chosen = level > 0 && rule?.feePercent !== null && rule?.feePercent !== undefined ? rule.feePercent : standardPercent;
  return Math.max(chosen, config.lowestFeePercent ?? 0);
}

export type DriverStats = { averageStars: number | null; ratings: number; jobs: number; jobValueCents: number; reliability: number };

export async function driverStats(user: Pick<User, "id" | "reliabilityScore">, windowDays: number, until = new Date(), conn: Db = db): Promise<DriverStats> {
  const since = new Date(until.getTime() - windowDays * 24 * 60 * 60 * 1000);
  const [[rating], [jobs]] = await Promise.all([
    conn.select({ avg: sql<number | null>`avg(${ratingsTable.stars})`, count: sql<number>`count(*)` })
      .from(ratingsTable)
      .where(and(eq(ratingsTable.operatorId, user.id), gte(ratingsTable.createdAt, since), lte(ratingsTable.createdAt, until))),
    conn.select({ count: sql<number>`count(*)`, value: sql<number>`coalesce(sum(${bidsTable.priceCents}), 0)` })
      .from(jobsTable)
      .innerJoin(bidsTable, eq(bidsTable.id, jobsTable.bidId))
      .where(and(eq(jobsTable.operatorId, user.id), eq(jobsTable.status, "delivered"), gte(jobsTable.updatedAt, since), lte(jobsTable.updatedAt, until))),
  ]);
  const count = Number(rating?.count ?? 0);
  return {
    averageStars: count > 0 && rating?.avg !== null ? Math.round(Number(rating?.avg) * 100) / 100 : null,
    ratings: count,
    jobs: Number(jobs?.count ?? 0),
    jobValueCents: Number(jobs?.value ?? 0),
    reliability: user.reliabilityScore,
  };
}

export function meetsRule(rule: LevelRule, stats: DriverStats): boolean {
  if (!levelIsOpen(rule)) return false;
  return (stats.averageStars ?? 0) >= (rule.minStars ?? 0)
    && stats.ratings >= (rule.minRatings ?? 0)
    && stats.jobs >= (rule.minJobs ?? 0)
    && stats.jobValueCents >= (rule.minJobValueCents ?? 0)
    && stats.reliability >= (rule.minReliability ?? 0);
}

export function targetLevel(config: LevelConfig, stats: DriverStats): number {
  for (let level = 3; level >= 1; level -= 1) {
    const rule = config.levels[level];
    if (rule && meetsRule(rule, stats)) return level;
  }
  return 0;
}

export function gapsTo(rule: LevelRule, stats: DriverStats): string[] {
  const gaps: string[] = [];
  if (rule.minStars !== null && (stats.averageStars ?? 0) < rule.minStars) gaps.push(`Average rating of ${rule.minStars} stars (you have ${stats.averageStars ?? "no ratings yet"})`);
  if (rule.minRatings !== null && stats.ratings < rule.minRatings) gaps.push(`${rule.minRatings - stats.ratings} more rating${rule.minRatings - stats.ratings === 1 ? "" : "s"}`);
  if (rule.minJobs !== null && stats.jobs < rule.minJobs) gaps.push(`${rule.minJobs - stats.jobs} more completed job${rule.minJobs - stats.jobs === 1 ? "" : "s"}`);
  if (rule.minJobValueCents !== null && stats.jobValueCents < rule.minJobValueCents) gaps.push(`$${((rule.minJobValueCents - stats.jobValueCents) / 100).toFixed(2)} more in completed job value`);
  if (rule.minReliability !== null && stats.reliability < rule.minReliability) gaps.push(`Reliability score of ${rule.minReliability} (you have ${stats.reliability})`);
  return gaps;
}

const reviewedMonths = new Set<string>();

/** Runs the monthly review once, the first time anything needs levels in a new month. */
export async function ensureMonthlyReview(): Promise<void> {
  const month = harareMonth();
  if (reviewedMonths.has(month)) return;
  const [existing] = await db.select({ id: levelReviewsTable.id }).from(levelReviewsTable).where(eq(levelReviewsTable.month, month)).limit(1);
  if (!existing) await runLevelReview(month, false);
  reviewedMonths.add(month);
}

export async function runLevelReview(month: string, force: boolean): Promise<{ drivers: number; changed: number }> {
  return db.transaction(async (tx) => {
    const settings = await programSettings(tx);
    const previousConfig = settings.levelConfig;
    const config = normaliseConfig(settings.nextLevelConfig ?? settings.levelConfig);
    if (force) {
      await tx.insert(levelReviewsTable).values({ month, config })
        .onConflictDoUpdate({ target: levelReviewsTable.month, set: { config, createdAt: new Date() } });
    } else {
      const inserted = await tx.insert(levelReviewsTable).values({ month, config }).onConflictDoNothing().returning();
      if (!inserted.length) return { drivers: 0, changed: 0 };
    }
    await tx.update(programSettingsTable).set({ levelConfig: config, nextLevelConfig: null, updatedAt: new Date() }).where(eq(programSettingsTable.id, 1));
    const platform = await platformSettings();
    const rateTableChanged = JSON.stringify(previousConfig) !== JSON.stringify(config);
    const drivers = await tx.select().from(usersTable).where(eq(usersTable.role, "operator"));
    const now = new Date();
    let changed = 0;
    for (const driver of drivers) {
      const [current] = await tx.select().from(driverLevelsTable)
        .where(and(eq(driverLevelsTable.userId, driver.id), eq(driverLevelsTable.month, month))).limit(1);
      const [earlier] = await tx.select().from(driverLevelsTable)
        .where(and(eq(driverLevelsTable.userId, driver.id), sql`${driverLevelsTable.month} < ${month}`))
        .orderBy(desc(driverLevelsTable.month)).limit(1);
      const previous = force && current ? current.level : earlier?.level ?? 0;
      const stats = await driverStats(driver, config.windowDays, now, tx);
      const target = targetLevel(config, stats);
      const suspended = Boolean(driver.suspendedUntil && driver.suspendedUntil > now);
      const level = suspended ? 0 : target >= previous ? target : previous - 1;
      const name = config.levels[level]?.name ?? DEFAULT_LEVEL_NAMES[level];
      const fee = feePercentFor(config, level, platform.commissionPercent);
      let reason: string;
      if (suspended) reason = `Your account is suspended, so you are at ${name} until the next review.`;
      else if (level > previous) reason = `Your numbers for the last ${config.windowDays} days met the ${name} level.`;
      else if (level < previous) reason = `Your numbers for the last ${config.windowDays} days were below the ${config.levels[previous]?.name ?? "previous"} level. A driver moves down at most one level at each review.`;
      else reason = `You stay at ${name}.`;
      const values = { userId: driver.id, month, level, previousLevel: previous, reason, stats: { ...stats, averageStars: stats.averageStars ?? 0 } };
      await tx.insert(driverLevelsTable).values(values)
        .onConflictDoUpdate({ target: [driverLevelsTable.userId, driverLevelsTable.month], set: values });
      if (level !== previous) {
        changed += 1;
        await tx.insert(noticesTable).values({
          userId: driver.id,
          title: level > previous ? `Your level is now ${name}` : `Your level has moved to ${name}`,
          body: `${reason} Your FreightBid fee on new bids is now ${fee}% (with the usual minimum per job). Bids you already placed keep the rate they were placed at.`,
        });
      } else if (rateTableChanged) {
        await tx.insert(noticesTable).values({
          userId: driver.id,
          title: "The FreightBid rate table has changed",
          body: `New level figures and fees started at this review. You are at ${name}, and your fee on new bids is ${fee}%. Open Fees and levels to see the full table.`,
        });
      }
    }
    await audit(tx, null, force ? "level_review_run_in_test_mode" : "level_review_run", "level_review", null, null, { month, drivers: drivers.length, changed });
    return { drivers: drivers.length, changed };
  });
}

/** The driver's level for this month. A suspended driver is at Standard. */
export async function currentLevel(user: Pick<User, "id" | "suspendedUntil">, conn: Db = db): Promise<number> {
  if (user.suspendedUntil && user.suspendedUntil > new Date()) return 0;
  const [row] = await conn.select({ level: driverLevelsTable.level }).from(driverLevelsTable)
    .where(and(eq(driverLevelsTable.userId, user.id), eq(driverLevelsTable.month, harareMonth()))).limit(1);
  return row?.level ?? 0;
}

/** Called when a driver is suspended: they drop to Standard at once until the next review. */
export async function dropToStandard(tx: Tx, userId: number): Promise<void> {
  const month = harareMonth();
  const [row] = await tx.select().from(driverLevelsTable).where(and(eq(driverLevelsTable.userId, userId), eq(driverLevelsTable.month, month))).limit(1);
  if (row && row.level > 0) {
    await tx.update(driverLevelsTable).set({ level: 0, reason: "Your account was suspended, so you are at Standard until the next review." }).where(eq(driverLevelsTable.id, row.id));
    await tx.insert(noticesTable).values({
      userId,
      title: "Your level has moved to Standard",
      body: "Your account was suspended, so you are at the Standard level and fee until the next monthly review.",
    });
  }
}

export async function feeRateFor(user: Pick<User, "id" | "suspendedUntil">, conn: Db = db) {
  const [settings, platform] = await Promise.all([programSettings(conn), platformSettings()]);
  const level = await currentLevel(user, conn);
  const config = settings.levelConfig;
  return {
    level,
    levelName: config.levels[level]?.name ?? DEFAULT_LEVEL_NAMES[level] ?? "Standard",
    feePercent: feePercentFor(config, level, platform.commissionPercent),
    standardPercent: platform.commissionPercent,
    minimumFeeCents: platform.minimumCommissionCents,
  };
}

export async function levelNameFor(user: Pick<User, "id" | "suspendedUntil">): Promise<string | null> {
  const level = await currentLevel(user);
  if (level === 0) return null;
  const settings = await programSettings();
  return settings.levelConfig.levels[level]?.name ?? DEFAULT_LEVEL_NAMES[level] ?? null;
}

// ---------- First look ----------

export function firstLookUntil(load: Pick<Load, "createdAt" | "pickupAt">, settings: Awaited<ReturnType<typeof programSettings>>): Date | null {
  if (!settings.firstLookMinutes || settings.firstLookMinutes <= 0 || settings.firstLookLevels.length === 0) return null;
  if (settings.urgentPickupHours !== null && load.pickupAt.getTime() - load.createdAt.getTime() <= settings.urgentPickupHours * 60 * 60 * 1000) return null;
  return new Date(load.createdAt.getTime() + settings.firstLookMinutes * 60 * 1000);
}

/** Drivers outside the chosen levels do not see a load until its first look period ends. */
export async function canSeeDuringFirstLook(user: Pick<User, "id" | "suspendedUntil">, load: Pick<Load, "createdAt" | "pickupAt">, settings?: Awaited<ReturnType<typeof programSettings>>, level?: number): Promise<boolean> {
  const program = settings ?? await programSettings();
  const until = firstLookUntil(load, program);
  if (!until || until <= new Date()) return true;
  const driverLevel = level ?? await currentLevel(user);
  return program.firstLookLevels.includes(driverLevel);
}

// ---------- Agents ----------

export function normalisePhone(phone: string | null | undefined): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.startsWith("263")) return digits.slice(3);
  if (digits.startsWith("0")) return digits.slice(1);
  return digits;
}

export function normaliseEmail(email: string): string {
  const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
  return `${local.split("+")[0]?.replaceAll(".", "")}@${domain}`;
}

export async function generateAgentCode(name: string, conn: Db = db): Promise<string> {
  const letters = (name.replace(/[^a-zA-Z]/g, "").toUpperCase() + "AGNT").slice(0, 4);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = `${letters}${randomInt(100, 1000)}`;
    const [taken] = await conn.select({ id: agentsTable.id }).from(agentsTable).where(eq(agentsTable.code, code)).limit(1);
    if (!taken) return code;
  }
  throw new Error("Could not make a unique agent code. Please try again.");
}

export async function activeAgentByCode(code: string, conn: Db = db) {
  const clean = code.trim().toUpperCase();
  if (!clean) return null;
  const [row] = await conn.select({ agent: agentsTable, user: usersTable }).from(agentsTable)
    .innerJoin(usersTable, eq(usersTable.id, agentsTable.userId))
    .where(eq(agentsTable.code, clean)).limit(1);
  if (!row || row.agent.status !== "active") return null;
  return row;
}

/** Flags any new account whose phone number or email matches an agent's own. Returns the agents it matched. */
export async function flagAgentLookalikes(tx: Tx, user: User): Promise<number[]> {
  const agents = await tx.select({ agent: agentsTable, user: usersTable }).from(agentsTable).innerJoin(usersTable, eq(usersTable.id, agentsTable.userId));
  const phone = normalisePhone(user.phone);
  const email = normaliseEmail(user.email);
  const matched: number[] = [];
  for (const row of agents) {
    const samePhone = phone.length >= 6 && normalisePhone(row.user.phone) === phone;
    const sameEmail = normaliseEmail(row.user.email) === email;
    if (samePhone || sameEmail) {
      matched.push(row.agent.id);
      await tx.insert(agentFlagsTable).values({
        agentId: row.agent.id,
        userId: user.id,
        reason: `New ${user.role === "operator" ? "driver" : "customer"} account ${user.name} has the same ${samePhone ? "phone number" : "email"} as this agent.`,
      });
    }
  }
  return matched;
}

/** Links a new account to the agent whose code it used at sign up. Invalid codes are ignored. */
export async function linkAtSignup(tx: Tx, user: User, code: string | undefined, area: string | undefined): Promise<boolean> {
  const matchedAgents = await flagAgentLookalikes(tx, user);
  if (!code) return false;
  const found = await activeAgentByCode(code, tx);
  if (!found) return false;
  if (matchedAgents.includes(found.agent.id)) return false;
  await tx.insert(agentLinksTable).values({ userId: user.id, agentId: found.agent.id, area: area?.trim() || null, source: "signup" }).onConflictDoNothing();
  return true;
}

const agentCanEarn = (agent: Agent) => agent.status !== "ended";

/**
 * Charges FreightBid's fee when a job is completed. Only the fee agreed at the bid is charged;
 * the rest of the driver's hold goes back to their wallet.
 */
export async function chargeCompletedJobFee(tx: Tx, job: Pick<Job, "id" | "bidId" | "operatorId" | "holdCents">): Promise<number> {
  const [bid] = await tx.select().from(bidsTable).where(eq(bidsTable.id, job.bidId)).limit(1);
  const fee = Math.min(bid?.commissionCents ?? job.holdCents, job.holdCents);
  await transfer(tx, job.operatorId, "commission_hold", null, "platform", fee, "Completed-job platform fee", "commission", job.id);
  if (job.holdCents > fee) {
    await transfer(tx, job.operatorId, "commission_hold", job.operatorId, "wallet", job.holdCents - fee, "Rest of hold released after delivery", "hold_release", job.id);
  }
  return fee;
}

/** Creates agent earnings for a job whose delivery was just confirmed. Runs inside the delivery transaction. */
export async function recordAgentEarnings(tx: Tx, jobId: number): Promise<void> {
  const [job] = await tx.select().from(jobsTable).where(eq(jobsTable.id, jobId)).limit(1);
  if (!job || job.status !== "delivered") return;
  const [bid] = await tx.select().from(bidsTable).where(eq(bidsTable.id, job.bidId)).limit(1);
  if (!bid) return;
  const settings = await programSettings(tx);
  const now = new Date();
  const payableAt = settings.holdingDays !== null ? new Date(now.getTime() + settings.holdingDays * 24 * 60 * 60 * 1000) : null;
  const feeCharged = Math.min(bid.commissionCents, job.holdCents);

  const create = async (agent: Agent, sourceUserId: number, kind: string, amountCents: number, flagReason: string | null, description: string, forJob: number | null) => {
    const [earning] = await tx.insert(agentEarningsTable).values({
      agentId: agent.id,
      sourceUserId,
      kind,
      jobId: forJob,
      amountCents,
      status: "pending",
      flagReason,
      payableAt,
    }).onConflictDoNothing().returning();
    if (!earning) return;
    await transfer(tx, null, "platform", agent.userId, "agent_earnings", amountCents, description, "agent_earning", earning.id);
  };

  // Driver reward: once, when a driver this agent signed up completes the set number of jobs.
  const [driverLink] = await tx.select({ link: agentLinksTable, agent: agentsTable }).from(agentLinksTable)
    .innerJoin(agentsTable, eq(agentsTable.id, agentLinksTable.agentId))
    .where(eq(agentLinksTable.userId, job.operatorId)).limit(1);
  if (driverLink && agentCanEarn(driverLink.agent) && settings.driverRewardCents && settings.driverRewardCents > 0) {
    const [driver] = await tx.select().from(usersTable).where(eq(usersTable.id, job.operatorId)).limit(1);
    // Cancelled jobs and jobs that went to a dispute do not count toward the reward.
    const completed = await tx.select().from(jobsTable)
      .where(and(eq(jobsTable.operatorId, job.operatorId), eq(jobsTable.status, "delivered"), isNull(jobsTable.disputedBy)))
      .orderBy(asc(jobsTable.updatedAt));
    const [already] = await tx.select({ id: agentEarningsTable.id }).from(agentEarningsTable)
      .where(and(eq(agentEarningsTable.kind, "driver_reward"), eq(agentEarningsTable.sourceUserId, job.operatorId))).limit(1);
    if (driver?.operatorApproved && completed.length >= settings.driverRewardJobs && !already) {
      const qualifying = completed.slice(0, settings.driverRewardJobs);
      const customerLinks = await tx.select().from(agentLinksTable)
        .where(inArray(agentLinksTable.userId, qualifying.map((entry) => entry.shipperId)));
      const allSameAgent = qualifying.every((entry) => customerLinks.some((link) => link.userId === entry.shipperId && link.agentId === driverLink.agent.id));
      const [lookalike] = await tx.select({ id: agentFlagsTable.id }).from(agentFlagsTable)
        .where(and(eq(agentFlagsTable.agentId, driverLink.agent.id), eq(agentFlagsTable.userId, job.operatorId))).limit(1);
      const flagReason = allSameAgent
        ? `All ${settings.driverRewardJobs} qualifying jobs were for customers this agent signed up.`
        : lookalike ? "This driver's phone or email matches the agent's own." : null;
      await create(driverLink.agent, job.operatorId, "driver_reward", settings.driverRewardCents, flagReason,
        `Agent driver reward · ${driver.name}`, job.id);
    }
  }

  // Customer fee share: a share of FreightBid's fee on this customer's jobs for a set number of months.
  const [customerLink] = await tx.select({ link: agentLinksTable, agent: agentsTable }).from(agentLinksTable)
    .innerJoin(agentsTable, eq(agentsTable.id, agentLinksTable.agentId))
    .where(eq(agentLinksTable.userId, job.shipperId)).limit(1);
  if (customerLink && agentCanEarn(customerLink.agent) && settings.customerSharePercent && settings.customerSharePercent > 0) {
    const [customer] = await tx.select().from(usersTable).where(eq(usersTable.id, job.shipperId)).limit(1);
    const [first] = await tx.select().from(jobsTable)
      .where(and(eq(jobsTable.shipperId, job.shipperId), eq(jobsTable.status, "delivered")))
      .orderBy(asc(jobsTable.updatedAt)).limit(1);
    if (customer && first) {
      const firstWithinWindow = first.updatedAt.getTime() - customer.createdAt.getTime() <= settings.customerFirstJobDays * 24 * 60 * 60 * 1000;
      const shareEnds = addMonths(first.updatedAt, settings.customerShareMonths);
      const amount = Math.floor((feeCharged * settings.customerSharePercent) / 100);
      if (firstWithinWindow && now <= shareEnds && amount > 0) {
        const [lookalike] = await tx.select({ id: agentFlagsTable.id }).from(agentFlagsTable)
          .where(and(eq(agentFlagsTable.agentId, customerLink.agent.id), eq(agentFlagsTable.userId, job.shipperId))).limit(1);
        await create(customerLink.agent, job.shipperId, "customer_share", amount,
          lookalike ? "This customer's phone or email matches the agent's own." : null,
          `Agent customer fee share · ${customer.name} · job #${job.id}`, job.id);
      }
    }
  }
}

/** Cancels unpaid agent earnings tied to a job that was lost in a dispute. */
export async function cancelEarningsForJob(tx: Tx, jobId: number, reason: string, actorId: number | null): Promise<void> {
  const earnings = await tx.select().from(agentEarningsTable)
    .where(and(eq(agentEarningsTable.jobId, jobId), inArray(agentEarningsTable.status, ["pending", "payable"])));
  for (const earning of earnings) await cancelEarning(tx, earning.id, reason, actorId);
}

export async function cancelEarning(tx: Tx, earningId: number, reason: string, actorId: number | null): Promise<void> {
  const [earning] = await tx.select().from(agentEarningsTable).where(eq(agentEarningsTable.id, earningId)).for("update");
  if (!earning) throw new Error("Earning not found.");
  if (!["pending", "payable"].includes(earning.status)) throw new Error("Only unpaid earnings can be cancelled.");
  const [agent] = await tx.select().from(agentsTable).where(eq(agentsTable.id, earning.agentId)).limit(1);
  if (!agent) throw new Error("Agent not found.");
  await tx.update(agentEarningsTable).set({ status: "cancelled", cancelReason: reason, updatedAt: new Date() }).where(eq(agentEarningsTable.id, earning.id));
  // A cancelled earning is a reverse entry, never a deletion.
  await transfer(tx, agent.userId, "agent_earnings", null, "platform", earning.amountCents, `Agent earning cancelled · ${reason}`, "agent_earning_reversal", earning.id);
  await audit(tx, actorId, "earning_cancelled", "agent_earning", earning.id, reason, { agentId: agent.id, amountCents: earning.amountCents });
}

/** Moves pending earnings to payable once their holding period has passed. Flagged ones wait for the administrator. */
export async function promoteEarnings(): Promise<void> {
  const active = db.select({ id: agentsTable.id }).from(agentsTable).where(ne(agentsTable.status, "suspended"));
  await db.update(agentEarningsTable)
    .set({ status: "payable", updatedAt: new Date() })
    .where(and(
      eq(agentEarningsTable.status, "pending"),
      isNull(agentEarningsTable.flagReason),
      lte(agentEarningsTable.payableAt, new Date()),
      inArray(agentEarningsTable.agentId, active),
    ));
}

export function joinPath(code: string) {
  return `/join/${code}`;
}
