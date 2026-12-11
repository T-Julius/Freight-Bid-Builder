import { and, desc, eq, sql } from "drizzle-orm";
import {
  bidsTable,
  db,
  jobsTable,
  ledgerTable,
  loadsTable,
  settingsTable,
  trucksTable,
  usersTable,
  type Bid,
  type Job,
  type Load,
} from "@workspace/db";
import { DEFAULT_TRUCK_CLASSES, type TruckClass } from "./freightMath";
import { bidRatesTable, ratingsTable } from "@workspace/db";
import { firstLookUntil, levelNameFor, programSettings } from "./program";

export async function platformSettings() {
  let [settings] = await db.select().from(settingsTable).limit(1);
  if (!settings) {
    [settings] = await db.insert(settingsTable).values({ id: 1, truckClasses: DEFAULT_TRUCK_CLASSES }).returning();
  }
  return settings;
}

export function publicSettings(settings: Awaited<ReturnType<typeof platformSettings>>) {
  return {
    commissionPercent: settings.commissionPercent,
    minimumCommissionCents: settings.minimumCommissionCents,
    bookingDepositCents: settings.bookingDepositCents,
    graceMinutes: settings.graceMinutes,
    dieselPriceCentsPerLitre: settings.dieselPriceCentsPerLitre,
    marginPercent: settings.marginPercent,
    roadFactor: settings.roadFactor,
    returnShare: settings.returnShare,
    truckClasses: settings.truckClasses.length ? settings.truckClasses : DEFAULT_TRUCK_CLASSES,
  };
}

export function registeredPayloadTonnes(
  truck: { truckClass: string; payloadTonnes: number | null } | undefined,
  classes: TruckClass[],
): number | null {
  if (!truck) return null;
  return truck.payloadTonnes ?? classes.find((entry) => entry.name === truck.truckClass)?.payloadTonnes ?? null;
}

export async function accountBalanceCents(userId: number, account: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${ledgerTable.amountCents}), 0)` })
    .from(ledgerTable)
    .where(and(eq(ledgerTable.userId, userId), eq(ledgerTable.account, account)));
  return Number(row?.total ?? 0);
}

export async function walletSummary(userId: number) {
  const [entries, walletCents, bidReserveCents, holdCents] = await Promise.all([
    db.select().from(ledgerTable).where(eq(ledgerTable.userId, userId)).orderBy(desc(ledgerTable.createdAt)).limit(30),
    accountBalanceCents(userId, "wallet"),
    accountBalanceCents(userId, "bid_reserved"),
    accountBalanceCents(userId, "commission_hold"),
  ]);
  return {
    balanceCents: walletCents + bidReserveCents + holdCents,
    holdCents,
    openBidReserveCents: bidReserveCents,
    availableCents: walletCents,
    entries: entries.map((entry) => ({
      id: entry.id,
      amountCents: entry.amountCents,
      description: entry.description,
      createdAt: entry.createdAt,
    })),
  };
}

export async function transfer(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  fromUserId: number | null,
  fromAccount: string,
  toUserId: number | null,
  toAccount: string,
  amountCents: number,
  description: string,
  referenceType: string,
  referenceId: number | null,
): Promise<void> {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new Error("Ledger transfers must be a positive whole-cent amount.");
  }
  await tx.insert(ledgerTable).values([
    { userId: fromUserId, account: fromAccount, amountCents: -amountCents, description, referenceType, referenceId },
    { userId: toUserId, account: toAccount, amountCents, description, referenceType, referenceId },
  ]);
}

export async function loadView(load: Load) {
  const [shipper] = await db.select().from(usersTable).where(eq(usersTable.id, load.shipperId)).limit(1);
  const [countRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(bidsTable)
    .where(eq(bidsTable.loadId, load.id));
  return {
    id: load.id,
    shipperId: load.shipperId,
    shipperName: shipper?.name ?? "Shipper",
    pickup: load.pickup,
    pickupLat: load.pickupLat,
    pickupLng: load.pickupLng,
    dropoff: load.dropoff,
    dropoffLat: load.dropoffLat,
    dropoffLng: load.dropoffLng,
    distanceKm: load.distanceKm,
    pickupAt: load.pickupAt.toISOString(),
    category: load.category,
    weightTonnes: load.weightTonnes,
    itemCount: load.itemCount,
    loadingHelp: load.loadingHelp,
    photos: load.photos,
    requiredClass: load.requiredClass,
    offerCents: load.offerCents,
    minimumCents: load.minimumCents,
    fuelLitres: load.fuelLitres,
    fuelCostCents: load.fuelCostCents,
    status: load.status,
    bidCount: Number(countRow?.count ?? 0),
    createdAt: load.createdAt,
    firstLookUntil: load.status === "bidding" ? firstLookUntil(load, await programSettings())?.toISOString() ?? null : null,
  };
}

export async function bidView(bid: Bid, viewer?: { id: number; role: string }) {
  const [operator] = await db.select().from(usersTable).where(eq(usersTable.id, bid.operatorId)).limit(1);
  const [truck] = bid.truckId
    ? await db.select().from(trucksTable).where(eq(trucksTable.id, bid.truckId)).limit(1)
    : [];
  const settings = await platformSettings();
  const [[ratings], [rate], levelName] = await Promise.all([
    db.select({ avg: sql<number | null>`avg(${ratingsTable.stars})`, count: sql<number>`count(*)` })
      .from(ratingsTable).where(eq(ratingsTable.operatorId, bid.operatorId)),
    db.select().from(bidRatesTable).where(eq(bidRatesTable.bidId, bid.id)).limit(1),
    operator ? levelNameFor(operator) : Promise.resolve(null),
  ]);
  const ratingsCount = Number(ratings?.count ?? 0);
  // Only the driver who placed the bid and the administrator see FreightBid's fee on it.
  const showFee = viewer !== undefined && (viewer.id === bid.operatorId || viewer.role === "admin");
  return {
    id: bid.id,
    levelName,
    averageStars: ratingsCount > 0 && ratings?.avg !== null ? Math.round(Number(ratings?.avg) * 10) / 10 : null,
    ratingsCount,
    feeCents: showFee ? bid.commissionCents : null,
    feePercent: showFee ? rate?.feePercent ?? null : null,
    loadId: bid.loadId,
    operatorId: bid.operatorId,
    operatorName: operator?.name ?? "Operator",
    truckId: bid.truckId,
    truckClass: truck?.truckClass ?? "Truck",
    truckPayloadTonnes: registeredPayloadTonnes(truck, settings.truckClasses),
    truckDescription: bid.truckDescription,
    truckPhoto: truck?.photoUrl ?? null,
    priceCents: bid.priceCents,
    etaHours: bid.etaHours,
    reliabilityScore: operator?.reliabilityScore ?? 80,
    completedJobs: operator?.completedJobs ?? 0,
    status: bid.status,
    createdAt: bid.createdAt,
  };
}

export async function jobView(job: Job, viewerId: number, viewer?: { id: number; role: string }) {
  const [load] = await db.select().from(loadsTable).where(eq(loadsTable.id, job.loadId)).limit(1);
  const [bid] = await db.select().from(bidsTable).where(eq(bidsTable.id, job.bidId)).limit(1);
  const [shipper] = await db.select().from(usersTable).where(eq(usersTable.id, job.shipperId)).limit(1);
  const [operator] = await db.select().from(usersTable).where(eq(usersTable.id, job.operatorId)).limit(1);
  if (!load || !bid) throw new Error("Job references unavailable freight records.");
  const participant = viewerId === job.shipperId || viewerId === job.operatorId;
  return {
    id: job.id,
    load: await loadView(load),
    bid: await bidView(bid, viewer ?? { id: viewerId, role: "" }),
    status: job.status,
    shipperPhone: participant && viewerId === job.operatorId ? shipper?.phone ?? null : null,
    operatorPhone: participant && viewerId === job.shipperId ? operator?.phone ?? null : null,
    deliveryCode: viewerId === job.shipperId ? job.deliveryCode : null,
    depositCents: job.depositCents,
    holdCents: job.holdCents,
    acceptedAt: job.acceptedAt,
    updatedAt: job.updatedAt,
  };
}

export async function userJobs(userId: number) {
  const jobs = await db
    .select()
    .from(jobsTable)
    .where(sql`${jobsTable.shipperId} = ${userId} OR ${jobsTable.operatorId} = ${userId}`)
    .orderBy(desc(jobsTable.updatedAt));
  return Promise.all(jobs.map((job) => jobView(job, userId)));
}
