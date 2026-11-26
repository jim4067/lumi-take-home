const int = (v: string | undefined, d: number) => (v && /^\d+$/.test(v) ? Number(v) : d);

export const config = {
  databaseUrl: process.env.DATABASE_URL,
  redisUrl: process.env.REDIS_URL,
  model: process.env.LLM_MODEL || undefined,
  concurrency: int(process.env.WORKER_CONCURRENCY, 4),
  leaseMs: int(process.env.LEASE_MS, 60_000),
  heartbeatMs: int(process.env.HEARTBEAT_MS, 20_000),
  reconcileEveryMs: int(process.env.RECONCILE_EVERY_MS, 15_000),
  logLevel: process.env.LOG_LEVEL ?? "info",
};
