/** The same saved project should read differently after an absence without a background job. */
import test from "node:test";
import assert from "node:assert/strict";
import { returnMode } from "./resume.ts";

test("the latest real learning visit controls the amount of review", () => {
  const now = Date.parse("2026-03-31T00:00:00Z");
  const prior = "2026-03-01T00:00:00Z";
  assert.equal(returnMode([null, undefined], now), "start");
  assert.equal(returnMode([prior], now), "reorient");
  assert.equal(returnMode([prior, "2026-03-24T00:00:00Z"], now), "review");
  assert.equal(
    returnMode(["2026-03-30T23:00:00Z", prior, null], now),
    "continue",
  );
});
