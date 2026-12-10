import { and, eq, like, sql } from "drizzle-orm";
import { bidsTable, db, ledgerTable, loadsTable, settingsTable, trucksTable, usersTable } from "@workspace/db";
import { calculateMinimumOffer, DEFAULT_TRUCK_CLASSES, riskMultiplier, suggestedTruckClass } from "./freightMath";
import { hashPassword, verifyPassword } from "./auth";
import { platformSettings, transfer } from "./marketplace";
import { isDemoMode } from "./demo";

const seedAccounts = [
  { name: "FreightBid Admin", email: "admin@demo.test", role: "admin", score: 100, completed: 0, approved: true, className: null, funds: 0, testFunds: 0 },
  { name: "Demo Shipper", email: "shipper@demo.test", role: "shipper", score: 80, completed: 0, approved: false, className: null, funds: 5000, testFunds: 500_000 },
  { name: "Tawanda Moyo", email: "op1@demo.test", role: "operator", score: 92, completed: 12, approved: true, className: "Medium", funds: 4000, testFunds: 400_000 },
  { name: "Farai Ncube", email: "op2@demo.test", role: "operator", score: 64, completed: 8, approved: true, className: "Heavy rigid", funds: 2500, testFunds: 250_000 },
  { name: "Kudzai Dube", email: "op3@demo.test", role: "operator", score: 80, completed: 0, approved: true, className: "Medium", funds: 600, testFunds: 60_000 },
];

export async function ensureFreightBidSeed(): Promise<void> {
  const [settings] = await db.select({ id: settingsTable.id }).from(settingsTable).limit(1);
  if (!settings) {
    await db.insert(settingsTable).values({ id: 1, truckClasses: DEFAULT_TRUCK_CLASSES });
  }

  if (!isDemoMode()) {
    await ensureProductionAdmin();
    return;
  }

  for (const account of seedAccounts) {
    let [user] = await db.select().from(usersTable).where(eq(usersTable.email, account.email)).limit(1);
    if (!user) {
      [user] = await db
        .insert(usersTable)
        .values({
          name: account.name,
          email: account.email,
          passwordHash: hashPassword("Demo1234!"),
          role: account.role,
          reliabilityScore: account.score,
          completedJobs: account.completed,
          operatorApproved: account.approved,
        })
        .returning();
    }
    if (!user) continue;
    if (isDemoMode() && !verifyPassword("Demo1234!", user.passwordHash)) {
      [user] = await db
        .update(usersTable)
        .set({ passwordHash: hashPassword("Demo1234!") })
        .where(eq(usersTable.id, user.id))
        .returning();
      if (!user) continue;
    }
    const entries = await db.select({ id: ledgerTable.id }).from(ledgerTable).where(eq(ledgerTable.userId, user.id)).limit(1);
    if (entries.length === 0 && account.funds > 0) {
      await db.transaction(async (tx) => {
        await tx.insert(ledgerTable).values([
          {
            userId: user.id,
            account: "wallet",
            amountCents: account.funds,
            description: "Demo opening wallet balance",
            referenceType: "seed",
            referenceId: null,
          },
          {
            userId: null,
            account: "platform",
            amountCents: -account.funds,
            description: "Demo opening wallet balance",
            referenceType: "seed",
            referenceId: null,
          },
        ]);
      });
    }
    if (isDemoMode() && account.testFunds > 0) {
      const [wallet] = await db.select({ total: sql<number>`coalesce(sum(${ledgerTable.amountCents}), 0)` })
        .from(ledgerTable)
        .where(and(eq(ledgerTable.userId, user.id), eq(ledgerTable.account, "wallet")));
      const [testBalance] = await db.select({ id: ledgerTable.id })
        .from(ledgerTable)
        .where(and(eq(ledgerTable.userId, user.id), eq(ledgerTable.referenceType, "demo_test_balance")))
        .limit(1);
      const currentBalance = Number(wallet?.total ?? 0);
      if (!testBalance && currentBalance < account.testFunds) {
        const topUpCents = account.testFunds - currentBalance;
        await db.transaction(async (tx) => {
          await tx.insert(ledgerTable).values([
            {
              userId: user.id,
              account: "wallet",
              amountCents: topUpCents,
              description: "Demo test balance",
              referenceType: "demo_test_balance",
              referenceId: null,
            },
            {
              userId: null,
              account: "platform",
              amountCents: -topUpCents,
              description: "Demo test balance",
              referenceType: "demo_test_balance",
              referenceId: null,
            },
          ]);
        });
      }
    }
    if (account.className) {
      const trucks = await db.select({ id: trucksTable.id }).from(trucksTable).where(eq(trucksTable.userId, user.id)).limit(1);
      if (trucks.length === 0) {
        await db.insert(trucksTable).values({
          userId: user.id,
          truckClass: account.className,
          payloadTonnes: DEFAULT_TRUCK_CLASSES.find((truckClass) => truckClass.name === account.className)?.payloadTonnes ?? null,
          description: `${account.className} freight truck`,
          plate: account.email === "op1@demo.test" ? "AFD 2481" : account.email === "op2@demo.test" ? "ACD 9082" : "AEB 1544",
          documents: ["Demo operator documents"],
        });
      }
    }
  }

  if (isDemoMode()) await ensureDemoMarketplace();
}

// Outside demo mode no test accounts are created. The first real admin comes from
// ADMIN_EMAIL and ADMIN_PASSWORD, set in the hosting environment, never in code.
async function ensureProductionAdmin(): Promise<void> {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password || password.length < 12) return;
  const [existing] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, email)).limit(1);
  if (existing) return;
  await db.insert(usersTable).values({
    name: "FreightBid Admin",
    email,
    passwordHash: hashPassword(password),
    role: "admin",
    reliabilityScore: 100,
    completedJobs: 0,
    operatorApproved: true,
  });
}

async function ensureDemoMarketplace(): Promise<void> {
  const [shipper] = await db.select().from(usersTable).where(eq(usersTable.email, "shipper@demo.test")).limit(1);
  const [operator] = await db.select().from(usersTable).where(eq(usersTable.email, "op2@demo.test")).limit(1);
  const [truck] = operator
    ? await db.select().from(trucksTable).where(eq(trucksTable.userId, operator.id)).limit(1)
    : [];
  if (!shipper || !operator || !truck) return;

  const settings = await platformSettings();
  const truckClasses = settings.truckClasses.length ? settings.truckClasses : DEFAULT_TRUCK_CLASSES;
  // Older demo loads carried a "DEMO LOAD" label in the pickup name; show a plain place name instead.
  await db.update(loadsTable).set({ pickup: "Harare, Zimbabwe" }).where(like(loadsTable.pickup, "DEMO LOAD%"));

  const fixtures = [
    {
      pickup: "Harare, Zimbabwe",
      dropoff: "Bulawayo, Zimbabwe",
      dropoffLat: -20.1594,
      dropoffLng: 28.5833,
      distanceKm: 441.6,
      weightTonnes: 12,
      withOffer: true,
    },
    {
      pickup: "Harare, Zimbabwe",
      dropoff: "Mutare, Zimbabwe",
      dropoffLat: -18.9707,
      dropoffLng: 32.6501,
      distanceKm: 265.4,
      weightTonnes: 5,
      withOffer: false,
    },
  ] as const;

  for (const fixture of fixtures) {
    let [load] = await db.select().from(loadsTable)
      .where(and(eq(loadsTable.shipperId, shipper.id), eq(loadsTable.pickup, fixture.pickup), eq(loadsTable.dropoff, fixture.dropoff)))
      .limit(1);
    if (!load) {
      const truckClass = suggestedTruckClass(fixture.weightTonnes, truckClasses);
      if (!truckClass) continue;
      const estimate = calculateMinimumOffer({
        distanceKm: fixture.distanceKm,
        weightTonnes: fixture.weightTonnes,
        truckClass,
        dieselCentsPerLitre: settings.dieselPriceCentsPerLitre,
        roadFactor: settings.roadFactor,
        returnShare: settings.returnShare,
        marginPercent: settings.marginPercent,
      });
      [load] = await db.insert(loadsTable).values({
        shipperId: shipper.id,
        pickup: fixture.pickup,
        pickupLat: -17.8252,
        pickupLng: 31.0335,
        dropoff: fixture.dropoff,
        dropoffLat: fixture.dropoffLat,
        dropoffLng: fixture.dropoffLng,
        distanceKm: fixture.distanceKm,
        pickupAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        category: "General goods",
        weightTonnes: fixture.weightTonnes,
        itemCount: 1,
        loadingHelp: false,
        photos: [],
        requiredClass: truckClass.name,
        offerCents: estimate.minimumCents + 25_000,
        minimumCents: estimate.minimumCents,
        fuelLitres: estimate.fuelLitres,
        fuelCostCents: estimate.fuelCostCents,
      }).returning();
    }
    if (!fixture.withOffer || !load || !operator.operatorApproved) continue;

    const [existingBid] = await db.select({ id: bidsTable.id })
      .from(bidsTable)
      .where(and(eq(bidsTable.loadId, load.id), eq(bidsTable.operatorId, operator.id)))
      .limit(1);
    if (existingBid) continue;

    const truckClass = truckClasses.find((entry) => entry.name === truck.truckClass);
    const payloadTonnes = truck.payloadTonnes
      ?? truckClasses.find((entry) => entry.name === truck.truckClass)?.payloadTonnes
      ?? null;
    if (!truckClass || payloadTonnes === null || payloadTonnes < load.weightTonnes) continue;
    const estimate = calculateMinimumOffer({
      distanceKm: load.distanceKm,
      weightTonnes: load.weightTonnes,
      truckClass: { ...truckClass, payloadTonnes },
      dieselCentsPerLitre: settings.dieselPriceCentsPerLitre,
      roadFactor: settings.roadFactor,
      returnShare: settings.returnShare,
      marginPercent: settings.marginPercent,
    });
    const priceCents = estimate.minimumCents + 10_000;
    const commissionCents = Math.max(
      settings.minimumCommissionCents,
      Math.round((priceCents * settings.commissionPercent) / 100),
    );
    const reserveCents = Math.ceil(commissionCents * riskMultiplier(operator.reliabilityScore, operator.completedJobs));

    await db.transaction(async (tx) => {
      const [wallet] = await tx.select({ total: sql<number>`coalesce(sum(${ledgerTable.amountCents}), 0)` })
        .from(ledgerTable)
        .where(and(eq(ledgerTable.userId, operator.id), eq(ledgerTable.account, "wallet")));
      if (Number(wallet?.total ?? 0) < reserveCents) return;
      const [bid] = await tx.insert(bidsTable).values({
        loadId: load.id,
        operatorId: operator.id,
        truckId: truck.id,
        truckDescription: truck.description,
        priceCents,
        etaHours: 6,
        commissionCents,
        reserveCents,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      }).returning();
      if (bid) await transfer(tx, operator.id, "wallet", operator.id, "bid_reserved", reserveCents, "Demo bid reserve", "bid", bid.id);
    });
  }
}
