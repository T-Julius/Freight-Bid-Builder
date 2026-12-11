// Sales agents, driver levels and partner perks.
// Everything here lives in its own new tables, so the existing marketplace tables stay unchanged.
import { pgTable, serial, text, integer, boolean, real, timestamp, jsonb, uniqueIndex, index } from "drizzle-orm/pg-core";
import { usersTable, jobsTable, bidsTable } from "./freightbid";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export type LevelRule = {
  name: string;
  minStars: number | null;
  minRatings: number | null;
  minJobs: number | null;
  minJobValueCents: number | null;
  minReliability: number | null;
  feePercent: number | null;
};

export type LevelConfig = {
  windowDays: 30 | 90;
  lowestFeePercent: number | null;
  levels: LevelRule[];
};

// One row (id = 1) holding every number the administrator can change for these features.
// Money amounts and percentages start empty, so nothing is paid or discounted until they are set.
export const programSettingsTable = pgTable("freightbid_program_settings", {
  id: integer("id").primaryKey().default(1),
  driverRewardCents: integer("driver_reward_cents"),
  driverRewardJobs: integer("driver_reward_jobs").notNull().default(3),
  holdingDays: integer("holding_days"),
  customerSharePercent: real("customer_share_percent"),
  customerShareMonths: integer("customer_share_months").notNull().default(3),
  customerFirstJobDays: integer("customer_first_job_days").notNull().default(60),
  levelConfig: jsonb("level_config").$type<LevelConfig>(),
  nextLevelConfig: jsonb("next_level_config").$type<LevelConfig>(),
  firstLookLevels: integer("first_look_levels").array().notNull().default([]),
  firstLookMinutes: integer("first_look_minutes"),
  urgentPickupHours: integer("urgent_pickup_hours"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const agentsTable = pgTable("freightbid_agents", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().unique().references(() => usersTable.id),
  code: text("code").notNull().unique(),
  area: text("area").notNull(),
  payoutNumber: text("payout_number").notNull(),
  agreementAcceptedOn: text("agreement_accepted_on").notNull(),
  idDocumentSeen: boolean("id_document_seen").notNull().default(false),
  status: text("status").notNull().default("active"),
  holdPayable: boolean("hold_payable").notNull().default(false),
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  createdAt: createdAt(),
});

// Which agent signed up which driver or customer. One agent per account.
export const agentLinksTable = pgTable("freightbid_agent_links", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().unique().references(() => usersTable.id),
  agentId: integer("agent_id").notNull().references(() => agentsTable.id),
  area: text("area"),
  source: text("source").notNull(),
  createdAt: createdAt(),
}, (table) => [index("freightbid_agent_links_agent_idx").on(table.agentId)]);

export const agentEarningsTable = pgTable("freightbid_agent_earnings", {
  id: serial("id").primaryKey(),
  agentId: integer("agent_id").notNull().references(() => agentsTable.id),
  sourceUserId: integer("source_user_id").notNull().references(() => usersTable.id),
  kind: text("kind").notNull(),
  jobId: integer("job_id").references(() => jobsTable.id),
  amountCents: integer("amount_cents").notNull(),
  status: text("status").notNull().default("pending"),
  flagReason: text("flag_reason"),
  payableAt: timestamp("payable_at", { withTimezone: true }),
  payoutId: integer("payout_id"),
  cancelReason: text("cancel_reason"),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("freightbid_agent_earnings_agent_idx").on(table.agentId),
  uniqueIndex("freightbid_agent_earnings_job_kind_idx").on(table.kind, table.jobId),
]);

export const agentPayoutsTable = pgTable("freightbid_agent_payouts", {
  id: serial("id").primaryKey(),
  agentId: integer("agent_id").notNull().references(() => agentsTable.id),
  amountCents: integer("amount_cents").notNull(),
  payoutNumber: text("payout_number").notNull(),
  reference: text("reference").notNull(),
  paidBy: integer("paid_by").notNull().references(() => usersTable.id),
  createdAt: createdAt(),
});

export const agentComplaintsTable = pgTable("freightbid_agent_complaints", {
  id: serial("id").primaryKey(),
  agentId: integer("agent_id").notNull().references(() => agentsTable.id),
  reportedBy: integer("reported_by").references(() => usersTable.id),
  text: text("text").notNull(),
  note: text("note"),
  createdAt: createdAt(),
});

// Accounts the administrator should look at, such as a sign up whose phone matches the agent's own.
export const agentFlagsTable = pgTable("freightbid_agent_flags", {
  id: serial("id").primaryKey(),
  agentId: integer("agent_id").notNull().references(() => agentsTable.id),
  userId: integer("user_id").references(() => usersTable.id),
  reason: text("reason").notNull(),
  createdAt: createdAt(),
});

// Who changed what, when and why, for agents, levels, perks and account links.
export const auditLogTable = pgTable("freightbid_audit_log", {
  id: serial("id").primaryKey(),
  actorId: integer("actor_id").references(() => usersTable.id),
  action: text("action").notNull(),
  subjectType: text("subject_type").notNull(),
  subjectId: integer("subject_id"),
  reason: text("reason"),
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
});

export const levelReviewsTable = pgTable("freightbid_level_reviews", {
  id: serial("id").primaryKey(),
  month: text("month").notNull().unique(),
  config: jsonb("config").$type<LevelConfig>().notNull(),
  createdAt: createdAt(),
});

export const driverLevelsTable = pgTable("freightbid_driver_levels", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  month: text("month").notNull(),
  level: integer("level").notNull(),
  previousLevel: integer("previous_level").notNull().default(0),
  reason: text("reason").notNull().default(""),
  stats: jsonb("stats").$type<Record<string, number>>().notNull().default({}),
  createdAt: createdAt(),
}, (table) => [uniqueIndex("freightbid_driver_levels_user_month_idx").on(table.userId, table.month)]);

// The rate used on each bid, so a later level change never alters a bid already made.
export const bidRatesTable = pgTable("freightbid_bid_rates", {
  id: serial("id").primaryKey(),
  bidId: integer("bid_id").notNull().unique().references(() => bidsTable.id),
  level: integer("level").notNull(),
  feePercent: real("fee_percent").notNull(),
  standardFeeCents: integer("standard_fee_cents").notNull(),
  createdAt: createdAt(),
});

export const noticesTable = pgTable("freightbid_notices", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  title: text("title").notNull(),
  body: text("body").notNull(),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (table) => [index("freightbid_notices_user_idx").on(table.userId)]);

export const perksTable = pgTable("freightbid_perks", {
  id: serial("id").primaryKey(),
  partner: text("partner").notNull(),
  offer: text("offer").notNull(),
  levels: integer("levels").array().notNull().default([]),
  howToClaim: text("how_to_claim").notNull(),
  startsOn: text("starts_on").notNull(),
  endsOn: text("ends_on").notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const perkClaimsTable = pgTable("freightbid_perk_claims", {
  id: serial("id").primaryKey(),
  perkId: integer("perk_id").notNull().references(() => perksTable.id),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  code: text("code").notNull().unique(),
  level: integer("level").notNull(),
  plate: text("plate").notNull(),
  createdAt: createdAt(),
});

export type Agent = typeof agentsTable.$inferSelect;
export type AgentEarning = typeof agentEarningsTable.$inferSelect;
export type ProgramSettings = typeof programSettingsTable.$inferSelect;
export type Perk = typeof perksTable.$inferSelect;
