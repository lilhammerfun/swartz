/** Citations and the source list must agree on what the current answer actually referenced. */
import assert from "node:assert/strict";
import test from "node:test";
import { sourceIndex } from "./sources.ts";

test("a repeated search and fetch share one citation without merging distinct queries", () => {
  const result = { url: "https://EXAMPLE.org", title: "Home", description: "" };
  const index = sourceIndex([
    result,
    { ...result, url: "https://example.org/", title: "Fetched" },
    { ...result, url: "https://example.org/?article=2" },
  ]);
  assert.equal(index.size, 2);
  assert.equal(index.get("https://example.org/")?.title, "Home");
  assert.equal(index.get("https://example.org/?article=2")?.index, 2);
  assert.equal(index.has("https://example.org/?article=3"), false);
});

test("unsafe or malformed sources do not get links or consume citation numbers", () => {
  const index = sourceIndex(
    [
      "javascript:alert(1)",
      "file:///private",
      "/internal",
      "https://user:pass@example.org/",
      "https://[malformed",
      "https://example.org/guide",
    ].map((url) => ({ url, title: "", description: "" })),
  );
  assert.equal(index.size, 1);
  const guide = index.get("https://example.org/guide");
  assert.equal(guide?.index, 1);
  assert.equal(guide?.title, "example.org");
});
