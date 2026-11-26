import { serve } from "@hono/node-server";
import { createDb } from "@lomi/db";
import { createExtractQueue } from "@lomi/queue";
import { createApp } from "./app.ts";

const port = Number(process.env.PORT ?? 3000);
const { db, close } = createDb(process.env.DATABASE_URL);
const queue = createExtractQueue();
queue.on("error", (err) => console.warn("redis:", err.message)); // uploads keep working; reconciler repairs

const app = createApp({
  db,
  queue,
  corsOrigins: process.env.NODE_ENV === "production" ? [] : ["http://localhost:5173"],
  onEnqueueFailed: (id) => console.warn(`enqueue failed for ${id}; left queued for the reconciler`),
});

const server = serve({ fetch: app.fetch, port }, (info) =>
  console.log(`api listening on :${info.port}`),
);

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    server.close();
    void Promise.allSettled([queue.close(), close()]).then(() => process.exit(0));
  });
}
