import { Router, type IRouter } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { bidsTable, db, jobsTable, loadsTable, ratingsTable, usersTable } from "@workspace/db";
import {
  ActOnJobBody,
  ActOnJobParams,
  ActOnJobResponse,
  ListJobsResponse,
  RateJobBody,
  RateJobParams,
  RateJobResponse,
} from "@workspace/api-zod";
import { requireRole, requireUser } from "../lib/guards";
import { jobView, platformSettings, transfer } from "../lib/marketplace";
import { chargeCompletedJobFee, dropToStandard, recordAgentEarnings } from "../lib/program";

const router: IRouter = Router();

router.get("/jobs", async (req, res): Promise<void> => {
  const user = await requireUser(req, res);
  if (!user) return;
  const jobs = user.role === "admin"
    ? await db.select().from(jobsTable).orderBy(desc(jobsTable.updatedAt))
    : await db.select().from(jobsTable)
      .where(sql`${jobsTable.shipperId} = ${user.id} OR ${jobsTable.operatorId} = ${user.id}`)
      .orderBy(desc(jobsTable.updatedAt));
  const result = await Promise.all(jobs.map((job) => jobView(job, user.id, user)));
  res.json(ListJobsResponse.parse(result));
});

router.post("/jobs/:id/actions", async (req, res): Promise<void> => {
  const params = ActOnJobParams.safeParse(req.params);
  const user = await requireUser(req, res);
  if (!user) return;
  const parsed = ActOnJobBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: params.success ? "Invalid request body." : params.error.message });
    return;
  }
  const [job] = await db.select().from(jobsTable).where(eq(jobsTable.id, params.data.id)).limit(1);
  if (!job || ![job.shipperId, job.operatorId].includes(user.id)) {
    res.status(404).json({ error: "Job not found." });
    return;
  }
  const shipperAction = ["cancel", "dispute", "report_no_show"].includes(parsed.data.action);
  if (shipperAction && job.shipperId !== user.id) {
    res.status(403).json({ error: "Only the shipper can take that action." });
    return;
  }
  if (!shipperAction && job.operatorId !== user.id) {
    res.status(403).json({ error: "Only the assigned operator can take that action." });
    return;
  }

  const action = parsed.data.action;
  const now = new Date();
  const settings = await platformSettings();
  const graceExpires = job.acceptedAt.getTime() + settings.graceMinutes * 60 * 1000;
  const withinGrace = now.getTime() <= graceExpires;
  const photoList = parsed.data.photos ?? [];

  if (action === "start_trip" && job.status !== "accepted") {
    res.status(400).json({ error: "The trip can only start from the accepted status." });
    return;
  }
  if (action === "loaded" && (job.status !== "en_route" || photoList.length === 0)) {
    res.status(400).json({ error: "Confirm the trip has started and add pickup photos." });
    return;
  }
  if (action === "delivered" && (job.status !== "in_transit" || photoList.length === 0)) {
    res.status(400).json({ error: "Add delivery photos before completing delivery." });
    return;
  }
  if (action === "delivered" && parsed.data.deliveryCode !== job.deliveryCode) {
    res.status(400).json({ error: "The delivery code is incorrect." });
    return;
  }
  if (action === "dispute" && job.status !== "in_transit") {
    res.status(400).json({ error: "A dispute can only be opened while the load is in transit." });
    return;
  }
  if (action === "report_no_show" &&
    (job.status !== "accepted" || now.getTime() - job.acceptedAt.getTime() < 60 * 60 * 1000)) {
    res.status(400).json({ error: "A no-show can be reported 60 minutes after acceptance if the load is not loaded." });
    return;
  }
  if (action === "cancel" && !["accepted", "en_route"].includes(job.status)) {
    res.status(400).json({ error: "This job can no longer be cancelled." });
    return;
  }

  let nextStatus = job.status;
  try {
    await db.transaction(async (tx) => {
      await tx.select({ id: jobsTable.id }).from(jobsTable).where(eq(jobsTable.id, job.id)).for("update");
      if (action === "start_trip") {
        nextStatus = "en_route";
      } else if (action === "loaded") {
        nextStatus = "in_transit";
        await tx.update(jobsTable).set({ pickupPhotos: photoList }).where(eq(jobsTable.id, job.id));
      } else if (action === "delivered") {
        nextStatus = "delivered";
        await chargeCompletedJobFee(tx, job);
        await transfer(tx, job.shipperId, "deposit_hold", job.shipperId, "wallet", job.depositCents, "Booking deposit returned after delivery", "deposit_return", job.id);
        await tx.update(usersTable)
          .set({ completedJobs: user.completedJobs + 1, reliabilityScore: Math.min(100, user.reliabilityScore + 1) })
          .where(eq(usersTable.id, job.operatorId));
        await tx.update(jobsTable).set({ deliveryPhotos: photoList }).where(eq(jobsTable.id, job.id));
        await tx.update(loadsTable).set({ status: "delivered" }).where(eq(loadsTable.id, job.loadId));
      } else if (action === "dispute") {
        nextStatus = "disputed";
        await tx.update(jobsTable).set({
          disputedBy: user.id,
          disputeReason: parsed.data.reason?.trim() || "Dispute opened",
        }).where(eq(jobsTable.id, job.id));
      } else if (action === "cancel") {
        nextStatus = "cancelled";
        if (job.shipperId === user.id) {
          if (withinGrace) {
            await transfer(tx, job.shipperId, "deposit_hold", job.shipperId, "wallet", job.depositCents, "Booking deposit returned within grace period", "deposit_return", job.id);
          } else {
            const operatorShare = job.status === "en_route" ? job.depositCents : Math.floor(job.depositCents / 2);
            const platformShare = job.depositCents - operatorShare;
            if (operatorShare > 0) {
              await transfer(tx, job.shipperId, "deposit_hold", job.operatorId, "wallet", operatorShare, "Shipper cancellation compensation", "forfeiture", job.id);
            }
            if (platformShare > 0) {
              await transfer(tx, job.shipperId, "deposit_hold", null, "platform", platformShare, "Forfeited booking deposit", "forfeiture", job.id);
            }
          }
          if (!withinGrace) {
            await tx.update(usersTable)
              .set({ reliabilityScore: Math.max(0, user.reliabilityScore - (job.status === "en_route" ? 10 : 5)) })
              .where(eq(usersTable.id, user.id));
          }
          await transfer(tx, job.operatorId, "commission_hold", job.operatorId, "wallet", job.holdCents, "Operator hold released after shipper cancellation", "hold_release", job.id);
        } else {
          if (withinGrace) {
            await transfer(tx, job.shipperId, "deposit_hold", job.shipperId, "wallet", job.depositCents, "Booking deposit returned", "deposit_return", job.id);
            await transfer(tx, job.operatorId, "commission_hold", job.operatorId, "wallet", job.holdCents, "Operator cancellation within grace period", "hold_release", job.id);
          } else {
            const forfeited = Math.ceil(job.holdCents / 2);
            const released = job.holdCents - forfeited;
            if (released > 0) {
              await transfer(tx, job.operatorId, "commission_hold", job.operatorId, "wallet", released, "Remaining operator hold released", "hold_release", job.id);
            }
            await transfer(tx, job.operatorId, "commission_hold", null, "platform", forfeited, "Operator cancellation forfeiture", "forfeiture", job.id);
            await transfer(tx, job.shipperId, "deposit_hold", job.shipperId, "wallet", job.depositCents, "Booking deposit returned", "deposit_return", job.id);
            await tx.update(usersTable).set({ reliabilityScore: Math.max(0, user.reliabilityScore - 5) }).where(eq(usersTable.id, user.id));
          }
        }
        await tx.update(bidsTable).set({ status: "cancelled" }).where(eq(bidsTable.id, job.bidId));
        await tx.update(loadsTable).set({ status: "bidding" }).where(eq(loadsTable.id, job.loadId));
      } else if (action === "report_no_show") {
        nextStatus = "cancelled";
        await transfer(tx, job.operatorId, "commission_hold", null, "platform", job.holdCents, "Operator no-show forfeiture", "forfeiture", job.id);
        await transfer(tx, job.shipperId, "deposit_hold", job.operatorId, "wallet", job.depositCents, "No-show compensation", "forfeiture", job.id);
        const [operator] = await tx.select().from(usersTable).where(eq(usersTable.id, job.operatorId)).limit(1);
        const strikes = (operator?.strikes ?? 0) + 1;
        await tx.update(usersTable).set({
          strikes,
          reliabilityScore: Math.max(0, (operator?.reliabilityScore ?? 80) - 15),
          suspendedUntil: strikes >= 3 ? new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) : null,
        }).where(eq(usersTable.id, job.operatorId));
        if (strikes >= 3) await dropToStandard(tx, job.operatorId);
        await tx.update(bidsTable).set({ status: "cancelled" }).where(eq(bidsTable.id, job.bidId));
        await tx.update(loadsTable).set({ status: "bidding" }).where(eq(loadsTable.id, job.loadId));
      }
      await tx.update(jobsTable).set({ status: nextStatus, updatedAt: now }).where(eq(jobsTable.id, job.id));
      if (nextStatus === "delivered") await recordAgentEarnings(tx, job.id);
    });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Job action could not be completed." });
    return;
  }
  const [updated] = await db.select().from(jobsTable).where(eq(jobsTable.id, job.id)).limit(1);
  if (!updated) {
    res.status(500).json({ error: "Job could not be reloaded." });
    return;
  }
  res.json(ActOnJobResponse.parse(await jobView(updated, user.id, user)));
});

router.post("/jobs/:id/rating", async (req, res): Promise<void> => {
  const params = RateJobParams.safeParse(req.params);
  const user = await requireRole(req, res, ["shipper"]);
  if (!user) return;
  const parsed = RateJobBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    res.status(400).json({ error: params.success ? "Invalid request body." : params.error.message });
    return;
  }
  const [job] = await db.select().from(jobsTable).where(and(eq(jobsTable.id, params.data.id), eq(jobsTable.shipperId, user.id))).limit(1);
  if (!job || job.status !== "delivered" || job.rated) {
    res.status(400).json({ error: "Only completed jobs can be rated, and each job can be rated once." });
    return;
  }
  await db.insert(ratingsTable).values({
    jobId: job.id,
    shipperId: user.id,
    operatorId: job.operatorId,
    stars: parsed.data.stars,
    comment: parsed.data.comment ?? "",
  });
  await db.update(jobsTable).set({ rated: true }).where(eq(jobsTable.id, job.id));
  res.json(RateJobResponse.parse({ success: true }));
});

export default router;
