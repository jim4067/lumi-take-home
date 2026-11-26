import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// "Uploading must never wait for the LLM" as a structural rule, not a convention:
// the API has no dependency on, and no import of, the extraction package.
it("apps/api cannot reach the LLM code", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  expect(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })).not.toContain(
    "@lomi/extraction",
  );

  const src = new URL("../src/", import.meta.url).pathname;
  for (const f of readdirSync(src, { recursive: true }) as string[]) {
    if (f.endsWith(".ts"))
      expect(readFileSync(join(src, f), "utf8"), f).not.toMatch(
        /from\s+["'](@lomi\/extraction|@anthropic-ai\/)/,
      );
  }
});
