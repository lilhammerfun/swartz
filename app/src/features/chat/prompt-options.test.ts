/** Draft boundaries must hold before the application creates a chat or starts a run. */
import test from "node:test";
import assert from "node:assert/strict";
import { attachTextFiles, modelEfforts } from "./prompt-options.ts";

test("text selection preserves Unicode and never partially attaches a rejected batch", async () => {
  const first = await attachTextFiles([], [new File(["圆的半径"], "课本.md")]);
  assert.deepEqual(first, [{ name: "课本.md", text: "圆的半径" }]);
  await assert.rejects(
    attachTextFiles(first, [
      new File(["valid"], "text.txt"),
      new File([new Uint8Array([255])], "bad.txt"),
    ]),
    /UTF-8/,
  );
  assert.equal(first.length, 1);
  await assert.rejects(
    attachTextFiles(first, [new File(["α".repeat(131072)], "too-big.md")]),
    /256 KB/,
  );
  await assert.rejects(
    attachTextFiles(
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
