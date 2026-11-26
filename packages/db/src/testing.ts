// Test helper (exported as @lomi/db/testing): a throwaway, fully migrated database per test file,
// so integration tests never share state and never touch the dev database.
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { createDb, type DbHandle } from "./client.ts";
import { runMigrations } from "./migrate.ts";

export interface TestDatabase extends DbHandle {
  url: string;
  drop: () => Promise<void>;
}

export async function createTestDatabase(
  baseUrl = process.env.DATABASE_URL ?? "postgres://lomi:lomi@localhost:55432/lomi",
): Promise<TestDatabase> {
  const name = `lomi_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const admin = new Client({ connectionString: baseUrl });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();

  const url = new URL(baseUrl);
  url.pathname = `/${name}`;
  const handle = createDb(url.toString(), 5);
  await runMigrations(handle.db);

  return {
    ...handle,
    url: url.toString(),
    drop: async () => {
      await handle.close();
      const a = new Client({ connectionString: baseUrl });
      await a.connect();
      await a.query(`drop database if exists ${name} with (force)`);
      await a.end();
    },
  };
}
