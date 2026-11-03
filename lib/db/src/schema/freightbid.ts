import { pgTable, serial, text, integer, boolean, real, timestamp, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const usersTable = pgTable("freightbid_users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull(),
  phone: text("phone"),
  reliabilityScore: integer("reliability_score").notNull().default(80),
  completedJobs: integer("completed_jobs").notNull().default(0),
  operatorApproved: boolean("operator_approved").notNull().default(false),
  strikes: integer("strikes").notNull().default(0),
  suspendedUntil: timestamp("suspended_until", { withTimezone: true }),
  createdAt: createdAt(),
});

export const sessionsTable = pgTable("freightbid_sessions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

export const uploadsTable = pgTable("freightbid_uploads", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  objectPath: text("object_path").notNull().unique(),
  name: text("name").notNull(),
  size: integer("size").notNull(),
  contentType: text("content_type").notNull(),
  latitude: real("latitude"),
  longitude: real("longitude"),
  createdAt: createdAt(),
});

export const trucksTable = pgTable("freightbid_trucks", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  truckClass: text("truck_class").notNull(),
  payloadTonnes: real("payload_tonnes"),
  description: text("description").notNull(),
  plate: text("plate").notNull(),
  photoUrl: text("photo_url"),
  documents: text("documents").array().notNull().default([]),
  createdAt: createdAt(),
});

export const loadsTable = pgTable("freightbid_loads", {
  id: serial("id").primaryKey(),
  shipperId: integer("shipper_id").notNull().references(() => usersTable.id),
  pickup: text("pickup").notNull(),
  pickupLat: real("pickup_lat").notNull(),
  pickupLng: real("pickup_lng").notNull(),
  dropoff: text("dropoff").notNull(),
  dropoffLat: real("dropoff_lat").notNull(),
  dropoffLng: real("dropoff_lng").notNull(),
  distanceKm: real("distance_km").notNull(),
  pickupAt: timestamp("pickup_at", { withTimezone: true }).notNull(),
  category: text("category").notNull(),
  weightTonnes: real("weight_tonnes").notNull(),
  itemCount: integer("item_count").notNull(),
  loadingHelp: boolean("loading_help").notNull(),
  photos: text("photos").array().notNull().default([]),
  requiredClass: text("required_class").notNull(),
  offerCents: integer("offer_cents").notNull(),
  minimumCents: integer("minimum_cents").notNull(),
  fuelLitres: real("fuel_litres").notNull(),
  fuelCostCents: integer("fuel_cost_cents").notNull(),
  status: text("status").notNull().default("bidding"),
  createdAt: createdAt(),
});

export const bidsTable = pgTable("freightbid_bids", {
  id: serial("id").primaryKey(),
  loadId: integer("load_id").notNull().references(() => loadsTable.id),
  operatorId: integer("operator_id").notNull().references(() => usersTable.id),
  truckId: integer("truck_id").references(() => trucksTable.id),
  truckDescription: text("truck_description").notNull(),
  priceCents: integer("price_cents").notNull(),
  etaHours: integer("eta_hours").notNull(),
  commissionCents: integer("commission_cents").notNull(),
  reserveCents: integer("reserve_cents").notNull(),
  status: text("status").notNull().default("open"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

export const jobsTable = pgTable("freightbid_jobs", {
  id: serial("id").primaryKey(),
  loadId: integer("load_id").notNull().references(() => loadsTable.id),
  bidId: integer("bid_id").notNull().references(() => bidsTable.id),
  shipperId: integer("shipper_id").notNull().references(() => usersTable.id),
  operatorId: integer("operator_id").notNull().references(() => usersTable.id),
  status: text("status").notNull().default("accepted"),
  deliveryCode: text("delivery_code").notNull(),
  depositCents: integer("deposit_cents").notNull(),
  holdCents: integer("hold_cents").notNull(),
  acceptedAt: createdAt(),
  pickupPhotos: text("pickup_photos").array().notNull().default([]),
  deliveryPhotos: text("delivery_photos").array().notNull().default([]),
  disputedBy: integer("disputed_by").references(() => usersTable.id),
  disputeReason: text("dispute_reason"),
  disputeResolution: text("dispute_resolution"),
  rated: boolean("rated").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const ledgerTable = pgTable("freightbid_ledger", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").references(() => usersTable.id),
  account: text("account").notNull(),
  amountCents: integer("amount_cents").notNull(),
  description: text("description").notNull(),
  referenceType: text("reference_type").notNull(),
  referenceId: integer("reference_id"),
  createdAt: createdAt(),
});

export const ratingsTable = pgTable("freightbid_ratings", {
  id: serial("id").primaryKey(),
  jobId: integer("job_id").notNull().references(() => jobsTable.id),
  shipperId: integer("shipper_id").notNull().references(() => usersTable.id),
  operatorId: integer("operator_id").notNull().references(() => usersTable.id),
  stars: integer("stars").notNull(),
  comment: text("comment").notNull().default(""),
  createdAt: createdAt(),
});

export const settingsTable = pgTable("freightbid_settings", {
  id: integer("id").primaryKey().default(1),
  commissionPercent: real("commission_percent").notNull().default(10),
  minimumCommissionCents: integer("minimum_commission_cents").notNull().default(200),
  bookingDepositCents: integer("booking_deposit_cents").notNull().default(300),
  graceMinutes: integer("grace_minutes").notNull().default(10),
  dieselPriceCentsPerLitre: integer("diesel_price_cents_per_litre").notNull().default(204),
  marginPercent: real("margin_percent").notNull().default(30),
  roadFactor: real("road_factor").notNull().default(1.15),
  returnShare: real("return_share").notNull().default(1),
  truckClasses: jsonb("truck_classes").$type<Array<{ name: string; payloadTonnes: number; emptyLitresPer100km: number; fullLitresPer100km: number; minimumFareCents: number }>>().notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertUserSchema = createInsertSchema(usersTable).omit({ id: true, createdAt: true });
export const insertLoadSchema = createInsertSchema(loadsTable).omit({ id: true, createdAt: true });
export const insertBidSchema = createInsertSchema(bidsTable).omit({ id: true, createdAt: true });
export const insertJobSchema = createInsertSchema(jobsTable).omit({ id: true, acceptedAt: true, updatedAt: true });
export const insertLedgerSchema = createInsertSchema(ledgerTable).omit({ id: true, createdAt: true });
export const insertRatingSchema = createInsertSchema(ratingsTable).omit({ id: true, createdAt: true });
export type User = typeof usersTable.$inferSelect;
export type Load = typeof loadsTable.$inferSelect;
export type Bid = typeof bidsTable.$inferSelect;
export type Job = typeof jobsTable.$inferSelect;
export type LedgerEntry = typeof ledgerTable.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;
