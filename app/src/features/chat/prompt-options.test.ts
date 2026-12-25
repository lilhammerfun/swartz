/** Draft boundaries must hold before the application creates a chat or starts a run. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  validateFiles,
  modelEfforts,
  mentionAtCaret,
} from "./prompt-options.ts";

test("a mention ends at the caret and leaves email addresses alone", () => {
  assert.deepEqual(mentionAtCaret("请对比@栈和队列", 5), {
    start: 3,
    end: 5,
    query: "栈",
  });
  assert.equal(mentionAtCaret("📘 ＠", 4)?.query, "");
  for (const text of ["a@example.com", "user+tag@", "@first next", "@@"]) {
    assert.equal(mentionAtCaret(text, text.length), null);
  }
});

test("text selection preserves Unicode and never partially attaches a rejected batch", async () => {
  await validateFiles([], [new File(["圆的半径"], "课本.md")]);
  const first = [{ id: "a", name: "课本.md", mime: "text/plain", size: 12 }];
  await validateFiles(first, [
    new File([new Uint8Array(500000)], "figure.png", { type: "image/png" }),
  ]);
  await assert.rejects(
    validateFiles(first, [
      new File(["valid"], "text.txt"),
      new File([new Uint8Array([255])], "bad.txt"),
    ]),
    /UTF-8/,
  );
  assert.equal(first.length, 1);
  await assert.rejects(
    validateFiles(first, [new File(["α".repeat(131072)], "too-big.md")]),
    /256 KB/,
  );
  await assert.rejects(
    validateFiles(
      first,
      Array.from({ length: 8 }, () => new File(["a"], "a.txt")),
    ),
    /8 files/,
  );
});

test("effort levels follow the active connection and fall back to Auto for custom IDs", () => {
  const connection = {
    id: "c",
    providerId: "vendor",
    label: "School",
    keySuffix: "1234",
  };
  const group = {
    connection,
    models: [{ id: "m", label: "Model", efforts: ["low", "high"] }],
  };
  const other = {
    connection: { ...connection, id: "other" },
    models: [{ id: "m", label: "Model" }],
  };
  assert.deepEqual(modelEfforts([group, other], "c", "m"), ["low", "high"]);
  assert.deepEqual(modelEfforts([group, other], "other", "m"), []);
  assert.deepEqual(modelEfforts([group], "c", "custom"), []);
});
