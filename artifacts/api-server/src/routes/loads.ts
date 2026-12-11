import { randomInt } from "node:crypto";
import { Router, type IRouter } from "express";
import { and, desc, eq, gte, lt, ne, sql } from "drizzle-orm";
import { db, bidRatesTable, bidsTable, jobsTable, ledgerTable, loadsTable, trucksTable, usersTable } from "@workspace/db";
import {
  AcceptBidBody,
  AcceptBidParams,
  AcceptBidResponse,
  CreateBidBody,
  CreateBidParams,
  CreateBidResponse,
  CreateLoadBody,
  CreateLoadResponse,
  GetDashboardResponse,
  GetLoadParams,
  GetLoadResponse,
  QuoteLoadBody,
  QuoteLoadResponse,
  ListLoadBidsParams,
  ListLoadBidsResponse,
  ListLoadsResponse,
} from "@workspace/api-zod";
import { requireRole, requireUser } from "../lib/guards";
import { bidView, jobView, loadView, platformSettings, registeredPayloadTonnes, transfer, walletSummary } from "../lib/marketplace";
import { calculateMinimumOffer, getRoadDistanceKm, riskMultiplier, suggestedTruckClass } from "../lib/freightMath";
import { canSeeDuringFirstLook, currentLevel, feeRateFor, programSettings } from "../lib/program";

// Sales agents only sign people up. They never see loads, bids or jobs.
function refuseAgent(user: { role: string }, res: import("express").Response): boolean {
  if (user.role !== "agent") return false;
  res.status(403).json({ error: "Agent accounts cannot see loads or bids." });
  return true;
}

const router: IRouter = Router();

async function loadViewsFor(loads: Array<typeof loadsTable.$inferSelect>, viewer: { id: number; role: string }) {
  const trucks = viewer.role === "operator"
    ? await db.select().from(trucksTable).where(eq(trucksTable.userId, viewer.id))
    : [];
  const settings = viewer.role === "operator" ? await platformSettings() : undefined;
  return Promise.all(loads.map(async (load) => {
    const view = await loadView(load);
    if (!settings) return view;
    const truckQuotes = trucks.flatMap((truck) => {
      const ownClass = settings.truckClasses.find((entry) => entry.name === truck.truckClass);
      const payloadTonnes = registeredPayloadTonnes(truck, settings.truckClasses);
      if (!ownClass || payloadTonnes === null || payloadTonnes < load.weightTonnes) return [];
      const estimate = calculateMinimumOffer({
        distanceKm: load.distanceKm,
        weightTonnes: load.weightTonnes,
        truckClass: { ...ownClass, payloadTonnes },
        dieselCentsPerLitre: settings.dieselPriceCentsPerLitre,
        roadFactor: settings.roadFactor,
        returnShare: settings.returnShare,
        marginPercent: settings.marginPercent,
      });
      return [{ truckId: truck.id, minimumCents: estimate.minimumCents, estimate }];
    });
    if (!truckQuotes.length) return view;
    const preferredQuote = truckQuotes.find(({ truckId }) => {
      const truck = trucks.find((entry) => entry.id === truckId);
      return truck?.truckClass === load.requiredClass;
    }) ?? truckQuotes[0];
    return {
      ...view,
      ...preferredQuote.estimate,
      operatorTruckQuotes: truckQuotes.map(({ truckId, minimumCents }) => ({ truckId, minimumCents })),
    };
  }));
}

async function onlyLoadsForRegisteredTruck(loads: Array<typeof loadsTable.$inferSelect>, viewer: { id: number; role: string }) {
  if (viewer.role !== "operator") return loads;
  const trucks = await db.select().from(trucksTable).where(eq(trucksTable.userId, viewer.id));
  const settings = await platformSettings();
  const capacities = trucks
    .map((truck) => registeredPayloadTonnes(truck, settings.truckClasses))
    .filter((capacity): capacity is number => capacity !== null);
  const [program, [operator]] = await Promise.all([
    programSettings(),
    db.select().from(usersTable).where(eq(usersTable.id, viewer.id)).limit(1),
  ]);
  if (!operator) return [];
  const level = await currentLevel(operator);
  const fits = loads.filter((load) => capacities.some((capacity) => load.weightTonnes <= capacity));
  const visible = await Promise.all(fits.map((load) => canSeeDuringFirstLook(operator, load, program, level)));
  return fits.filter((_, index) => visible[index]);
}

async function registeredTruckCanCarry(userId: number, weightTonnes: number) {
  const trucks = await db.select().from(trucksTable).where(eq(trucksTable.userId, userId));
  const settings = await platformSettings();
  return trucks.some((truck) => {
    const payloadTonnes = registeredPayloadTonnes(truck, settings.truckClasses);
    return payloadTonnes !== null && payloadTonnes >= weightTonnes;
  });
}

async function expireLoadBids(loadId: number): Promise<void> {
  const expired = await db
    .select()
    .from(bidsTable)
    .where(and(eq(bidsTable.loadId, loadId), eq(bidsTable.status, "open"), lt(bidsTable.expiresAt, new Date())));
  if (expired.length === 0) return;
  await db.transaction(async (tx) => {
    for (const bid of expired) {
      await transfer(tx, bid.operatorId, "bid_reserved", bid.operatorId, "wallet", bid.reserveCents, "Expired bid reserve released", "bid_expired", bid.id);
      await tx.update(bidsTable).set({ status: "expired" }).where(eq(bidsTable.id, bid.id));
    }
  });
}

router.get("/dashboard", async (req, res): Promise<void> => {
  const user = await requireUser(req, res);
  if (!user || refuseAgent(user, res)) return;
  const loads = user.role === "admin"
    ? await db.select().from(loadsTable)
    : user.role === "shipper"
      ? await db.select().from(loadsTable).where(eq(loadsTable.shipperId, user.id))
      : await db.select().from(loadsTable).where(eq(loadsTable.status, "bidding"));
  const jobs = await db.select().from(jobsTable).where(
    user.role === "admin"
      ? sql`true`
      : sql`${jobsTable.shipperId} = ${user.id} OR ${jobsTable.operatorId} = ${user.id}`,
  );
  const activeJobs = jobs.filter((job) => !["delivered", "cancelled"].includes(job.status)).length;
  const completedJobs = jobs.filter((job) => job.status === "delivered").length;
  const [pendingBids] = await db
    .select({ count: sql<number>`count(*)` })
    .from(bidsTable)
    .where(and(eq(bidsTable.operatorId, user.id), eq(bidsTable.status, "open")));
  const visibleLoads = await onlyLoadsForRegisteredTruck(loads, user);
  const recentLoads = await loadViewsFor(visibleLoads.slice(0, 4), user);
  const wallet = await walletSummary(user.id);
  res.json(GetDashboardResponse.parse({
    openLoads: visibleLoads.filter((load) => load.status === "bidding").length,
    activeJobs,
    completedJobs,
    pendingBids: Number(pendingBids?.count ?? 0),
    walletAvailableCents: wallet.availableCents,
    reliabilityScore: user.reliabilityScore,
    recentLoads,
  }));
});

router.get("/loads", async (req, res): Promise<void> => {
  const user = await requireUser(req, res);
  if (!user || refuseAgent(user, res)) return;
  const loads = user.role === "admin"
    ? await db.select().from(loadsTable).orderBy(desc(loadsTable.createdAt))
    : user.role === "shipper"
      ? await db.select().from(loadsTable).where(eq(loadsTable.shipperId, user.id)).orderBy(desc(loadsTable.createdAt))
      : await db.select().from(loadsTable).where(eq(loadsTable.status, "bidding")).orderBy(desc(loadsTable.createdAt));
  const visibleLoads = await onlyLoadsForRegisteredTruck(loads, user);
  res.json(ListLoadsResponse.parse(await loadViewsFor(visibleLoads, user)));
});

router.post("/loads/quote", async (req, res): Promise<void> => {
  const user = await requireUser(req, res);
  if (!user || refuseAgent(user, res)) return;
  const parsed = QuoteLoadBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const settings = await platformSettings();
  let truckClass = suggestedTruckClass(parsed.data.weightTonnes, settings.truckClasses);
  if (user.role === "operator") {
    const trucks = await db.select().from(trucksTable).where(eq(trucksTable.userId, user.id));
    const eligibleTruck = trucks.find((truck) => {
      const ownClass = settings.truckClasses.find((entry) => entry.name === truck.truckClass);
      const payloadTonnes = registeredPayloadTonnes(truck, settings.truckClasses);
      return ownClass && payloadTonnes !== null && payloadTonnes >= parsed.data.weightTonnes;
    });
    const ownClass = settings.truckClasses.find((entry) => entry.name === eligibleTruck?.truckClass);
    if (ownClass) truckClass = ownClass;
  }
  if (!truckClass) {
    res.status(400).json({ error: "No truck class can carry that weight." });
    return;
  }
  let distanceKm: number;
  try {
    distanceKm = await getRoadDistanceKm(parsed.data.pickupLat, parsed.data.pickupLng, parsed.data.dropoffLat, parsed.data.dropoffLng);
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "Road routing is temporarily unavailable." });
    return;
  }
  const estimate = calculateMinimumOffer({
    distanceKm,
    weightTonnes: parsed.data.weightTonnes,
    truckClass,
    dieselCentsPerLitre: settings.dieselPriceCentsPerLitre,
    roadFactor: settings.roadFactor,
    returnShare: settings.returnShare,
    marginPercent: settings.marginPercent,
  });
  res.json(QuoteLoadResponse.parse({ ...estimate, requiredClass: truckClass.name, distanceKm: Math.round(distanceKm * 10) / 10 }));
});

router.post("/loads", async (req, res): Promise<void> => {
  const user = await requireRole(req, res, ["shipper"]);
  if (!user) return;
  const parsed = CreateLoadBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const input = parsed.data;
  const settings = await platformSettings();
  const truckClass = suggestedTruckClass(input.weightTonnes, settings.truckClasses);
  if (!truckClass) {
    res.status(400).json({ error: "No truck class can carry that weight." });
    return;
  }
  let distanceKm: number;
  try {
    distanceKm = await getRoadDistanceKm(input.pickupLat, input.pickupLng, input.dropoffLat, input.dropoffLng);
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : "Road routing is temporarily unavailable." });
    return;
  }
  const estimate = calculateMinimumOffer({
    distanceKm,
    weightTonnes: input.weightTonnes,
    truckClass,
    dieselCentsPerLitre: settings.dieselPriceCentsPerLitre,
    roadFactor: settings.roadFactor,
    returnShare: settings.returnShare,
    marginPercent: settings.marginPercent,
  });
  if (input.offerCents < estimate.minimumCents) {
    res.status(400).json({ error: `The offer must be at least $${(estimate.minimumCents / 100).toFixed(2)}.` });
    return;
  }
  const [load] = await db.insert(loadsTable).values({
    shipperId: user.id,
    pickup: input.pickup,
    pickupLat: input.pickupLat,
    pickupLng: input.pickupLng,
    dropoff: input.dropoff,
    dropoffLat: input.dropoffLat,
    dropoffLng: input.dropoffLng,
    distanceKm: Math.round(distanceKm * 10) / 10,
    pickupAt: input.pickupAt instanceof Date ? input.pickupAt : new Date(input.pickupAt),
    category: input.category,
    weightTonnes: input.weightTonnes,
    itemCount: input.itemCount,
    loadingHelp: input.loadingHelp,
    photos: input.photos,
    requiredClass: truckClass.name,
    offerCents: input.offerCents,
    minimumCents: estimate.minimumCents,
    fuelLitres: estimate.fuelLitres,
    fuelCostCents: estimate.fuelCostCents,
  }).returning();
  if (!load) {
    res.status(500).json({ error: "Load could not be posted." });
    return;
  }
  res.status(201).json(CreateLoadResponse.parse(await loadView(load)));
});

router.get("/loads/:id", async (req, res): Promise<void> => {
  const user = await requireUser(req, res);
  if (!user || refuseAgent(user, res)) return;
  const params = GetLoadParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [load] = await db.select().from(loadsTable).where(eq(loadsTable.id, params.data.id)).limit(1);
  if (!load || (user.role === "shipper" && load.shipperId !== user.id)) {
    res.status(404).json({ error: "Load not found." });
    return;
  }
  if (user.role === "operator" && !(await registeredTruckCanCarry(user.id, load.weightTonnes))) {
    res.status(404).json({ error: "This load is not available for your registered truck capacity." });
    return;
  }
  if (user.role === "operator" && load.status === "bidding" && !(await canSeeDuringFirstLook(user, load))) {
    res.status(404).json({ error: "This load is not open to your level yet. It opens to all drivers shortly." });
    return;
  }
  const [view] = await loadViewsFor([load], user);
  res.json(GetLoadResponse.parse(view));
});

router.get("/loads/:id/bids", async (req, res): Promise<void> => {
  const params = ListLoadBidsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const user = await requireUser(req, res);
  if (!user || refuseAgent(user, res)) return;
  const [load] = await db.select().from(loadsTable).where(eq(loadsTable.id, params.data.id)).limit(1);
  if (!load || (user.role === "shipper" && load.shipperId !== user.id)) {
    res.status(404).json({ error: "Load not found." });
    return;
  }
  if (user.role === "operator" && !(await registeredTruckCanCarry(user.id, load.weightTonnes))) {
    res.status(404).json({ error: "This load is not available for your registered truck capacity." });
    return;
  }
  await expireLoadBids(load.id);
  const bidFilters = [eq(bidsTable.loadId, load.id)];
  if (user.role === "operator") bidFilters.push(eq(bidsTable.operatorId, user.id));
  const bids = await db
    .select()
    .from(bidsTable)
    .where(and(...bidFilters))
    .orderBy(desc(sql`(SELECT reliability_score FROM freightbid_users WHERE id = ${bidsTable.operatorId})`));
  res.json(ListLoadBidsResponse.parse(await Promise.all(bids.map((bid) => bidView(bid, user)))));
});

router.post("/loads/:id/bids", async (req, res): Promise<void> => {
  const params = CreateBidParams.safeParse(req.params);
  const user = await requireRole(req, res, ["operator"]);
  if (!user) return;
  const parsed = CreateBidBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: params.success ? "Invalid request body." : params.error.message });
    return;
  }
  if (!user.operatorApproved || (user.suspendedUntil && user.suspendedUntil > new Date())) {
    res.status(403).json({ error: "Your operator account must be approved and active before bidding." });
    return;
  }
  const [load] = await db.select().from(loadsTable).where(eq(loadsTable.id, params.data.id)).limit(1);
  if (!load || load.status !== "bidding") {
    res.status(404).json({ error: "This load is no longer open for bids." });
    return;
  }
  if (!(await canSeeDuringFirstLook(user, load))) {
    res.status(403).json({ error: "This load is not open to your level yet. It opens to all drivers shortly." });
    return;
  }
  const settings = await platformSettings();
  // The fee rate is fixed when the bid is placed, so a later level change never alters it.
  const rate = await feeRateFor(user);
  const classes = settings.truckClasses.length ? settings.truckClasses : [];
  let reserveCents = 0;
  let bidId = 0;
  try {
    await db.transaction(async (tx) => {
      const [lockedLoad] = await tx.select().from(loadsTable).where(eq(loadsTable.id, load.id)).for("update");
      if (!lockedLoad || lockedLoad.status !== "bidding") {
        throw new Error("This load is no longer open for bids.");
      }
      const [truck] = await tx.select().from(trucksTable).where(and(
        eq(trucksTable.id, parsed.data.truckId),
        eq(trucksTable.userId, user.id),
      )).for("update");
      if (!truck) throw new Error("Select one of your registered trucks before bidding.");
      const ownClass = classes.find((entry) => entry.name === truck.truckClass);
      const payloadTonnes = registeredPayloadTonnes(truck, classes);
      if (!ownClass || payloadTonnes === null || payloadTonnes < lockedLoad.weightTonnes) {
        throw new Error(`Your ${truck.truckClass} truck is not eligible for this load's ${lockedLoad.weightTonnes} t payload.`);
      }
      const estimate = calculateMinimumOffer({
        distanceKm: lockedLoad.distanceKm,
        weightTonnes: lockedLoad.weightTonnes,
        truckClass: { ...ownClass, payloadTonnes },
        dieselCentsPerLitre: settings.dieselPriceCentsPerLitre,
        roadFactor: settings.roadFactor,
        returnShare: settings.returnShare,
        marginPercent: settings.marginPercent,
      });
      if (parsed.data.priceCents < estimate.minimumCents) {
        throw new Error(`Your bid must be at least $${(estimate.minimumCents / 100).toFixed(2)} for this truck.`);
      }
      const commissionCents = Math.max(
        settings.minimumCommissionCents,
        Math.round((parsed.data.priceCents * rate.feePercent) / 100),
      );
      const standardFeeCents = Math.max(
        settings.minimumCommissionCents,
        Math.round((parsed.data.priceCents * settings.commissionPercent) / 100),
      );
      reserveCents = Math.ceil(commissionCents * riskMultiplier(user.reliabilityScore, user.completedJobs));
      await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, user.id)).for("update");
      const [walletRow] = await tx
        .select({ total: sql<number>`coalesce(sum(${ledgerTable.amountCents}), 0)` })
        .from(ledgerTable)
        .where(and(eq(ledgerTable.userId, user.id), eq(ledgerTable.account, "wallet")));
      if (Number(walletRow?.total ?? 0) < reserveCents) throw new Error("Insufficient available balance.");
      const [bid] = await tx.insert(bidsTable).values({
        loadId: load.id,
        operatorId: user.id,
        truckId: truck.id,
        truckDescription: truck.description,
        priceCents: parsed.data.priceCents,
        etaHours: parsed.data.etaHours,
        commissionCents,
        reserveCents,
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      }).returning();
      if (!bid) throw new Error("Bid could not be created.");
      bidId = bid.id;
      await tx.insert(bidRatesTable).values({ bidId: bid.id, level: rate.level, feePercent: rate.feePercent, standardFeeCents });
      await transfer(tx, user.id, "wallet", user.id, "bid_reserved", reserveCents, "Bid reserve", "bid", bid.id);
    });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Bid could not be placed." });
    return;
  }
  const [bid] = await db.select().from(bidsTable).where(eq(bidsTable.id, bidId)).limit(1);
  if (!bid) {
    res.status(500).json({ error: "Bid was placed but could not be loaded." });
    return;
  }
  res.status(201).json(CreateBidResponse.parse(await bidView(bid, user)));
});

router.post("/loads/:id/accept", async (req, res): Promise<void> => {
  const params = AcceptBidParams.safeParse(req.params);
  const user = await requireRole(req, res, ["shipper"]);
  if (!user) return;
  const parsed = AcceptBidBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: params.success ? "Invalid request body." : params.error.message });
    return;
  }
  const [settings, [load]] = await Promise.all([
    platformSettings(),
    db.select().from(loadsTable).where(eq(loadsTable.id, params.data.id)).limit(1),
  ]);
  if (!load || load.shipperId !== user.id || load.status !== "bidding") {
    res.status(404).json({ error: "This load cannot be accepted." });
    return;
  }
  await expireLoadBids(load.id);
  let jobId = 0;
  try {
    await db.transaction(async (tx) => {
      const [lockedLoad] = await tx.select().from(loadsTable).where(eq(loadsTable.id, load.id)).for("update");
      if (!lockedLoad || lockedLoad.shipperId !== user.id || lockedLoad.status !== "bidding") {
        throw new Error("This load has already been accepted.");
      }
      const [bid] = await tx.select().from(bidsTable).where(and(
        eq(bidsTable.id, parsed.data.bidId),
        eq(bidsTable.loadId, load.id),
        eq(bidsTable.status, "open"),
        gte(bidsTable.expiresAt, new Date()),
      )).limit(1);
      if (!bid) throw new Error("That bid is no longer available.");
      const [walletRow] = await tx
        .select({ total: sql<number>`coalesce(sum(${ledgerTable.amountCents}), 0)` })
        .from(ledgerTable)
        .where(and(
          eq(ledgerTable.userId, user.id),
          eq(ledgerTable.account, "wallet"),
        ));
      if (Number(walletRow?.total ?? 0) < settings.bookingDepositCents) {
        throw new Error("Add funds to your wallet before accepting a bid.");
      }
      const [job] = await tx.insert(jobsTable).values({
        loadId: load.id,
        bidId: bid.id,
        shipperId: user.id,
        operatorId: bid.operatorId,
        deliveryCode: String(randomInt(1000, 10000)),
        depositCents: settings.bookingDepositCents,
        holdCents: bid.reserveCents,
      }).returning();
      if (!job) throw new Error("Job could not be booked.");
      jobId = job.id;
      await transfer(tx, user.id, "wallet", user.id, "deposit_hold", settings.bookingDepositCents, "Booking deposit held", "job", job.id);
      await transfer(tx, bid.operatorId, "bid_reserved", bid.operatorId, "commission_hold", bid.reserveCents, "Operator commission hold", "job", job.id);
      await tx.update(bidsTable).set({ status: "accepted" }).where(eq(bidsTable.id, bid.id));
      const otherBids = await tx.select().from(bidsTable).where(and(
        eq(bidsTable.loadId, load.id),
        eq(bidsTable.status, "open"),
        ne(bidsTable.id, bid.id),
      ));
      for (const other of otherBids) {
        await transfer(tx, other.operatorId, "bid_reserved", other.operatorId, "wallet", other.reserveCents, "Other bid closed; reserve released", "bid_released", other.id);
        await tx.update(bidsTable).set({ status: "rejected" }).where(eq(bidsTable.id, other.id));
      }
      await tx.update(loadsTable).set({ status: "accepted" }).where(eq(loadsTable.id, load.id));
    });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Bid could not be accepted." });
    return;
  }
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.id, jobId)).limit(1);
  if (!job) {
    res.status(500).json({ error: "Job was booked but could not be loaded." });
    return;
  }
  res.json(AcceptBidResponse.parse(await jobView(job, user.id, user)));
});

export default router;
