/** Exercise selection against the same sanitized syntax tree as completed chat answers. */
import { strict as assert } from "node:assert";
import test from "node:test";
import { createMathPlugin, math } from "@streamdown/math";
import { textbookInlineMath } from "../../lib/markdown-typography.ts";
import type { ElementContent, Root } from "hast";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultRehypePlugins, Streamdown } from "streamdown";
import {
  answerBlock,
  branchPassages,
  markdownSlice,
  quoteSlice,
  selectedBlocks,
  toggleBlock,
  wrapAnswer,
} from "./answer-markdown.ts";

/** Collect the nodes passed to AnswerBody so offsets are checked against real source. */
function parse(source: string) {
  let nodes: ElementContent[] = [];
  /** Capture the sanitized tree after wrapping and before React renders it. */
  function collect() {
    return (tree: Root) => {
      const body = tree.children[0];
      if (body.type === "element") nodes = body.children;
    };
  }
  renderToStaticMarkup(
    createElement(Streamdown, {
      mode: "static",
      plugins: { math },
      controls: { table: false },
      rehypePlugins: [
        ...Object.values(defaultRehypePlugins),
        wrapAnswer,
        collect,
      ],
      children: source,
    }),
  );
  return nodes;
}

test("textbook variables use the reader's native math mode and currency retains its dollar signs", () => {
  /** Exercise the real parser so Markdown code and formula delimiters stay distinct. */
  function page(children: string) {
    return renderToStaticMarkup(
      createElement(Streamdown, {
        mode: "static",
        plugins: {
          math: createMathPlugin({
            singleDollarTextMath: textbookInlineMath(children),
          }),
        },
        children,
      }),
    );
  }
  const lesson = page(
    "For $ n $ uses, $$f(n)=5+2n$$. Compare $f(5)$ and `$code$`.",
  );
  assert.equal(lesson.match(/class="katex"/g)?.length, 3);
  assert.ok(lesson.includes("$code$"));
  const prices = page("Pay $5 plus $2 per use. Compare $3 with $$f(n)$$.");
  assert.equal(prices.match(/class="katex"/g)?.length, 1);
  assert.ok(prices.includes("Pay $5 plus $2 per use. Compare $3"));
  assert.equal(textbookInlineMath("This costs $ 5 or $ 7."), false);
  assert.equal(textbookInlineMath("Only $$x$$ and $$y$$."), false);
});

test("block multi-selection preserves reading order, exact gaps and Markdown syntax", () => {
  const heading = "# Heading";
  const paragraph = "**one** and [two](https://example.org)";
  const code = "```ts\nconst n = 2;\n```";
  const table = "| n | 2n |\n|---|---:|\n| 1 | 2 |";
  const source = [heading, paragraph, code, table].join("\n\n\n") + "\n";
  const blocks = parse(source).map(answerBlock);
  assert.equal(blocks.length, 4);
  const indexes = toggleBlock(toggleBlock([], 3), 1);
  assert.deepEqual(indexes, [1, 3]);
  assert.deepEqual(selectedBlocks(source, blocks, indexes), {
    markdown: paragraph + "\n\n" + table,
    passages: ["one and two", "n\t2n\n1\t2"],
    sourceRanges: [
      { start: 7, end: 16 },
      { start: 25, end: 30 },
    ],
    canFollowUp: true,
  });
  assert.equal(
    selectedBlocks(source, blocks, [1, 2]).markdown,
    paragraph + "\n\n\n" + code,
  );
  const all = toggleBlock(indexes, 0, 3);
  assert.deepEqual(all, [0, 1, 2, 3]);
  assert.deepEqual(toggleBlock(all, 1), [0, 2, 3]);
  const complete = selectedBlocks(source, blocks, all);
  assert.equal(complete.markdown, source);
  assert.equal(complete.canFollowUp, false);
});

test("selection uses the correct occurrence, preserving complete spans and cutting partial words cleanly", () => {
  const source = "hello **one** and [two](https://example.org) one `code`.";
  const [node] = parse(source);
  assert.equal(markdownSlice(source, node, 2, 8), "llo **one**");
  assert.equal(markdownSlice(source, node, 5, 8), "**one**");
  assert.equal(quoteSlice(node, 5, 8), "one");
  assert.equal(
    markdownSlice(source, node, 6, 14),
    "ne and [two](https://example.org)",
  );
  assert.equal(markdownSlice(source, node, 11, 13), "tw");
  assert.equal(markdownSlice(source, node, 14, 17), "one");
  assert.equal(quoteSlice(node, 6, 14), "ne and two");
  assert.equal(markdownSlice(source, node, 17, 21), "`code`");
});

test("follow-ups stay below the last selected block even with repeated quotes and emoji", () => {
  const source = "## 📐\n\n**same**\n\nexample\n\nsame\n\nend";
  const blocks = parse(source).map(answerBlock);
  const selection = selectedBlocks(source, blocks, [1, 3]);
  assert.deepEqual(selection.sourceRanges, [
    { start: 2, end: 6 },
    { start: 13, end: 17 },
  ]);
  assert.deepEqual(
    branchPassages(blocks, selection.sourceRanges, "same\n\nsame"),
    [
      { index: 1, start: 0, quote: "same" },
      { index: 3, start: 0, quote: "same" },
    ],
  );
  assert.deepEqual(branchPassages(blocks, [], "same"), []);
  assert.deepEqual(branchPassages(blocks, [{ start: 0, end: 2 }], "📐"), [
    { index: 0, start: 0, quote: "📐" },
  ]);
});

test("long and disjoint selections restore only the quoted blocks", () => {
  const long = "原文".repeat(500) + "结束";
  const source = "从**这里**开始\n\n跳过这段\n\n" + long + "\n\n最后一段";
  const blocks = parse(source).map(answerBlock);
  const selection = selectedBlocks(source, blocks, [0, 2, 3]);
  assert.deepEqual(
    branchPassages(
      blocks,
      selection.sourceRanges,
      selection.passages.join("\n\n"),
    ),
    [
      { index: 0, start: 0, quote: "从这里开始" },
      { index: 2, start: 0, quote: long },
      { index: 3, start: 0, quote: "最后一段" },
    ],
  );
  assert.deepEqual(
    branchPassages(
      blocks,
      [{ start: 1, end: 11 }],
      "这里开始\n\n跳过这段\n\n原文",
    ),
    [
      { index: 0, start: 1, quote: "这里开始" },
      { index: 1, start: 0, quote: "跳过这段" },
      { index: 2, start: 0, quote: "原文" },
    ],
  );
  assert.deepEqual(
    branchPassages(blocks, selection.sourceRanges, long + "changed"),
    [],
  );
});

test("two identical phrases in a block retain distinct positions after a round trip", () => {
  const blocks = parse("📐 **同一句**，同一句。").map(answerBlock);
  for (const start of [2, 6]) {
    const saved = JSON.stringify([{ start, end: start + 3 }]);
    assert.deepEqual(branchPassages(blocks, JSON.parse(saved), "同一句"), [
      { index: 0, start, quote: "同一句" },
    ]);
  }
  assert.deepEqual(branchPassages(blocks, undefined, "同一句"), []);
});

test("a partial selection keeps source escapes, entities, and Unicode characters", () => {
  const source = "a 📐 &amp; \\*word\\* b";
  const [node] = parse(source);
  assert.equal(markdownSlice(source, node, 1, 10), "📐 &amp; \\*word\\*");
});

test("tables, quotes, lists and fenced code stay intact as individual blocks", () => {
  const parts = [
    "- first\n- **second**",
    "> question?",
    "| one | two |\n| --- | --- |\n| three | four |",
    "```ts\nconst value = 100;\n```",
  ];
  const source = parts.join("\n\n");
  const nodes = parse(source);
  const blocks = nodes.map(answerBlock);
  assert.deepEqual(
    nodes.map((_, i) => selectedBlocks(source, blocks, [i]).markdown),
    parts,
  );
  assert.equal(markdownSlice(source, nodes[2], 3, 6), "two");
  assert.equal(markdownSlice(source, nodes[3], 5, 10), "value");
});

test("partial rows keep only the original separators between selected cells", () => {
  const source =
    "| one | two | three |\n| --- | :-: | --- |\n| four | five | six |";
  const [table] = parse(source);
  assert.equal(markdownSlice(source, table, 0, 6), "one | two");
  assert.equal(markdownSlice(source, table, 13, 20), "ur | five | s");
  assert.equal(
    markdownSlice(source, table, 3, 16),
    "two | three |\n| --- | :-: | --- |\n| four | f",
  );
});

test("diagram and equation blocks copy their original source after rendering", () => {
  const diagram = "```mermaid\nflowchart LR\nA --> B\n```";
  const equation = "$$\nx^2\n$$";
  const source = [diagram, equation, "end"].join("\n\n");
  const blocks = parse(source).map(answerBlock);
  assert.equal(selectedBlocks(source, blocks, [0]).markdown, diagram);
  assert.equal(selectedBlocks(source, blocks, [1]).markdown, equation);
});
