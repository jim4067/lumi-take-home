// Runtime migrator: uses drizzle-orm only, so drizzle-kit (a dev tool) never ships in an image.
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb, type Db } from "./client.ts";

export const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

export async function runMigrations(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder });
}

if (import.meta.main) {
  const handle = createDb(undefined, 1);
  await runMigrations(handle.db);
  await handle.close();
  console.log("migrations applied");
}
