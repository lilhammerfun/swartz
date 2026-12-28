/** Estimates must follow topics across moves and account for saved partial lessons. */
import assert from "node:assert/strict";
import test from "node:test";
import { draftEstimate, sameDraftScope } from "./draft.ts";
import type { WorkingDraft } from "./book.ts";

const plan = {
  overview: "A delivery network",
  nodes: [
    { id: "routes", depth: 0, title: "Find a route", markdown: "" },
    { id: "queue", depth: 1, title: "A queue", markdown: "" },
    { id: "cost", depth: 1, title: "Travel times", markdown: "" },
    { id: "graph", depth: 0, title: "New name", markdown: "" },
  ],
};
const old = { id: "graph", level: 1, title: "Graph", markdown: "Nodes" };
const manuscript = {
  title: "Delivery",
  sections: [
    old,
    { ...old, id: "queue", markdown: " " },
    { ...old, id: "removed" },
  ],
};
const draft: WorkingDraft = {
  id: "draft",
  status: "cancelled",
  revision: 4,
  baseVersion: 2,
  planVersion: 3,
  goalVersion: null,
  pending: ["cost"],
  manuscript: {
    title: manuscript.title,
    sections: [
      { ...old, id: "routes" },
      { ...old, id: "cost", markdown: "First part" },
    ],
  },
};

test("a new book budgets one design, a preparation per chapter and prose for all headings", () => {
  assert.deepEqual(draftEstimate(plan, {}, false), {
    chapters: 2,
    sections: 4,
    missing: 4,
    requests: 7,
  });
});
test("renamed and moved sections count as written, removed and empty ones do not", () => {
  assert.deepEqual(draftEstimate(plan, { manuscript }, false), {
    chapters: 2,
    sections: 4,
    missing: 3,
    requests: 5,
  });
});
test("a split passage still needs work, adaptation is a separate budget", () => {
  assert.deepEqual(draftEstimate(plan, { manuscript, draft }, false), {
    chapters: 2,
    sections: 4,
    missing: 2,
    requests: 4,
  });
  assert.deepEqual(draftEstimate(plan, { manuscript, draft }, true), {
    chapters: 2,
    sections: 4,
    missing: 2,
    requests: 7,
  });
});
test("a continuation recognizes any changed learning document or intervening edition", () => {
  const book = { draft, version: 2, planVersion: 3, description: null };
  assert.ok(sameDraftScope(book));
  assert.ok(!sameDraftScope({ ...book, planVersion: 4 }));
  assert.ok(!sameDraftScope({ ...book, version: 3 }));
  assert.ok(
    !sameDraftScope({
      ...book,
      description: { version: 1, markdown: "New goal", createdAt: "today" },
    }),
  );
});
