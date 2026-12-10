import type { IncomingMessage, ServerResponse } from "node:http";
import app from "./app";
import { ensureFreightBidSeed } from "./lib/seed";

// One seed run per cold start; later requests reuse the same promise.
let ready: Promise<void> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!ready) ready = ensureFreightBidSeed().catch((error) => { ready = null; throw error; });
  try {
    await ready;
  } catch (error) {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "The service is starting up. Please try again in a moment." }));
    console.error(error);
    return;
  }
  (app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);
}
