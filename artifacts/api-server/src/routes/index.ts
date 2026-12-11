import { Router, type IRouter } from "express";
import accountRouter from "./account";
import authRouter from "./auth";
import healthRouter from "./health";
import jobsRouter from "./jobs";
import loadsRouter from "./loads";
import programRouter from "./program";
import storageRouter from "./storage";
import { logger } from "../lib/logger";
import { ensureMonthlyReview, promoteEarnings } from "../lib/program";

const router: IRouter = Router();

// The monthly level review and moving agent earnings to payable happen on the first request
// that needs them, because the hosting has no scheduled jobs. This runs at most once a minute.
let lastUpkeep = 0;
router.use(async (_req, _res, next) => {
  if (Date.now() - lastUpkeep > 60_000) {
    lastUpkeep = Date.now();
    try {
      await ensureMonthlyReview();
      await promoteEarnings();
    } catch (error) {
      logger.error({ error }, "Programme upkeep failed");
    }
  }
  next();
});

router.use(healthRouter);
router.use(authRouter);
router.use(loadsRouter);
router.use(jobsRouter);
router.use(accountRouter);
router.use(programRouter);
router.use(storageRouter);

export default router;
