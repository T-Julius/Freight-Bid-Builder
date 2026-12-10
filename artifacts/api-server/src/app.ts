import express, { type Express, type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.use("/api", router);

app.use("/api", (_req: Request, res: Response) => {
  res.status(404).json({ error: "Not found." });
});

// Any unexpected failure returns a short JSON message instead of an HTML error page.
app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
  req.log?.error({ err: error }, "Unhandled API error");
  if (res.headersSent) return;
  const status = typeof (error as { status?: unknown })?.status === "number" ? (error as { status: number }).status : 500;
  res.status(status >= 400 && status < 600 ? status : 500).json({
    error: status === 413 ? "That file is too large." : status < 500 ? "The request could not be processed." : "Something went wrong on our side. Please try again.",
  });
});

export default app;
