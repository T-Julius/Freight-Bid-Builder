// Demo mode seeds test accounts and allows simulated wallet top-ups.
// It is on in development and wherever DEMO_MODE=true is set; it must be off for a real launch.
export const isDemoMode = (): boolean =>
  process.env.DEMO_MODE === "true" || process.env.NODE_ENV !== "production";
