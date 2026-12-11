import { Router, type IRouter } from "express";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { bidRatesTable, bidsTable, db, jobsTable, ledgerTable, loadsTable, settingsTable, trucksTable, usersTable } from "@workspace/db";
import {
  CreateTopUpBody,
  CreateTopUpResponse,
  DecideOperatorBody,
  DecideOperatorParams,
  DecideOperatorResponse,
  GetAdminSummaryResponse,
  GetOperatorProfileResponse,
  GetPlatformSettingsResponse,
  GetWalletResponse,
  ListDisputesResponse,
  ListOperatorsResponse,
  UpdateOperatorProfileBody,
  UpdateOperatorProfileResponse,
  ResolveDisputeBody,
  ResolveDisputeParams,
  ResolveDisputeResponse,
  UpdatePlatformSettingsBody,
  UpdatePlatformSettingsResponse,
} from "@workspace/api-zod";
import { requireRole, requireUser } from "../lib/guards";
import { isDemoMode } from "../lib/demo";
import { jobView, platformSettings, publicSettings, registeredPayloadTonnes, transfer, walletSummary } from "../lib/marketplace";
import { cancelEarningsForJob, chargeCompletedJobFee, harareMonth, monthStart, recordAgentEarnings } from "../lib/program";

const router: IRouter = Router();

function operatorTruckView(
  truck: typeof trucksTable.$inferSelect,
  classes: Awaited<ReturnType<typeof platformSettings>>["truckClasses"],
) {
  return {
    id: truck.id,
    truckClass: truck.truckClass,
    payloadTonnes: registeredPayloadTonnes(truck, classes),
    description: truck.description,
    plate: truck.plate,
    photoUrl: truck.photoUrl,
    documents: truck.documents,
  };
}

router.get("/wallet", async (req, res): Promise<void> => {
  const user = await requireUser(req, res);
  if (!user) return;
  res.json(GetWalletResponse.parse(await walletSummary(user.id)));
});

router.post("/wallet/topups", async (req, res): Promise<void> => {
  const user = await requireUser(req, res);
  if (!user) return;
  if (!isDemoMode()) {
    // Real top-ups will be credited only when the payment partner (Mukuru) confirms the money arrived.
    res.status(403).json({ error: "Wallet top-ups are not available yet. Please contact FreightBid support." });
    return;
  }
  const parsed = CreateTopUpBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  await db.transaction(async (tx) => {
    await transfer(
      tx,
      null,
      "platform",
      user.id,
      "wallet",
      parsed.data.amountCents,
      `Test-mode top-up · ${parsed.data.method}`,
      "topup",
      null,
    );
  });
  res.status(201).json(CreateTopUpResponse.parse(await walletSummary(user.id)));
});

router.get("/operator/profile", async (req, res): Promise<void> => {
  const user = await requireRole(req, res, ["operator"]);
  if (!user) return;
  const [trucks, settings] = await Promise.all([
    db.select().from(trucksTable).where(eq(trucksTable.userId, user.id)).orderBy(trucksTable.createdAt),
    platformSettings(),
  ]);
  const truck = trucks[0];
  res.json(GetOperatorProfileResponse.parse({
    truckClass: truck?.truckClass ?? null,
    payloadTonnes: registeredPayloadTonnes(truck, settings.truckClasses),
    truckDescription: truck?.description ?? null,
    plate: truck?.plate ?? null,
    photoUrl: truck?.photoUrl ?? null,
    documents: truck?.documents ?? [],
    trucks: trucks.map((item) => operatorTruckView(item, settings.truckClasses)),
    approved: user.operatorApproved,
  }));
});

router.put("/operator/profile", async (req, res): Promise<void> => {
  const user = await requireRole(req, res, ["operator"]);
  if (!user) return;
  const parsed = UpdateOperatorProfileBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const existing = parsed.data.truckId
    ? (await db.select().from(trucksTable).where(and(
        eq(trucksTable.id, parsed.data.truckId),
        eq(trucksTable.userId, user.id),
      )).limit(1))[0]
    : undefined;
  if (parsed.data.truckId && !existing) {
    res.status(404).json({ error: "Registered truck not found." });
    return;
  }
  let truck;
  if (existing) {
    [truck] = await db.update(trucksTable).set({
      truckClass: parsed.data.truckClass,
      payloadTonnes: parsed.data.payloadTonnes,
      description: parsed.data.truckDescription,
      plate: parsed.data.plate,
      photoUrl: parsed.data.photoUrl ?? null,
      documents: parsed.data.documents,
    }).where(eq(trucksTable.id, existing.id)).returning();
  } else {
    [truck] = await db.insert(trucksTable).values({
      userId: user.id,
      truckClass: parsed.data.truckClass,
      payloadTonnes: parsed.data.payloadTonnes,
      description: parsed.data.truckDescription,
      plate: parsed.data.plate,
      photoUrl: parsed.data.photoUrl ?? null,
      documents: parsed.data.documents,
    }).returning();
  }
  await db.update(usersTable).set({ operatorApproved: false }).where(eq(usersTable.id, user.id));
  const [trucks, settings] = await Promise.all([
    db.select().from(trucksTable).where(eq(trucksTable.userId, user.id)).orderBy(trucksTable.createdAt),
    platformSettings(),
  ]);
  res.json(UpdateOperatorProfileResponse.parse({
    id: user.id,
    name: user.name,
    email: user.email,
    reliabilityScore: user.reliabilityScore,
    completedJobs: user.completedJobs,
    truckClass: truck?.truckClass ?? null,
    payloadTonnes: registeredPayloadTonnes(truck, settings.truckClasses),
    truckDescription: truck?.description ?? null,
    documents: truck?.documents ?? [],
    trucks: trucks.map((item) => operatorTruckView(item, settings.truckClasses)),
    approved: false,
  }));
});

router.get("/admin/summary", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const [[users], [loads], [pending], [disputes], revenue] = await Promise.all([
    db.select({ count: sql<number>`count(*)` }).from(usersTable),
    db.select({ count: sql<number>`count(*)` }).from(loadsTable).where(eq(loadsTable.status, "bidding")),
    db.select({ count: sql<number>`count(*)` }).from(usersTable).where(and(eq(usersTable.role, "operator"), eq(usersTable.operatorApproved, false))),
    db.select({ count: sql<number>`count(*)` }).from(jobsTable).where(eq(jobsTable.status, "disputed")),
    db.select({ createdAt: ledgerTable.createdAt, amountCents: ledgerTable.amountCents })
      .from(ledgerTable)
      .where(and(
        eq(ledgerTable.account, "platform"),
        gte(ledgerTable.amountCents, 0),
        inArray(ledgerTable.referenceType, ["commission", "forfeiture"]),
      )),
  ]);
  const platformRevenue = revenue.filter((entry) => entry.amountCents > 0);
  const recentMap = new Map<string, number>();
  for (const entry of platformRevenue) {
    const date = entry.createdAt.toISOString().slice(0, 10);
    recentMap.set(date, (recentMap.get(date) ?? 0) + entry.amountCents);
  }
  const totalRevenue = platformRevenue.reduce((sum, entry) => sum + entry.amountCents, 0);
  // Agent earnings are paid out of FreightBid's fees, so revenue is shown after them.
  const [[agentEntries], [givenUp]] = await Promise.all([
    db.select({ total: sql<number>`coalesce(sum(${ledgerTable.amountCents}), 0)` }).from(ledgerTable).where(and(
      eq(ledgerTable.account, "platform"),
      inArray(ledgerTable.referenceType, ["agent_earning", "agent_earning_reversal"]),
    )),
    db.select({ total: sql<number>`coalesce(sum(${bidRatesTable.standardFeeCents} - ${bidsTable.commissionCents}), 0)` })
      .from(bidRatesTable)
      .innerJoin(bidsTable, eq(bidsTable.id, bidRatesTable.bidId))
      .innerJoin(jobsTable, eq(jobsTable.bidId, bidsTable.id))
      .where(and(eq(jobsTable.status, "delivered"), gte(jobsTable.updatedAt, monthStart(harareMonth())))),
  ]);
  const agentEarningsCents = -Number(agentEntries?.total ?? 0);
  res.json(GetAdminSummaryResponse.parse({
    users: Number(users?.count ?? 0),
    activeLoads: Number(loads?.count ?? 0),
    pendingOperators: Number(pending?.count ?? 0),
    openDisputes: Number(disputes?.count ?? 0),
    revenueCents: totalRevenue - agentEarningsCents,
    grossRevenueCents: totalRevenue,
    agentEarningsCents,
    feesGivenUpThisMonthCents: Math.max(0, Number(givenUp?.total ?? 0)),
    recentRevenue: [...recentMap].sort(([a], [b]) => a.localeCompare(b)).slice(-7).map(([day, amountCents]) => ({ day, amountCents })),
  }));
});

router.get("/admin/operators", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const settings = await platformSettings();
  const operators = await db.select().from(usersTable).where(eq(usersTable.role, "operator")).orderBy(desc(usersTable.createdAt));
  const list = await Promise.all(operators.map(async (operator) => {
    const trucks = await db.select().from(trucksTable).where(eq(trucksTable.userId, operator.id)).orderBy(trucksTable.createdAt);
    const truck = trucks[0];
    return {
      id: operator.id,
      name: operator.name,
      email: operator.email,
      reliabilityScore: operator.reliabilityScore,
      completedJobs: operator.completedJobs,
      truckClass: truck?.truckClass ?? null,
      payloadTonnes: registeredPayloadTonnes(truck, settings.truckClasses),
      truckDescription: truck?.description ?? null,
      documents: truck?.documents ?? [],
      trucks: trucks.map((item) => operatorTruckView(item, settings.truckClasses)),
      approved: operator.operatorApproved,
    };
  }));
  res.json(ListOperatorsResponse.parse(list));
});

router.post("/admin/operators/:id/decision", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const params = DecideOperatorParams.safeParse(req.params);
  const parsed = DecideOperatorBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: params.success ? "Invalid request body." : params.error.message });
    return;
  }
  const [user] = await db.update(usersTable)
    .set({ operatorApproved: parsed.data.approved })
    .where(and(eq(usersTable.id, params.data.id), eq(usersTable.role, "operator")))
    .returning();
  if (!user) {
    res.status(404).json({ error: "Operator not found." });
    return;
  }
  const [trucks, settings] = await Promise.all([
    db.select().from(trucksTable).where(eq(trucksTable.userId, user.id)).orderBy(trucksTable.createdAt),
    platformSettings(),
  ]);
  const truck = trucks[0];
  res.json(DecideOperatorResponse.parse({
    id: user.id,
    name: user.name,
    email: user.email,
    reliabilityScore: user.reliabilityScore,
    completedJobs: user.completedJobs,
    truckClass: truck?.truckClass ?? null,
    payloadTonnes: registeredPayloadTonnes(truck, settings.truckClasses),
    truckDescription: truck?.description ?? null,
    documents: truck?.documents ?? [],
    trucks: trucks.map((item) => operatorTruckView(item, settings.truckClasses)),
    approved: user.operatorApproved,
  }));
});

router.get("/admin/settings", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  res.json(GetPlatformSettingsResponse.parse(publicSettings(await platformSettings())));
});

router.put("/admin/settings", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const parsed = UpdatePlatformSettingsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const [settings] = await db.update(settingsTable).set({
    ...parsed.data,
    updatedAt: new Date(),
  }).where(eq(settingsTable.id, 1)).returning();
  if (!settings) {
    res.status(500).json({ error: "Platform settings are not initialized." });
    return;
  }
  res.json(UpdatePlatformSettingsResponse.parse(publicSettings(settings)));
});

router.get("/admin/disputes", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const jobs = await db.select().from(jobsTable).where(eq(jobsTable.status, "disputed")).orderBy(desc(jobsTable.updatedAt));
  const disputes = await Promise.all(jobs.map(async (job) => {
    const [shipper] = await db.select().from(usersTable).where(eq(usersTable.id, job.shipperId)).limit(1);
    const [operator] = await db.select().from(usersTable).where(eq(usersTable.id, job.operatorId)).limit(1);
    return {
      id: job.id,
      jobId: job.id,
      reason: job.disputeReason ?? "Dispute opened",
      shipperName: shipper?.name ?? "Shipper",
      operatorName: operator?.name ?? "Operator",
      status: job.status,
      createdAt: job.updatedAt,
    };
  }));
  res.json(ListDisputesResponse.parse(disputes));
});

router.post("/admin/disputes/:id/resolution", async (req, res): Promise<void> => {
  const admin = await requireRole(req, res, ["admin"]);
  if (!admin) return;
  const params = ResolveDisputeParams.safeParse(req.params);
  const parsed = ResolveDisputeBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: params.success ? "Invalid request body." : params.error.message });
    return;
  }
  const [job] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, params.data.id), eq(jobsTable.status, "disputed"))).limit(1);
  if (!job) {
    res.status(404).json({ error: "Open dispute not found." });
    return;
  }
  const decision = parsed.data.decision;
  let status = "cancelled";
  await db.transaction(async (tx) => {
    if (decision === "complete_job") {
      status = "delivered";
      await chargeCompletedJobFee(tx, job);
      await transfer(tx, job.shipperId, "deposit_hold", job.shipperId, "wallet", job.depositCents, "Deposit returned after dispute resolution", "deposit_return", job.id);
      const [operator] = await tx.select().from(usersTable).where(eq(usersTable.id, job.operatorId)).limit(1);
      await tx.update(usersTable).set({
        completedJobs: (operator?.completedJobs ?? 0) + 1,
        reliabilityScore: Math.min(100, (operator?.reliabilityScore ?? 80) + 1),
      }).where(eq(usersTable.id, job.operatorId));
      await tx.update(loadsTable).set({ status: "delivered" }).where(eq(loadsTable.id, job.loadId));
    } else if (decision === "rule_for_shipper") {
      await transfer(tx, job.operatorId, "commission_hold", job.operatorId, "wallet", job.holdCents, "Operator hold returned after dispute resolution", "hold_release", job.id);
      await transfer(tx, job.shipperId, "deposit_hold", job.shipperId, "wallet", job.depositCents, "Deposit returned after dispute resolution", "deposit_return", job.id);
      await tx.update(loadsTable).set({ status: "bidding" }).where(eq(loadsTable.id, job.loadId));
    } else {
      await transfer(tx, job.operatorId, "commission_hold", null, "platform", job.holdCents, "Operator hold forfeited after dispute resolution", "forfeiture", job.id);
      await transfer(tx, job.shipperId, "deposit_hold", job.operatorId, "wallet", job.depositCents, "Deposit awarded after dispute resolution", "forfeiture", job.id);
      await tx.update(loadsTable).set({ status: "bidding" }).where(eq(loadsTable.id, job.loadId));
      const [operator] = await tx.select().from(usersTable).where(eq(usersTable.id, job.operatorId)).limit(1);
      await tx.update(usersTable).set({ reliabilityScore: Math.max(0, (operator?.reliabilityScore ?? 80) - 10) }).where(eq(usersTable.id, job.operatorId));
    }
    await tx.update(jobsTable).set({ status, disputeResolution: decision, updatedAt: new Date() }).where(eq(jobsTable.id, job.id));
    if (status === "delivered") await recordAgentEarnings(tx, job.id);
    else await cancelEarningsForJob(tx, job.id, "The job was lost in a dispute.", admin.id);
  });
  const [updated] = await db.select().from(jobsTable).where(eq(jobsTable.id, job.id)).limit(1);
  if (!updated) {
    res.status(500).json({ error: "Resolved job could not be loaded." });
    return;
  }
  res.json(ResolveDisputeResponse.parse(await jobView(updated, admin.id, { id: admin.id, role: "admin" })));
});

export default router;
