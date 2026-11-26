import { defineConfig } from "vitest/config";

// Real API calls (costs ~cents). Opt-in only: pnpm --filter @lomi/extraction test:live
export default defineConfig({
  test: { include: ["test/**/*.live.test.ts"], testTimeout: 120_000 },
});
