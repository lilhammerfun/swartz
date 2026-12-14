/** Draft boundaries must hold before the application creates a chat or starts a run. */
import test from "node:test";
import assert from "node:assert/strict";
import { attachTextFiles, promptCapabilities } from "./prompt-options.ts";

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

test("model controls respect both the saved connection and the selected model", () => {
  const connection = {
    id: "c",
    providerId: "vendor",
    label: "School",
    keySuffix: "1234",
  };
  const group = {
    connection,
    models: [
      { id: "m", label: "Model", tools: true, efforts: ["low", "high"] },
    ],
    tools: ["note_search", "subagent"],
  };
  assert.deepEqual(promptCapabilities([group], "c", "m"), {
    notebook: true,
    supportsTools: true,
    subagent: true,
    terminal: false,
    terminalConfigured: false,
    web: false,
    webConnection: undefined,
    efforts: ["low", "high"],
  });
  const other = {
    ...group,
    connection: { ...connection, id: "other" },
    tools: ["web_search", "web_fetch", "bash"],
    webConnection: { provider: "tavily" as const, connectionId: "personal" },
  };
  assert.equal(promptCapabilities([group, other], "other", "m").web, true);
  assert.equal(
    promptCapabilities([other], "other", "m").webConnection?.provider,
    "tavily",
  );
  assert.equal(
    promptCapabilities([{ ...other, webConnection: null }], "other", "m").web,
    false,
  );
  assert.equal(promptCapabilities([group, other], "c", "m").web, false);
  assert.equal(promptCapabilities([other], "other", "custom").web, false);
  assert.equal(promptCapabilities([group, other], "other", "m").terminal, true);
  assert.equal(
    promptCapabilities([group, other], "other", "m").subagent,
    false,
  );
  assert.equal(promptCapabilities([other], "other", "custom").terminal, false);
});
