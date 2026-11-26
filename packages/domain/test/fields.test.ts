import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { FIELD_SPECS } from "../src/fields.ts";

it("field specs mirror fixtures/expected-fields.json exactly", () => {
  const fixture = JSON.parse(
    readFileSync(new URL("../../../fixtures/expected-fields.json", import.meta.url), "utf8"),
  );
  expect(FIELD_SPECS).toEqual(fixture);
});
