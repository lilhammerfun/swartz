/** Verify visible edition differences independently of the server's editorial notes. */
import assert from "node:assert/strict";
import test from "node:test";
import type { Section } from "./book.ts";
import { changedRanges, compareBlocks, compareSections } from "./changes.ts";

/** Build an ordered test outline with stable identities across snapshots. */
function book(...sections: Section[]) {
  return { title: "Architecture", sections };
}
const chapter = { id: "a", level: 1, title: "Reading", markdown: "" };
const topic = { id: "b", level: 2, title: "Example", markdown: "Login" };
const second = { ...chapter, id: "c", title: "Practice" };

test("renumbering does not count as a move, and a moved section retains all edits", () => {
  const original = book(chapter, topic, second);
  const inserted = { ...chapter, id: "new" };
  assert.deepEqual(
    compareSections(original, book(inserted, chapter, topic, second)).map(
      (x) => [x.id, x.kinds],
    ),
    [["new", ["Added"]]],
  );
  const moved = compareSections(
    original,
    book(chapter, second, { ...topic, title: "Diagram", markdown: "New" }),
  );
  assert.deepEqual(
    moved.map((x) => x.kinds),
    [["Moved", "Renamed", "Edited"]],
  );
  assert.equal(moved[0].before?.number, "1.1");
  assert.equal(moved[0].after?.number, "2.1");
});
test("an empty planned section can be removed, and a reorder only marks the relocated sibling", () => {
  const original = book(chapter, topic, second);
  assert.deepEqual(
    compareSections(original, book(chapter, topic)).map((x) => x.kinds),
    [["Removed"]],
  );
  assert.deepEqual(
    compareSections(original, book(second, chapter, topic)).map((x) => x.kinds),
    [["Moved"]],
  );
});
test("an inserted table does not displace the next paired paragraph or split fenced code", () => {
  const table = "| Name | Role |\n| --- | --- |\n| API | Login |";
  const code = "```ts\nconst x = 1;\n\nconsole.log(x);\n```";
  const rows = compareBlocks(
    ["Before", code, "End"].join("\n\n"),
    [table, "After", code, "End"].join("\n\n"),
  );
  assert.deepEqual(rows[0], { before: undefined, after: table });
  assert.deepEqual(rows[1], { before: "Before", after: "After" });
  assert.equal(rows[2].unchanged, 2);
  assert.equal(rows[2].before, code + "\n\nEnd");
});
test("highlight offsets refer to the original UTF-16 text on each side", () => {
  const old = "📖 原始内容",
    next = "📖 最新内容";
  const { left, right } = changedRanges(old, next);
  assert.equal(
    left.map(({ start, end }) => old.slice(start, end)).join(""),
    "原始",
  );
  assert.equal(
    right.map(({ start, end }) => next.slice(start, end)).join(""),
    "最新",
  );
});
