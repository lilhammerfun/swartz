/** Check approval notices and the shared numbering of review and history outlines. */
import test from "node:test";
import assert from "node:assert/strict";
import { approvalNotice, outline, planSections } from "./types.ts";

test("successful goal, plan and joint approvals need no extra label", () => {
  for (const saved of [
    { goalVersion: 2, planVersion: null },
    { goalVersion: null, planVersion: 8 },
    { goalVersion: 3, planVersion: 5 },
  ]) {
    assert.equal(
      approvalNotice({
        decision: "approve",
        feedback: "",
        status: "saved",
        saved,
      }),
      null,
    );
  }
});

test("only approvals without a new revision show a save notice", () => {
  for (const decision of ["answer", "decline", "defer"] as const) {
    assert.equal(
      approvalNotice({ decision, feedback: "确认", status: "not_saved" }),
      null,
    );
  }
  assert.equal(
    approvalNotice({ decision: "approve", feedback: "", status: "not_saved" }),
    "No changes saved",
  );
  assert.equal(
    approvalNotice({ decision: "approve", feedback: "", status: "unchanged" }),
    "Already current",
  );
});

test("preorder numbering resets descendants and preserves identity on a move", () => {
  const nodes = [0, 1, 2, 3, 1, 2, 0, 1].map((depth, index) => ({
    depth,
    id: String(index),
    title: "Shared",
    markdown: "",
  }));
  assert.deepEqual(
    outline(nodes).map((n) => n.number),
    ["1", "1.1", "1.1.1", "1.1.1.1", "1.2", "1.2.1", "2", "2.1"],
  );
  const moved = outline([{ ...nodes[2], depth: 0 }, nodes[0]]);
  assert.deepEqual(
    moved.map((n) => n.id),
    ["2", "0"],
  );
  assert.equal(nodes[2].depth, 2);
});

test("review sections keep every topic under its numbered parent in proposal order", () => {
  const nodes = [0, 1, 2, 0, 1].map((depth, index) => ({
    id: String(index),
    depth,
    title: "Shared",
    markdown: "Body " + index,
  }));
  const sections = planSections(nodes);
  assert.deepEqual(
    sections.map((section) => section.map((n) => n.number)),
    [
      ["1", "1.1", "1.1.1"],
      ["2", "2.1"],
    ],
  );
  assert.deepEqual(sections.flat(), outline(nodes));
});
