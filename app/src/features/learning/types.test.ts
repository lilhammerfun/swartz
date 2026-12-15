/** Verify the review and history outline shares stable identities at any depth. */
import test from "node:test";
import assert from "node:assert/strict";
import { learningOutcome, outline, planSections } from "./types.ts";

test("answer wording and approval without a new revision cannot indicate a save", () => {
  for (const decision of ["answer", "decline", "defer", "approve"] as const) {
    assert.equal(
      learningOutcome({ decision, feedback: "确认", status: "not_saved" })
        .description,
      "No changes saved",
    );
  }
  assert.equal(
    learningOutcome({ decision: "approve", feedback: "", status: "unchanged" })
      .description,
    "Already current",
  );
  assert.deepEqual(
    learningOutcome({
      decision: "approve",
      feedback: "",
      status: "saved",
      saved: { goalVersion: 2, planVersion: null },
    }),
    { title: "Learning goal", description: "Saved" },
  );
  assert.deepEqual(
    learningOutcome({
      decision: "approve",
      feedback: "",
      status: "saved",
      saved: { goalVersion: 3, planVersion: 5 },
    }),
    { title: "Goal and plan", description: "Saved" },
  );
  assert.deepEqual(
    learningOutcome({
      decision: "approve",
      feedback: "",
      status: "saved",
      saved: { goalVersion: null, planVersion: 8 },
    }),
    { title: "Learning plan", description: "Saved" },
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
