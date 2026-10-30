import { Router, type IRouter } from "express";
import accountRouter from "./account";
import authRouter from "./auth";
import healthRouter from "./health";
import jobsRouter from "./jobs";
import loadsRouter from "./loads";
import storageRouter from "./storage";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(loadsRouter);
router.use(jobsRouter);
router.use(accountRouter);
router.use(storageRouter);

export default router;
