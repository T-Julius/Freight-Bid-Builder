import { eq } from "drizzle-orm";
import { db, ledgerTable, settingsTable, trucksTable, usersTable } from "@workspace/db";
import { DEFAULT_TRUCK_CLASSES } from "./freightMath";
import { hashPassword } from "./auth";

const seedAccounts = [
  { name: "FreightBid Admin", email: "admin@demo.test", role: "admin", score: 100, completed: 0, approved: true, className: null, funds: 0 },
  { name: "Demo Shipper", email: "shipper@demo.test", role: "shipper", score: 80, completed: 0, approved: false, className: null, funds: 5000 },
  { name: "Tawanda Moyo", email: "op1@demo.test", role: "operator", score: 92, completed: 12, approved: true, className: "Medium", funds: 4000 },
  { name: "Farai Ncube", email: "op2@demo.test", role: "operator", score: 64, completed: 8, approved: true, className: "Heavy rigid", funds: 2500 },
  { name: "Kudzai Dube", email: "op3@demo.test", role: "operator", score: 80, completed: 0, approved: true, className: "Medium", funds: 600 },
];

export async function ensureFreightBidSeed(): Promise<void> {
  const [settings] = await db.select({ id: settingsTable.id }).from(settingsTable).limit(1);
  if (!settings) {
    await db.insert(settingsTable).values({ id: 1, truckClasses: DEFAULT_TRUCK_CLASSES });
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
}
