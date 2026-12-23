/** Cover the responses that decide between a calendar and the home page retry action. */
import assert from "node:assert/strict";
import test from "node:test";
import { isProjectActivity } from "./study-activity.ts";

const range = { start: "2025-12-24", end: "2026-12-23" };
const day = { date: range.end, questions: 2, notes: 1 };

test("a new project and a project with sparse activity both have a calendar", () => {
  assert.ok(isProjectActivity({ ...range, days: [] }));
  assert.ok(isProjectActivity({ ...range, days: [day] }));
});

test("a generic list or missing days must not be reported as zero activity", () => {
  for (const response of [
    null,
    { items: [], nextCursor: null },
    range,
    { ...range, days: null },
  ]) {
    assert.equal(isProjectActivity(response), false);
  }
});

test("invalid ranges and day records stay out of the calendar renderer", () => {
  assert.equal(isProjectActivity({ days: [] }), false);
  assert.equal(
    isProjectActivity({ ...range, start: "2026-12-24", days: [] }),
    false,
  );
  for (const record of [
    null,
    { ...day, date: "2026-02-30" },
    { ...day, date: "2025-12-23" },
    { ...day, notes: null },
  ]) {
    assert.equal(isProjectActivity({ ...range, days: [record] }), false);
  }
});
