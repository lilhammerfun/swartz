/** Exercise the same Markdown parser, transactions and preview logic used by the note pane. */
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Streamdown } from "streamdown";
import { noteComponents, notePlugins } from "../note-markdown.ts";
import assert from "node:assert/strict";
import {
  EditorState,
  type StateCommand,
  type Transaction,
} from "@codemirror/state";
import { history } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import {
  besideBlock,
  blockAt,
  insertBlock,
  commands,
  insertText,
  tableSeparation,
} from "./commands.ts";
import { linkForPaste, linkLabel, markdownLink } from "./links.ts";
import { linkTarget, outline, previewDecorations } from "./preview.ts";
import { pastedBlock } from "./paste.ts";
import { noteMarkdown, readPreview } from "./markdown.ts";
import { renderDiagram } from "../../../lib/diagrams.ts";
import {
  cellSource,
  changeTable,
  readTable,
  readTableAt,
  tableWidths,
  widthComment,
} from "./table.ts";
import {
  portableMarkdown,
  communityMarkdown,
  imageData,
  imageMarkup,
  parseImage,
} from "./images.ts";
import { imageCaptions } from "../image-captions.ts";
import { editorExcerpt } from "./excerpt.ts";

test("note follow-ups distinguish repeated text after headings, links and images", () => {
  const doc =
    "## 😀 Note\n\n[read](https://example.com) ![alt](image.png)\n\n- read **twice**";
  const from = doc.lastIndexOf("read");
  const start = "😀Noteread".length;
  assert.deepEqual(editorExcerpt(draft(doc).state, from, doc.length), {
    quote: "read twice",
    sourceRanges: [{ start, end: start + "readtwice".length }],
  });
  assert.equal(editorExcerpt(draft(doc).state, 0, 2), undefined);
});

test("table selections count cell text without pipes or the separator row", () => {
  const doc = "| Name | Value |\n| --- | --- |\n| A | x\\|y |\n| B | x\\|y |";
  const from = doc.lastIndexOf("x");
  const start = "NameValueAx|yB".length;
  assert.deepEqual(editorExcerpt(draft(doc).state, from, from + 4), {
    quote: "x|y",
    sourceRanges: [{ start, end: start + 3 }],
  });
});

/** Exercise toolbar commands with actual CodeMirror state, selection mapping and history. */
function draft(doc: string, anchor = 0, head = anchor) {
  let state = EditorState.create({
    doc,
    selection: { anchor, head },
    extensions: [noteMarkdown, history(), tableSeparation],
  });
  return {
    get state() {
      return state;
    },
    run(command: StateCommand) {
      assert.equal(
        command({
          state,
          dispatch: (transaction: Transaction) => {
            state = transaction.state;
          },
        }),
        true,
      );
      return state.doc.toString();
    },
  };
}

test("the outline includes plain, formatted and Setext headings, skipping code examples", () => {
  const source = [
    "# 一级标题",
    "## **Data** and [links](https://example.org) ##",
    "### my_column",
    "#### Planning",
    "##### `code`",
    "###### Notes",
    "",
    "Subtitle",
    "---",
    "",
    "```md",
    "# Not a heading",
    "```",
  ].join("\n");
  const entries = outline(draft(source).state);
  assert.deepEqual(
    entries.map(({ level, title }) => [level, title]),
    [
      [1, "一级标题"],
      [2, "Data and links"],
      [3, "my_column"],
      [4, "Planning"],
      [5, "code"],
      [6, "Notes"],
      [2, "Subtitle"],
    ],
  );
  assert.equal(entries.at(-1)?.from, source.indexOf("Subtitle"));
});

test("inactive lines hide Markdown marks while active headings keep both source and style", () => {
  const source = "# Title\n\n**Bold**\n\n```text\n# literal\n```";
  const { state } = draft(source, 4);
  const inactive = previewDecorations(state, false);
  const active = previewDecorations(state, true);
  const hidden: string[] = [];
  const lines: string[] = [];
  inactive.between(0, source.length, (from, to, deco) => {
    if (from === to) lines.push(deco.spec.class);
    if (to > from && !deco.spec.class) hidden.push(source.slice(from, to));
  });
  assert.deepEqual(hidden, ["# ", "**", "**", "```text", "```"]);
  assert.equal(lines.filter((x) => x.includes("md-h1")).length, 1);
  assert.ok(lines.includes("md-code-block"));
  active.between(0, 6, (from, to, dec) => {
    assert.equal(from, to);
    assert.equal(dec.spec.class, "md-heading md-h1");
  });
  assert.equal(state.doc.toString(), source);
});

test("an unlabeled flowchart previews without changing the source or edit offset", async () => {
  const source =
    "flowchart TD\n    A[开发] -->|提交| B[构建]\n\n    B --> C[部署]";
  const doc = "# Release\n\n```\n" + source + "\n```\n";
  const { state } = draft(doc);
  const block = syntaxTree(state).topNode.getChild("FencedCode")!;
  const diagram = readPreview(state, block);
  assert.ok(diagram?.model);
  assert.equal(diagram.source, source);
  assert.equal(block.from + diagram.offset, doc.indexOf(source));
  assert.equal(block.from + diagram.length, block.to);
  const { svg } = await renderDiagram(
    "release",
    diagram.source,
    640,
    {},
    diagram.model,
  );
  assert.match(svg, /开发/);
  assert.match(svg, /部署/);
  assert.equal(state.doc.toString(), doc);
});

test("explicit fence languages take precedence and ordinary code stays visible", () => {
  /** Exercise the Markdown parser, including its handling of unclosed fences. */
  function preview(doc: string) {
    const { state } = draft(doc);
    return readPreview(state, syntaxTree(state).topNode.firstChild!);
  }
  const flow = "graph LR; A-->B;";
  assert.equal(preview("~~~\n" + flow + "\n~~~")?.model?.type, "flowchart");
  assert.equal(preview("```text\n" + flow + "\n```"), undefined);
  assert.equal(preview("```\n" + flow), undefined);
  assert.equal(preview("```\ngraph G { a -- b }\n```"), undefined);
  assert.equal(preview("```\nflowchart TD\nA[\n```"), undefined);
  assert.equal(preview("```\ngraph\n```"), undefined);
  const pie = 'pie\n"Pending": 3';
  assert.equal(preview("```mermaid\n" + pie + "\n```")?.source, pie);
});

test("unlabeled diagrams use the registered parsers and respect their limits", () => {
  for (const [type, source] of [
    ["flowchart", "flowchart TD\nA[Start]"],
    ["pie", 'pie\n"Pending": 3'],
    ["gantt", "gantt\n  dateFormat YYYY-MM-DD\n  Test :2026-01-01, 2d"],
    ["mindmap", "mindmap\n  root((Study))\n    Notes"],
    ["timeline", "timeline\n  2026 : Launch"],
    ["gitGraph", "gitGraph\n  commit"],
    ["journey", "journey\n  section Morning\n    Wake : 5: Me"],
    ["xychart", "xychart-beta\n  x-axis [a,b]\n  bar [1,2]"],
    ["quadrantChart", "quadrantChart\n  A: [0.2,0.4]"],
    ["sequence", "sequenceDiagram\nA->>B: Hello"],
    ["state", "stateDiagram-v2\nA --> B"],
    ["class", "classDiagram\nclass Animal"],
    ["er", "erDiagram\nA ||--o{ B : has"],
    [undefined, "flowchart TD\nA --> B[" + "x".repeat(50_000) + "]"],
  ] as const) {
    const { state } = draft("```\n" + source + "\n```");
    const node = syntaxTree(state).topNode.firstChild!;
    assert.equal(readPreview(state, node)?.model?.type, type);
  }
});

test("quoted and listed diagrams retain every line and open at the first source character", () => {
  for (const doc of [
    "> ```Mermaid title=Build\n> flowchart TD\n> A --> B\n> ```",
    "- Plan\n\n  ~~~mmd\n  flowchart TD\n  A --> B\n  ~~~",
  ]) {
    const { state } = draft(doc);
    const at = doc.indexOf("flowchart");
    const node = blockAt(state, at);
    assert.ok(node);
    const preview = readPreview(state, node);
    assert.equal(preview?.source, "flowchart TD\nA --> B");
    assert.equal(node.from + preview.offset, at);
  }
});

test("math previews use paired dollars or a math fence, skipping inline code and prices", () => {
  const doc = [
    "Use $$x^2$$ here and keep $15 to $25.",
    "> $$\n> \\frac{a}{b}\n> $$",
    "~~~math\n\\sqrt{4}\n~~~",
    "`$$literal$$`",
    "~~~text\n$$raw$$\n~~~",
    "$$unfinished",
  ].join("\n\n");
  const { state } = draft(doc);
  const previews = [] as [string, boolean][];
  syntaxTree(state).iterate({
    enter({ node }) {
      const item = readPreview(state, node);
      if (item?.kind === "math")
        previews.push([item.source.trim(), item.display]);
    },
  });
  assert.deepEqual(previews, [
    ["x^2", false],
    ["\\frac{a}{b}", true],
    ["\\sqrt{4}", true],
  ]);
});

/** Supply only the plain clipboard representation to the real paste policy. */
function clipboard(text: string) {
  return { getData: (type: string) => (type === "text/plain" ? text : "") };
}

test("a whole diagram paste is one undo step and stays literal in code or inline text", () => {
  const flow = "flowchart TD\r\nA --> B";
  const d = draft("");
  const block = pastedBlock(d.state, clipboard(flow));
  assert.equal(block, "```mermaid\nflowchart TD\nA --> B\n```");
  assert.equal(d.run(insertBlock(block)), block + "\n\n");
  assert.equal(d.run(commands.undo), "");
  for (const [doc, at] of [
    ["hello", 3],
    ["~~~js\n\n~~~", 6],
    ["~~~js\n", 6],
  ] as const)
    assert.equal(pastedBlock(draft(doc, at).state, clipboard(flow)), undefined);
  for (const text of [
    "graph G { a -- b }",
    "flowchart TD\nA[",
    "~~~text\n" + flow + "\n~~~",
  ])
    assert.equal(pastedBlock(d.state, clipboard(text)), undefined);
});

test("spreadsheet paste preserves empty cells, literal pipes and quoted newlines", () => {
  const { state } = draft("");
  const pasted = pastedBlock(
    state,
    clipboard('Name\tCount\tNote\r\nA|B\t\t"Line 1\nLine 2"\r\n'),
  );
  assert.ok(pasted);
  assert.deepEqual(
    readTable(pasted)?.rows[1].map((cell) => cell.text),
    ["A|B", "", "Line 1\nLine 2"],
  );
  for (const text of ["a\tb\nc", "\tfirst\n\tsecond", "a\tb", "a\nb"])
    assert.equal(pastedBlock(state, clipboard(text)), undefined);
});

test("cycling a heading retains selected text and each operation is independently undoable", () => {
  const d = draft("Title", 5, 0);
  for (let i = 1; i <= 6; i++)
    assert.equal(d.run(commands.heading), "#".repeat(i) + " Title");
  assert.equal(d.run(commands.heading), "Title");
  assert.equal(d.state.selection.main.anchor, 5);
  assert.equal(d.run(commands.undo), "###### Title");
  assert.equal(d.run(commands.redo), "Title");
});

test("bold, italic, strike and literal backticks round-trip without eating nested delimiters", () => {
  const d = draft("Topic", 0, 5);
  assert.equal(d.run(commands.bold), "**Topic**");
  assert.equal(d.run(commands.italic), "***Topic***");
  assert.equal(d.run(commands.italic), "**Topic**");
  assert.equal(d.run(commands.bold), "Topic");
  assert.equal(d.run(commands.strike), "~~Topic~~");
  assert.equal(d.run(commands.strike), "Topic");
  const code = draft("a`b", 0, 3);
  assert.equal(code.run(commands.inlineCode), "``a`b``");
  assert.equal(code.run(commands.inlineCode), "a`b");
});

test("list conversion keeps the next line outside the selection and never stacks markers", () => {
  const d = draft("First\nSecond\nLast", 0, 13);
  assert.equal(d.run(commands.task), "- [ ] First\n- [ ] Second\nLast");
  assert.equal(d.run(commands.ordered), "1. First\n2. Second\nLast");
  assert.equal(d.run(commands.bullet), "- First\n- Second\nLast");
  assert.equal(d.run(commands.bullet), "First\nSecond\nLast");
});

test("a new rule or table stays distinct from surrounding prose, with the caret after it", () => {
  for (const [command, kind] of [
    [commands.rule, "HorizontalRule"],
    [commands.table, "Table"],
  ] as const) {
    const d = draft("Before\n\nAfter", 6);
    const text = d.run(command);
    const block = syntaxTree(d.state).topNode.getChild(kind);
    assert.ok(block);
    assert.ok(d.state.selection.main.head > block.to);
    assert.ok(text.endsWith("\n\nAfter"));
    assert.equal(d.run(commands.undo), "Before\n\nAfter");
  }
});

test("table source positions survive edits before the table, empty cells, escaped pipes and trailing spaces", () => {
  const text =
    "Intro\n\n| A | B |  \n| :--- | ---: |\n| a\\|b |  |  \n| C | D |";
  const node = syntaxTree(draft(text).state).topNode.getChild("Table")!;
  const raw = text.slice(node.from, node.to);
  const table = readTable(raw, node)!;
  assert.deepEqual(
    table.rows[1].map((c) => c.text),
    ["a|b", ""],
  );
  const cell = table.rows[1][0];
  assert.equal(raw.slice(cell.from, cell.to), "a\\|b");
  const expanded = readTable(changeTable(table, 1, 0, "add-column"))!;
  assert.deepEqual(expanded.dividers, [":---", "---", "---:"]);
  assert.deepEqual(
    expanded.rows[2].map((c) => c.text),
    ["C", "", "D"],
  );
  assert.deepEqual(
    readTable(changeTable(expanded, 1, 1, "remove-column"))?.rows.map((row) =>
      row.map((c) => c.text),
    ),
    table.rows.map((row) => row.map((c) => c.text)),
  );
  const value = "\\| x|y\nnext line";
  assert.equal(
    readTable("| A |\n| --- |\n| " + cellSource(value) + " |")?.rows[1][0].text,
    value,
  );
});

test("note reading preserves embedded Markdown and resized images without accepting executable sources", () => {
  const src = "data:image/png;base64,AA==";
  const html = renderToStaticMarkup(
    createElement(Streamdown, {
      mode: "static",
      components: noteComponents,
      rehypePlugins: notePlugins,
      children: [
        "# Diagram" + imageMarkup({ src, alt: "Original" }),
        imageMarkup({ src, alt: "Small", width: 85, align: "right" }),
        "![External](https://example.org/plot.png)",
        "![Unsupported](data:image/svg+xml;base64,AA==)",
        '<img src="data:text/html;base64,AA==" onerror="alert(1)" />',
        "[Link](data:text/html;base64,AA==)",
      ].join("\n\n"),
    }),
  );
  assert.equal(html.match(/<img /g)?.length, 3);
  assert.match(html, /<h1[^>]*>Diagram<img [^>]*alt="Original"/);
  assert.match(html, /<img [^>]*alt="Small"[^>]*width="85"/);
  assert.match(html, /src="https:\/\/example.org\/plot.png"/);
  assert.doesNotMatch(html, /data:image\/svg|data:text|onerror/i);
});

test("image settings round-trip without exposing embedded bytes in summary snippets", () => {
  const src = "data:image/png;base64," + "A".repeat(550);
  const image = {
    src,
    alt: "Plot & \"trial\" src='other'",
    title: "Excalidraw",
    width: 180,
    align: "center" as const,
  };
  const markup = imageMarkup(image);
  const { state } = draft(markup);
  const block = syntaxTree(state).topNode.firstChild!;
  assert.deepEqual(
    parseImage(state, block.name === "Paragraph" ? block.firstChild! : block),
    image,
  );
  assert.equal(imageCaptions(markup.slice(0, 240)), image.alt);
  assert.equal(
    imageCaptions(("![Drawing](" + src + ")").slice(0, 240)),
    "Drawing",
  );
  assert.equal(
    imageCaptions("Before ![Plot](" + src + ") after"),
    "Before Plot after",
  );
});

test("oversized binary data is rejected before reading, and unsupported destinations stay inert", async () => {
  await assert.rejects(
    imageData(
      new Blob([new Uint8Array(6 * 1024 * 1024)], { type: "image/png" }),
    ),
    /size limit/,
  );
  assert.equal(linkTarget("javascript:alert(1)"), null);
  assert.equal(linkTarget("editor@example.org"), "mailto:editor@example.org");
  assert.equal(
    linkTarget("https://example.org/path"),
    "https://example.org/path",
  );
});

const grid = "| Name | Result |\n| :--- | ---: |\n| A | B |";

test("the paragraph below a table reuses trailing lines and leaves the last row intact", () => {
  for (const end of ["", "\n", "\n\n"]) {
    const d = draft(grid + end);
    const after = besideBlock(grid.length, false);
    assert.equal(d.run(after), grid + "\n\n");
    assert.equal(d.run(after), grid + "\n\n");
    assert.equal(d.run(insertText("正文")), grid + "\n\n正文");
    const root = syntaxTree(d.state).topNode;
    assert.equal(root.getChild("Table")?.to, grid.length);
    assert.equal(root.lastChild?.name, "Paragraph");
    assert.equal(d.run(commands.undo), grid + "\n\n");
    assert.equal(d.run(commands.redo), grid + "\n\n正文");
  }
});

test("typing, pasting and formatting in the first blank line cannot extend a GFM table", () => {
  for (const userEvent of [
    "input.type",
    "input.type.compose.start",
    "input.paste",
    "input.format",
  ]) {
    const source = grid + "\n";
    const state = draft(source, source.length).state;
    const insert = "**Text**";
    const updated = state.update({
      ...state.replaceSelection(insert),
      userEvent,
    }).state;
    assert.equal(updated.doc.toString(), grid + "\n\n" + insert);
    assert.equal(updated.selection.main.head, updated.doc.length);
    assert.equal(syntaxTree(updated).topNode.lastChild?.name, "Paragraph");
  }
  const d = draft("");
  const table = d.run(commands.table);
  assert.equal(d.run(insertText("Next")), table + "Next");
  assert.equal(syntaxTree(d.state).topNode.lastChild?.name, "Paragraph");
});

test("inserting beside adjacent tables never splits the first header or detaches layout metadata", () => {
  const sized = widthComment([36, 54]) + grid;
  for (const table of [grid, sized]) {
    const above = draft(table);
    above.run(commands.before);
    assert.equal(above.run(insertText("Before")), "Before\n\n" + table);
    const below = draft(table);
    below.run(commands.after);
    assert.equal(below.run(insertText("After")), table + "\n\nAfter");
    for (const before of [false, true]) {
      const pair = draft(table + "\n\n" + table);
      pair.run(besideBlock(table.length + (before ? 2 : 0), before));
      assert.equal(
        pair.run(insertText("Between")),
        table + "\n\nBetween\n\n" + table,
      );
      assert.equal(
        syntaxTree(pair.state).topNode.getChildren("Table").length,
        2,
      );
    }
  }
});

/** Read layout with exactly the same parser and source offsets used by the preview. */
function parsedTable(source: string) {
  const state = draft(source).state;
  return readTableAt(state, syntaxTree(state).topNode.getChild("Table")!)!;
}

test("resized columns survive editing, adding a left column, deleting a column and replacing the header", () => {
  const meta = widthComment([36, 54]);
  const source = meta + grid;
  const table = parsedTable(source);
  assert.equal(table.offset, meta.length);
  assert.deepEqual(table.widths, [36, 54]);
  const first = table.rows[1][0];
  assert.equal(
    source.slice(table.offset + first.from, table.offset + first.to),
    "A",
  );
  const expanded = parsedTable(changeTable(table, 1, 0, "column-left"));
  assert.deepEqual(expanded.dividers, ["---", ":---", "---:"]);
  assert.deepEqual(expanded.widths?.map(Math.round), [36, 36, 54]);
  assert.deepEqual(
    expanded.rows[1].map((cell) => cell.text),
    ["", "A", "B"],
  );
  const restored = parsedTable(changeTable(expanded, 0, 0, "remove-column"));
  assert.deepEqual(restored.widths?.map(Math.round), [36, 54]);
  const above = parsedTable(changeTable(restored, 0, 1, "row-above"));
  assert.deepEqual(
    above.rows[0].map((cell) => cell.text),
    ["", ""],
  );
  assert.deepEqual(
    parsedTable(changeTable(above, 0, 1, "remove-row")).rows,
    table.rows,
  );
  assert.equal(tableWidths(meta, 3), undefined);
  assert.equal(
    tableWidths("<!-- local-markdown:table-widths=0,1 -->", 2),
    undefined,
  );
  assert.equal(parsedTable(meta + "\n" + grid).offset, meta.length + 1);
  assert.equal(parsedTable(meta + "Intro\n\n" + grid).offset, 0);
  assert.equal(imageCaptions(source).trim(), grid);
});

test("a previously omitted trailing cell can store an image, line break and escaped pipe", () => {
  const short = parsedTable(grid + "\n| Short |");
  const text =
    imageMarkup({ src: "data:image/png;base64,AA==", alt: "Plot" }) + "\nA|B";
  const next = changeTable(short, 2, 1, { text });
  assert.deepEqual(
    parsedTable(next).rows[2].map((cell) => cell.text),
    ["Short", text],
  );
  assert.ok(!imageCaptions(next).includes("base64"));
});

test("a single pasted URL keeps file names and literal brackets in headings and previews", () => {
  const url = new URL(
    "https://example.org/files/%E8%AE%B0%E5%BD%95_2026.pdf?from=review",
  );
  assert.deepEqual(linkLabel(url), { file: true, label: "记录_2026.pdf" });
  assert.deepEqual(linkLabel(new URL("https://www.example.org/how-to.html")), {
    file: false,
    label: "how to",
  });
  const caption = "Reading [notes] & research";
  const source = "# " + markdownLink(caption, url);
  const state = draft(source).state;
  assert.equal(outline(state)[0].title, caption);
  let visible = "";
  let start = 0;
  for (
    const range = previewDecorations(state, false).iter();
    range.value;
    range.next()
  ) {
    if (range.value.spec.class) continue;
    visible += source.slice(start, range.from);
    start = range.to;
  }
  assert.equal(visible + source.slice(start), caption);
  assert.equal(linkForPaste(draft("").state, url.href)?.href, url.href);
  for (const input of [
    "two " + url.href,
    "https://user:secret@example.org/",
    "file:///tmp/test",
    "javascript:alert(1)",
  ])
    assert.equal(linkForPaste(draft("").state, input), undefined);
  for (const source of [
    "~~~\ncode\n~~~",
    "[existing](https://example.org)",
    grid,
    "    code",
  ]) {
    const at =
      source === grid
        ? source.indexOf("Result")
        : source.includes("existing")
          ? source.indexOf("example")
          : source.indexOf("code") + 4;
    assert.equal(linkForPaste(draft(source, at).state, url.href), undefined);
  }
});

test("sharing a note keeps image captions without the upload or embedded data", () => {
  const url = "/api/v1/files/325f299e-94d6-44c1-aa55-8d34fbadb91b";
  const snippet = "`![figure](" + url + ")`";
  const local = "![seating plan](" + url + ")";
  const embedded =
    '<img src="data:image/png;base64,YQ==" alt="assignment" width="250">';
  const remote = "![reference](https://example.org/example.png)";
  assert.equal(
    communityMarkdown([snippet, local, embedded, remote].join("\n\n")),
    [snippet, "seating plan", "assignment", remote].join("\n\n"),
  );
});

test("image examples stay literal on export and only private file routes render", async () => {
  const url = "/api/v1/files/325f299e-94d6-44c1-aa55-8d34fbadb91b";
  const snippet = "`![figure](" + url + ")`";
  assert.equal(await portableMarkdown(snippet), snippet);
  const state = EditorState.create({ doc: "![figure](" + url + ")" });
  const node = noteMarkdown.language.parser.parse(state.doc.toString()).topNode
    .firstChild!.firstChild!;
  assert.equal(parseImage(state, node)?.src, url);
});
