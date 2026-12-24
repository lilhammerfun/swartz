/** Convert standalone clipboard blocks to portable Markdown. Leave inline text,
 * code examples and cell edits to CodeMirror's normal paste handling. */
import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { tsvParseRows } from "d3-dsv";
import { tableDataToMarkdown } from "streamdown";
import { inferDiagram } from "../../../lib/diagrams.ts";
import { codeFence } from "./commands.ts";

/** Only take an entire table. A mixed selection must retain the surrounding prose.
 * Read text from an inert template, never mounting clipboard HTML or loading images. */
function copiedTable(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const tables = template.content.querySelectorAll("table");
  if (tables.length !== 1) return;
  const table = tables[0];
  table.remove();
  template.content
    .querySelectorAll("style,script")
    .forEach((node) => node.remove());
  if (
    template.content.textContent?.trim() ||
    table.querySelector(
      "[rowspan]:not([rowspan='1']),[colspan]:not([colspan='1']),img,caption",
    )
  )
    return;
  table.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  return Array.from(table.rows, (row) =>
    Array.from(row.cells, (cell) => cell.textContent.trim()),
  );
}

/** Accept rectangular rows, including spreadsheet quoting, embedded tabs and newlines.
 * Require two columns of plain text to distinguish a table from indentation. */
export function pastedBlock(
  state: EditorState,
  data: Pick<DataTransfer, "getData">,
) {
  const { from, to } = state.selection.main;
  const { doc } = state;
  if (
    state.selection.ranges.length !== 1 ||
    doc.lineAt(from).from !== from ||
    doc.lineAt(to).to !== to
  )
    return;
  for (
    let node = syntaxTree(state).resolveInner(
      from,
      from === doc.length ? -1 : 1,
    );
    node.parent;
    node = node.parent
  )
    if (
      ["FencedCode", "CodeBlock", "Table", "MathText", "HTMLBlock"].includes(
        node.name,
      )
    )
      return;
  const text = data.getData("text/plain").replace(/\r\n?/g, "\n");
  const html = data.getData("text/html");
  // Some clipboard providers include a literal code sample and its rendered HTML.
  // The plain Markdown representation must survive a round trip unchanged.
  if (/^\s*(?:`{3,}|~{3,})/.test(text)) return;
  if (/<table\b/i.test(html)) {
    const rows = copiedTable(html);
    if (
      rows?.length &&
      rows[0].length &&
      rows.every((row) => row.length === rows[0].length)
    )
      return tableDataToMarkdown({ headers: rows[0], rows: rows.slice(1) });
    return;
  }
  if (inferDiagram(text)) {
    const fence = codeFence(text, 3);
    return (
      fence + "mermaid\n" + text + (text.endsWith("\n") ? "" : "\n") + fence
    );
  }
  if (!text.includes("\t") || !text.includes("\n") || /^\s*\t/.test(text))
    return;
  const [headers, ...rows] = tsvParseRows(text);
  if (
    headers?.length > 1 &&
    rows.length &&
    rows.every((row) => row.length === headers.length)
  )
    return tableDataToMarkdown({ headers, rows });
}
