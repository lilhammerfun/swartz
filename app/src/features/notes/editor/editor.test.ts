/** Exercise the same Markdown parser, transactions and preview logic used by the note pane. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  EditorState,
  type StateCommand,
  type Transaction,
} from "@codemirror/state";
import { history } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { commands } from "./commands.ts";
import { linkTarget, outline, previewDecorations } from "./preview.ts";
import { cellSource, changeTable, readTable } from "./table.ts";
import { imageData, imageMarkup, parseImage } from "./images.ts";
import { imageCaptions } from "../image-captions.ts";

/** Exercise toolbar commands with actual CodeMirror state, selection mapping and history. */
function draft(doc: string, anchor = 0, head = anchor) {
  let state = EditorState.create({
    doc,
    selection: { anchor, head },
    extensions: [markdown({ base: markdownLanguage }), history()],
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
      new Blob([new Uint8Array(3 * 1024 * 1024)], { type: "image/png" }),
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
