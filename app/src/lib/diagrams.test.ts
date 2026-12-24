/** Exercise the shared SVG renderer and its boundary with the browser-only Mermaid engine. */
import assert from "node:assert/strict";
import test from "node:test";
import { mermaid as fallback } from "@streamdown/mermaid";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultRemarkPlugins, Streamdown } from "streamdown";
import { visit } from "unist-util-visit";
import type { Root } from "mdast";
import { renderDiagram, remarkDiagrams } from "./diagrams.ts";

test("styled diagrams keep local titles without activating images or links", async () => {
  const source = `flowchart TB
    accTitle: Gate update
    A@{ img: "https://example.org/icon.png", label: "Gate" } --> B[("State")]
    click B "https://example.org/read"
    style B fill:#ddeeff,stroke:#18548f,color:#022d5d`;
  const { svg } = await renderDiagram("flight", source, 588);
  assert.match(svg, /aria-labelledby="flight-title"/);
  assert.match(svg, /<title id="flight-title">Gate update<\/title>/);
  assert.doesNotMatch(svg, /<(?:a|image)\b|example\.org/);
});

test("data charts keep the original Mermaid renderer and source", async (t) => {
  const source = `pie\n  "On time" : 17\n  "Pending" : 3`;
  const render = t.mock.fn(async (id: string, text: string) => {
    assert.equal(id, "pending");
    assert.equal(text, source);
    return { svg: "<svg/>" };
  });
  t.mock.method(fallback, "getMermaid", () => ({ render }));
  assert.deepEqual(await renderDiagram("pending", source, 588), {
    svg: "<svg/>",
  });
  assert.equal(render.mock.callCount(), 1);
});

test("an oversized diagram stays rejected without loading the alternate renderer", async (t) => {
  const load = t.mock.method(fallback, "getMermaid");
  const source = "flowchart TB\nA[" + "x".repeat(50_000) + "]";
  await assert.rejects(renderDiagram("limit", source, 588), { code: "limit" });
  assert.equal(load.mock.callCount(), 0);
});

test("the reader recognizes unlabeled diagrams in context without relabeling code samples", () => {
  const source = [
    "> ~~~\n> flowchart TD\n> A --> B\n> ~~~",
    "- ~~~Mermaid title=Example\n  flowchart LR\n  A --> B\n  ~~~",
    "~~~mmd\nsequenceDiagram\nA->>B: Hi\n~~~",
    '~~~\npie\n"Done": 3\n~~~',
    "~~~text\nflowchart TD\nA --> B\n~~~",
    "    flowchart TD\n    A --> B",
    "~~~\nflowchart LR\nA --> B",
  ].join("\n\n");
  const languages: (string | null | undefined)[] = [];
  /** Observe the parsed nodes without relying on Streamdown's loading placeholders. */
  function inspect() {
    return (tree: Root) => {
      visit(tree, "code", (node) => {
        languages.push(node.lang);
      });
    };
  }
  renderToStaticMarkup(
    createElement(
      Streamdown,
      {
        mode: "static",
        remarkPlugins: [
          ...Object.values(defaultRemarkPlugins),
          remarkDiagrams,
          inspect,
        ],
      },
      source,
    ),
  );
  assert.deepEqual(languages, [
    "mermaid",
    "mermaid",
    "mermaid",
    "mermaid",
    "text",
    null,
    null,
  ]);
});
