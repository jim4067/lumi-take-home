import { DocType, FieldType, ReviewStatus, VersionStatus } from "@lomi/contracts";
import { describe, expect, it } from "vitest";
import { docTypes, fieldTypes, reviewStatuses, versionStatuses } from "../src/schema.ts";

describe("DB enums match the API contract", () => {
  it.each([
    ["doc_type", docTypes, DocType.options],
    ["field_type", fieldTypes, FieldType.options],
    ["version_status", versionStatuses, VersionStatus.options],
    ["review_status", reviewStatuses, ReviewStatus.options],
  ])("%s", (_name, db, api) => {
    expect([...db]).toEqual([...api]);
  });
});
