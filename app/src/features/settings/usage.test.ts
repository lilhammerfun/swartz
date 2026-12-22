/** Exercise local reporting boundaries and missing values independently of the settings UI. */
import test from "node:test";
import assert from "node:assert/strict";
import { period, summarize, type UsageRow } from "./usage.ts";

/** A failed phase must not hide known consumption or turn unknown values into zero. */
test("combine model phases without double-counting cached or reasoning tokens", () => {
  const row: UsageRow = {
    task: "job",
    project: "project",
    title: "Course",
    purpose: "extract",
    provider: "fixture",
    model: "small",
    time: "2026-01-01",
    calls: 1,
    partial: 0,
    input: 50,
    output: 10,
    total: 60,
    cached: 20,
    reasoning: 3,
  };
  const missing: UsageRow = {
    ...row,
    purpose: "edit",
    partial: 1,
    input: null,
    output: null,
    total: null,
    cached: null,
    reasoning: null,
  };
  assert.deepEqual(summarize([row, missing]), {
    calls: 2,
    partial: 1,
    input: 50,
    output: 10,
    total: 60,
    cached: 20,
    reasoning: 3,
  });
  assert.equal(summarize([missing]).total, null);
  assert.equal(summarize([{ ...missing, total: 0 }]).total, 0);
});

/** The final selected date is inclusive even across a local clock change. */
test("select complete local days", () => {
  const query = new URLSearchParams(period("2026-03-08", "2026-03-08")!);
  assert.equal(query.get("start"), new Date(2026, 2, 8).toISOString());
  assert.equal(query.get("end"), new Date(2026, 2, 9).toISOString());
  assert.equal(period("2026-04-03", "2026-04-02"), null);
  assert.equal(period("", ""), null);
});
